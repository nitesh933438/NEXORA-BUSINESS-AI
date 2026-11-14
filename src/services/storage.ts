import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { db } from '../db/index.ts';
import { storageFiles } from '../db/schema.ts';
import { eq, and, isNull } from 'drizzle-orm';
import crypto from 'crypto';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
]);

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

function getR2Client() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('FATAL: Cloudflare R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) are missing in production environment. Failing closed.');
    }
  }

  return new S3Client({
    region: 'auto',
    endpoint: accountId ? `https://${accountId}.r2.cloudflarestorage.com` : 'https://mock.r2.cloudflarestorage.com',
    credentials: {
      accessKeyId: accessKeyId || 'mock-access-key',
      secretAccessKey: secretAccessKey || 'mock-secret-key',
    },
  });
}

export function getStorageBucketName(): string {
  return process.env.R2_BUCKET_NAME || 'nexora-production-storage';
}

export function getSignedUrlExpirySeconds(): number {
  const raw = process.env.R2_SIGNED_URL_EXPIRES_SECONDS;
  if (!raw) return 900;
  const parsed = Number(raw);
  if (Number.isNaN(parsed) || parsed < 60 || parsed > 900) {
    return 900; // Safe fallback
  }
  return parsed;
}

export interface UploadFileOptions {
  organizationId: number;
  userId?: number;
  buffer: Buffer;
  originalFilename: string;
  mimeType: string;
}

export class StorageError extends Error {
  constructor(message: string, public statusCode: number = 400, public code: string = 'STORAGE_ERROR') {
    super(message);
    this.name = 'StorageError';
  }
}

/**
 * Validates actual file binary signature (magic bytes) or content structure
 * against the declared MIME type to prevent spoofing, SVG/HTML injection, or empty files.
 */
function validateFileSignature(buffer: Buffer, mimeType: string): void {
  if (!buffer || buffer.length === 0) {
    throw new StorageError('Uploaded file is empty.', 400, 'EMPTY_FILE');
  }

  // Reject SVG and HTML explicitly
  if (mimeType.includes('svg') || mimeType.includes('html') || mimeType === 'image/svg+xml' || mimeType === 'text/html') {
    throw new StorageError('SVG and HTML files are disallowed due to security risks.', 400, 'DISALLOWED_MIME');
  }

  switch (mimeType) {
    case 'image/png': {
      // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
      const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      if (buffer.length < 8 || !buffer.subarray(0, 8).equals(pngHeader)) {
        throw new StorageError('File content does not match valid PNG file signature.', 400, 'INVALID_SIGNATURE');
      }
      break;
    }
    case 'image/jpeg': {
      // JPEG magic bytes: FF D8 FF
      if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
        throw new StorageError('File content does not match valid JPEG file signature.', 400, 'INVALID_SIGNATURE');
      }
      break;
    }
    case 'image/webp': {
      // RIFF header at 0-3 ('RIFF') and WEBP at 8-11 ('WEBP')
      if (
        buffer.length < 12 ||
        buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
        buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
      ) {
        throw new StorageError('File content does not match valid WebP file signature.', 400, 'INVALID_SIGNATURE');
      }
      break;
    }
    case 'image/gif': {
      // GIF87a or GIF89a (47 49 46 38)
      if (buffer.length < 6 || buffer.subarray(0, 4).toString('ascii') !== 'GIF8') {
        throw new StorageError('File content does not match valid GIF file signature.', 400, 'INVALID_SIGNATURE');
      }
      break;
    }
    case 'application/pdf': {
      // %PDF header (25 50 44 46)
      if (buffer.length < 4 || buffer.subarray(0, 4).toString('ascii') !== '%PDF') {
        throw new StorageError('File content does not match valid PDF file signature.', 400, 'INVALID_SIGNATURE');
      }
      break;
    }
    case 'text/csv': {
      // Check for binary garbage or null bytes; require text content
      const sample = buffer.subarray(0, Math.min(buffer.length, 1024));
      if (sample.includes(0x00)) {
        throw new StorageError('CSV file contains binary null bytes and is invalid.', 400, 'INVALID_SIGNATURE');
      }
      const text = sample.toString('utf8');
      if (text.includes('<script') || text.includes('<html') || text.includes('<?php')) {
        throw new StorageError('CSV file contains executable or script tags.', 400, 'INVALID_SIGNATURE');
      }
      break;
    }
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
      // XLSX is a ZIP archive containing spreadsheet xml entries. Check ZIP magic bytes (50 4B 03 04)
      if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
        throw new StorageError('XLSX file is not a valid ZIP-based spreadsheet archive.', 400, 'INVALID_SIGNATURE');
      }
      const contentStr = buffer.toString('utf8', 0, Math.min(buffer.length, 4096));
      if (!contentStr.includes('xl/') && !contentStr.includes('[Content_Types].xml')) {
        throw new StorageError('XLSX archive does not contain valid spreadsheet structure.', 400, 'INVALID_SIGNATURE');
      }
      break;
    }
    case 'application/vnd.ms-excel': {
      // Compound file binary format (D0 CF 11 E0 A1 B1 1A E1) or CSV-like
      const cfbfHeader = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
      if (buffer.length >= 8 && buffer.subarray(0, 8).equals(cfbfHeader)) {
        break;
      }
      // Or fallback to text/CSV validation if stored as tab/comma delimited
      const sample = buffer.subarray(0, Math.min(buffer.length, 1024));
      if (sample.includes(0x00)) {
        throw new StorageError('Excel file signature is invalid or corrupted.', 400, 'INVALID_SIGNATURE');
      }
      break;
    }
    default:
      throw new StorageError(`Unsupported MIME type signature validation: ${mimeType}`, 400, 'DISALLOWED_MIME');
  }
}

export async function uploadOrganizationFile(options: UploadFileOptions) {
  const { organizationId, userId, buffer, originalFilename, mimeType } = options;

  if (!organizationId || organizationId <= 0) {
    throw new StorageError('Invalid organization ID for file upload.', 400, 'INVALID_ORG');
  }

  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new StorageError(`Unsupported or disallowed file MIME type: ${mimeType}`, 400, 'DISALLOWED_MIME');
  }

  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    throw new StorageError(`File size exceeds maximum limit of 10MB (got ${(buffer.length / 1024 / 1024).toFixed(2)}MB).`, 400, 'FILE_TOO_LARGE');
  }

  // Validate actual file signature/magic bytes before doing anything with R2
  validateFileSignature(buffer, mimeType);

  const sanitizedFilename = originalFilename.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const uniqueKey = `org_${organizationId}/${crypto.randomUUID()}_${sanitizedFilename}`;
  const bucket = getStorageBucketName();
  const checksum = crypto.createHash('sha256').update(buffer).digest('hex');

  const s3 = getR2Client();

  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: uniqueKey,
        Body: buffer,
        ContentType: mimeType,
        ChecksumSHA256: checksum,
      })
    );
  } catch (error: any) {
    console.error('[STORAGE_UPLOAD_ERROR] Failed to upload object to R2:', error);
    throw new StorageError('Failed to upload file to persistent object storage.', 500, 'STORAGE_UPLOAD_FAILED');
  }

  const [record] = await db
    .insert(storageFiles)
    .values({
      organizationId,
      uploadedByUserId: userId || null,
      storageProvider: 'cloudflare-r2',
      bucket,
      objectKey: uniqueKey,
      originalFilename,
      mimeType,
      fileSize: buffer.length,
      checksum,
    })
    .returning();

  return record;
}

export async function getOrganizationFileSignedUrl(organizationId: number, fileId: number): Promise<string> {
  const [fileRecord] = await db
    .select()
    .from(storageFiles)
    .where(
      and(
        eq(storageFiles.id, fileId),
        eq(storageFiles.organizationId, organizationId),
        isNull(storageFiles.deletedAt)
      )
    );

  if (!fileRecord) {
    throw new StorageError('File not found, deleted, or access denied.', 404, 'FILE_NOT_FOUND');
  }

  const s3 = getR2Client();
  const command = new GetObjectCommand({
    Bucket: fileRecord.bucket,
    Key: fileRecord.objectKey,
  });

  const expiresIn = getSignedUrlExpirySeconds();

  try {
    const signedUrl = await getSignedUrl(s3, command, { expiresIn });
    return signedUrl;
  } catch (error: any) {
    console.error('[STORAGE_PRESIGN_ERROR] Failed to generate signed URL:', error);
    throw new StorageError('Failed to generate secure file access URL.', 500, 'PRESIGN_FAILED');
  }
}

export async function deleteOrganizationFile(organizationId: number, fileId: number): Promise<void> {
  const [fileRecord] = await db
    .select()
    .from(storageFiles)
    .where(and(eq(storageFiles.id, fileId), eq(storageFiles.organizationId, organizationId)));

  if (!fileRecord) {
    throw new StorageError('File not found or access denied.', 404, 'FILE_NOT_FOUND');
  }

  const s3 = getR2Client();
  try {
    await s3.send(
      new DeleteObjectCommand({
        Bucket: fileRecord.bucket,
        Key: fileRecord.objectKey,
      })
    );
  } catch (error: any) {
    console.error('[STORAGE_DELETE_ERROR] Failed to delete object from R2:', error);
  }

  await db
    .update(storageFiles)
    .set({ deletedAt: new Date() })
    .where(eq(storageFiles.id, fileId));
}
