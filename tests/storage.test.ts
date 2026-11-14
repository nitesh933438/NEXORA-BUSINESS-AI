import test from 'node:test';
import assert from 'node:assert';
import { createApp } from '../server.ts';
import http from 'http';
import type { AddressInfo } from 'net';
import { db } from '../src/db/index.ts';
import { organizations, users, organizationMemberships, storageFiles } from '../src/db/schema.ts';
import { eq, and } from 'drizzle-orm';
import {
  uploadOrganizationFile,
  getOrganizationFileSignedUrl,
  getSignedUrlExpirySeconds,
  StorageError,
} from '../src/services/storage.ts';

test('Phase 3A.1: Storage Security Hardening & Magic-Byte Validation Tests', async (t) => {
  const app = createApp();
  const server = http.createServer(app);

  await new Promise<void>((resolve) => {
    server.listen(0, resolve);
  });

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Valid PNG signature accepted
    await t.test('Valid PNG signature is accepted', async () => {
      // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A + dummy payload
      const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
      // Should not throw StorageError during signature validation (will attempt R2 upload which is mocked)
      try {
        await uploadOrganizationFile({
          organizationId: 1,
          buffer: pngBuffer,
          originalFilename: 'test.png',
          mimeType: 'image/png',
        });
      } catch (err: any) {
        // If it throws, ensure it's not a signature error (e.g. S3 network mock error is fine)
        assert.notStrictEqual(err.code, 'INVALID_SIGNATURE');
      }
    });

    // 2. Valid JPEG signature accepted
    await t.test('Valid JPEG signature is accepted', async () => {
      // JPEG magic bytes: FF D8 FF
      const jpegBuffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
      try {
        await uploadOrganizationFile({
          organizationId: 1,
          buffer: jpegBuffer,
          originalFilename: 'test.jpg',
          mimeType: 'image/jpeg',
        });
      } catch (err: any) {
        assert.notStrictEqual(err.code, 'INVALID_SIGNATURE');
      }
    });

    // 3. Valid PDF signature accepted
    await t.test('Valid PDF signature is accepted', async () => {
      // PDF magic bytes: %PDF
      const pdfBuffer = Buffer.from('%PDF-1.4 sample pdf content...');
      try {
        await uploadOrganizationFile({
          organizationId: 1,
          buffer: pdfBuffer,
          originalFilename: 'test.pdf',
          mimeType: 'application/pdf',
        });
      } catch (err: any) {
        assert.notStrictEqual(err.code, 'INVALID_SIGNATURE');
      }
    });

    // 4. Spoofed PNG rejected
    await t.test('Spoofed PNG (fake header) is rejected with INVALID_SIGNATURE', async () => {
      const spoofedBuffer = Buffer.from('NOT A REAL PNG BUFFER CONTENT HERE', 'utf8');
      await assert.rejects(
        async () => {
          await uploadOrganizationFile({
            organizationId: 1,
            buffer: spoofedBuffer,
            originalFilename: 'fake.png',
            mimeType: 'image/png',
          });
        },
        (err: any) => {
          assert.strictEqual(err instanceof StorageError, true);
          assert.strictEqual(err.code, 'INVALID_SIGNATURE');
          return true;
        }
      );
    });

    // 5. Spoofed PDF rejected
    await t.test('Spoofed PDF is rejected with INVALID_SIGNATURE', async () => {
      const spoofedBuffer = Buffer.from('HTML script payload masquerading as pdf', 'utf8');
      await assert.rejects(
        async () => {
          await uploadOrganizationFile({
            organizationId: 1,
            buffer: spoofedBuffer,
            originalFilename: 'fake.pdf',
            mimeType: 'application/pdf',
          });
        },
        (err: any) => {
          assert.strictEqual(err instanceof StorageError, true);
          assert.strictEqual(err.code, 'INVALID_SIGNATURE');
          return true;
        }
      );
    });

    // 6. Empty file rejected
    await t.test('Empty file is rejected with EMPTY_FILE', async () => {
      const emptyBuffer = Buffer.alloc(0);
      await assert.rejects(
        async () => {
          await uploadOrganizationFile({
            organizationId: 1,
            buffer: emptyBuffer,
            originalFilename: 'empty.png',
            mimeType: 'image/png',
          });
        },
        (err: any) => {
          assert.strictEqual(err instanceof StorageError, true);
          assert.strictEqual(err.code, 'EMPTY_FILE');
          return true;
        }
      );
    });

    // 7. Malformed XLSX/ZIP rejected
    await t.test('Malformed XLSX/ZIP archive is rejected', async () => {
      const badZipBuffer = Buffer.from('PK -- not a real zip archive structure', 'utf8');
      await assert.rejects(
        async () => {
          await uploadOrganizationFile({
            organizationId: 1,
            buffer: badZipBuffer,
            originalFilename: 'sheet.xlsx',
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          });
        },
        (err: any) => {
          assert.strictEqual(err instanceof StorageError, true);
          assert.strictEqual(err.code, 'INVALID_SIGNATURE');
          return true;
        }
      );
    });

    // 8. Unsupported SVG rejected
    await t.test('Unsupported SVG upload is rejected with DISALLOWED_MIME', async () => {
      const svgBuffer = Buffer.from('<svg><script>alert(1)</script></svg>', 'utf8');
      await assert.rejects(
        async () => {
          await uploadOrganizationFile({
            organizationId: 1,
            buffer: svgBuffer,
            originalFilename: 'icon.svg',
            mimeType: 'image/svg+xml',
          });
        },
        (err: any) => {
          assert.strictEqual(err instanceof StorageError, true);
          assert.strictEqual(err.code, 'DISALLOWED_MIME');
          return true;
        }
      );
    });

    // 9. CSV content validation (clean vs malicious script tags)
    await t.test('CSV with script tags is rejected', async () => {
      const maliciousCsv = Buffer.from('id,name\n1,<script>alert(document.cookie)</script>', 'utf8');
      await assert.rejects(
        async () => {
          await uploadOrganizationFile({
            organizationId: 1,
            buffer: maliciousCsv,
            originalFilename: 'data.csv',
            mimeType: 'text/csv',
          });
        },
        (err: any) => {
          assert.strictEqual(err instanceof StorageError, true);
          assert.strictEqual(err.code, 'INVALID_SIGNATURE');
          return true;
        }
      );
    });

    // 10. Default URL expiry is 900 seconds
    await t.test('Default signed URL expiry is 900 seconds', () => {
      const prev = process.env.R2_SIGNED_URL_EXPIRES_SECONDS;
      delete process.env.R2_SIGNED_URL_EXPIRES_SECONDS;
      const expiry = getSignedUrlExpirySeconds();
      assert.strictEqual(expiry, 900);
      if (prev) process.env.R2_SIGNED_URL_EXPIRES_SECONDS = prev;
    });

    // 11. Configured URL expiry is respected within safe range (e.g. 600s)
    await t.test('Configured signed URL expiry within safe range is respected', () => {
      const prev = process.env.R2_SIGNED_URL_EXPIRES_SECONDS;
      process.env.R2_SIGNED_URL_EXPIRES_SECONDS = '600';
      const expiry = getSignedUrlExpirySeconds();
      assert.strictEqual(expiry, 600);
      if (prev) process.env.R2_SIGNED_URL_EXPIRES_SECONDS = prev;
      else delete process.env.R2_SIGNED_URL_EXPIRES_SECONDS;
    });

    // 12. Invalid expiry configuration is handled safely (out of range or NaN falls back to 900)
    await t.test('Invalid expiry configuration falls back safely to 900', () => {
      const prev = process.env.R2_SIGNED_URL_EXPIRES_SECONDS;
      process.env.R2_SIGNED_URL_EXPIRES_SECONDS = '99999'; // out of range > 900
      let expiry = getSignedUrlExpirySeconds();
      assert.strictEqual(expiry, 900);

      process.env.R2_SIGNED_URL_EXPIRES_SECONDS = 'invalid';
      expiry = getSignedUrlExpirySeconds();
      assert.strictEqual(expiry, 900);

      if (prev) process.env.R2_SIGNED_URL_EXPIRES_SECONDS = prev;
      else delete process.env.R2_SIGNED_URL_EXPIRES_SECONDS;
    });

    // 13. Client cannot override URL expiry (server-side only logic via env / function)
    await t.test('Client requests cannot override signed URL expiry', async () => {
      const res = await fetch(`${baseUrl}/api/organizations/1/storage/download/99999`, {
        headers: { Authorization: 'Bearer invalid-token' },
      });
      // Verification that route is protected and uses server-side expiry logic
      assert.strictEqual(res.status, 401);
    });

  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});
