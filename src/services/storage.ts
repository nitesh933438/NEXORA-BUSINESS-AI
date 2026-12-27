import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { db } from '../db/index.ts';
import {
  employeeDocuments,
  employees,
  expenses,
  incomes,
  organizations,
  products,
  storageFiles,
  taskAttachments,
  tasks,
} from '../db/schema.ts';
import { eq, and, isNull } from 'drizzle-orm';
import crypto from 'crypto';

export const ALLOWED_STORAGE_MODULES = [
  'products-inventory',
  'crm',
  'quotations-invoices',
  'projects-tasks',
  'income-expenses',
  'employees-hr',
  'marketing-campaigns',
  'profile-settings',
] as const;

export type StorageAllowedModule = (typeof ALLOWED_STORAGE_MODULES)[number];

const ALLOWED_STORAGE_MODULE_SET = new Set<string>(ALLOWED_STORAGE_MODULES);

export function isAllowedStorageModule(moduleKey: unknown): moduleKey is StorageAllowedModule {
  return typeof moduleKey === 'string' && ALLOWED_STORAGE_MODULE_SET.has(moduleKey.trim());
}

export interface StorageTestAdapter {
  putObject?: (params: {
    bucket: string;
    objectKey: string;
    buffer: Buffer;
    mimeType: string;
    checksum: string;
  }) => Promise<void>;
  getSignedDownloadUrl?: (params: {
    bucket: string;
    objectKey: string;
    expiresIn: number;
  }) => Promise<string>;
  deleteObject?: (params: { bucket: string; objectKey: string }) => Promise<void>;
}

let customTestStorageAdapter: StorageTestAdapter | null = null;

export function setStorageAdapterForTesting(adapter: StorageTestAdapter | null) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('setStorageAdapterForTesting can only be invoked in NODE_ENV=test');
  }
  customTestStorageAdapter = adapter;
}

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
  const bucketName = process.env.R2_BUCKET_NAME?.trim();
  if (!bucketName && process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: R2_BUCKET_NAME is required in production. Refusing to use a fallback bucket.');
  }
  return bucketName || 'nexora-production-storage';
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
  moduleKey?: StorageAllowedModule | string;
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
  const { organizationId, userId, buffer, originalFilename, mimeType, moduleKey } = options;

  if (!organizationId || organizationId <= 0) {
    throw new StorageError('Invalid organization ID for file upload.', 400, 'INVALID_ORG');
  }

  let validatedModule: StorageAllowedModule | undefined;
  if (moduleKey !== undefined) {
    const trimmedModule = String(moduleKey).trim();
    if (!isAllowedStorageModule(trimmedModule)) {
      throw new StorageError(
        `Invalid or disallowed storage module scope '${trimmedModule}'.`,
        400,
        'INVALID_STORAGE_MODULE'
      );
    }
    validatedModule = trimmedModule;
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
  const modulePrefix = validatedModule ? `mod_${validatedModule}/` : '';
  const uniqueKey = `org_${organizationId}/${modulePrefix}${crypto.randomUUID()}_${sanitizedFilename}`;
  const bucket = getStorageBucketName();
  const checksumHex = crypto.createHash('sha256').update(buffer).digest('hex');
  const checksum = crypto.createHash('sha256').update(buffer).digest('base64');

  try {
    if (process.env.NODE_ENV === 'test' && customTestStorageAdapter?.putObject) {
      await customTestStorageAdapter.putObject({
        bucket,
        objectKey: uniqueKey,
        buffer,
        mimeType,
        checksum,
      });
    } else {
      const s3 = getR2Client();
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: uniqueKey,
          Body: buffer,
          ContentType: mimeType,
          ChecksumSHA256: checksum,
        })
      );
    }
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

export function extractStorageModuleFromObjectKey(
  objectKey: string,
  organizationId: number
): StorageAllowedModule | null {
  if (!objectKey || !organizationId) return null;
  const match = objectKey.match(/^org_(\d+)\/mod_([a-z0-9-]+)\//);
  if (!match) return null;
  if (Number(match[1]) !== organizationId) return null;
  const candidate = match[2];
  return isAllowedStorageModule(candidate) ? candidate : null;
}

export type StorageEntityReferenceMap = Map<number, Set<StorageAllowedModule>>;

function registerEntityFileRef(
  refMap: StorageEntityReferenceMap,
  organizationId: number,
  rawUrl: string | null | undefined,
  moduleKey: StorageAllowedModule
) {
  if (!rawUrl) return;
  const match = String(rawUrl)
    .trim()
    .match(/^\/api\/organizations\/(\d+)\/storage\/download\/(\d+)$/);
  if (!match) return;
  if (Number(match[1]) !== organizationId) return;
  const fileId = Number(match[2]);
  if (!fileId || Number.isNaN(fileId)) return;
  const existing = refMap.get(fileId) || new Set<StorageAllowedModule>();
  existing.add(moduleKey);
  refMap.set(fileId, existing);
}

export async function loadOrganizationStorageReferences(
  organizationId: number
): Promise<StorageEntityReferenceMap> {
  const refMap: StorageEntityReferenceMap = new Map();

  const [orgRows, productRows, expenseRows, incomeRows, empDocRows, empProfileRows, taskAttRows] =
    await Promise.all([
      db
        .select({ logoUrl: organizations.logoUrl })
        .from(organizations)
        .where(eq(organizations.id, organizationId)),
      db
        .select({ imageUrl: products.imageUrl })
        .from(products)
        .where(eq(products.organizationId, organizationId)),
      db
        .select({ receiptUrl: expenses.receiptUrl })
        .from(expenses)
        .where(eq(expenses.organizationId, organizationId)),
      db
        .select({ attachmentUrl: incomes.attachmentUrl })
        .from(incomes)
        .where(eq(incomes.organizationId, organizationId)),
      db
        .select({ fileUrl: employeeDocuments.fileUrl })
        .from(employeeDocuments)
        .where(eq(employeeDocuments.organizationId, organizationId)),
      db
        .select({ profileImageUrl: employees.profileImageUrl })
        .from(employees)
        .where(eq(employees.organizationId, organizationId)),
      db
        .select({ fileUrl: taskAttachments.fileUrl })
        .from(taskAttachments)
        .innerJoin(tasks, eq(taskAttachments.taskId, tasks.id))
        .where(eq(tasks.organizationId, organizationId)),
    ]);

  for (const row of orgRows) {
    registerEntityFileRef(refMap, organizationId, row.logoUrl, 'profile-settings');
  }
  for (const row of productRows) {
    registerEntityFileRef(refMap, organizationId, row.imageUrl, 'products-inventory');
  }
  for (const row of expenseRows) {
    registerEntityFileRef(refMap, organizationId, row.receiptUrl, 'income-expenses');
  }
  for (const row of incomeRows) {
    registerEntityFileRef(refMap, organizationId, row.attachmentUrl, 'income-expenses');
  }
  for (const row of empDocRows) {
    registerEntityFileRef(refMap, organizationId, row.fileUrl, 'employees-hr');
  }
  for (const row of empProfileRows) {
    registerEntityFileRef(refMap, organizationId, row.profileImageUrl, 'employees-hr');
  }
  for (const row of taskAttRows) {
    registerEntityFileRef(refMap, organizationId, row.fileUrl, 'projects-tasks');
  }

  return refMap;
}

/**
 * Classifies a stored file strictly from server-owned DB metadata & entity references.
 * Fails closed (returns null) when classification is missing, invalid, or ambiguous.
 */
export function classifyStorageFile(
  file: { id: number; organizationId: number; objectKey: string },
  entityRefs: StorageEntityReferenceMap
): StorageAllowedModule | null {
  const linkedModules = entityRefs.get(file.id);
  const keyModule = extractStorageModuleFromObjectKey(file.objectKey, file.organizationId);

  if (linkedModules && linkedModules.size > 1) {
    return null;
  }

  if (linkedModules && linkedModules.size === 1) {
    const linkedModule = Array.from(linkedModules)[0];
    if (keyModule && keyModule !== linkedModule) {
      return null;
    }
    return linkedModule;
  }

  if (keyModule) {
    return keyModule;
  }

  return null;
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

  const expiresIn = getSignedUrlExpirySeconds();

  if (process.env.NODE_ENV === 'test' && customTestStorageAdapter?.getSignedDownloadUrl) {
    return await customTestStorageAdapter.getSignedDownloadUrl({
      bucket: fileRecord.bucket,
      objectKey: fileRecord.objectKey,
      expiresIn,
    });
  }

  const s3 = getR2Client();
  const command = new GetObjectCommand({
    Bucket: fileRecord.bucket,
    Key: fileRecord.objectKey,
  });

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
    .where(
      and(
        eq(storageFiles.id, fileId),
        eq(storageFiles.organizationId, organizationId),
        isNull(storageFiles.deletedAt)
      )
    );

  if (!fileRecord) {
    throw new StorageError('File not found or access denied.', 404, 'FILE_NOT_FOUND');
  }

  try {
    if (process.env.NODE_ENV === 'test' && customTestStorageAdapter?.deleteObject) {
      await customTestStorageAdapter.deleteObject({
        bucket: fileRecord.bucket,
        objectKey: fileRecord.objectKey,
      });
    } else {
      const s3 = getR2Client();
      await s3.send(
        new DeleteObjectCommand({
          Bucket: fileRecord.bucket,
          Key: fileRecord.objectKey,
        })
      );
    }
  } catch (error: any) {
    console.error('[STORAGE_DELETE_ERROR] Failed to delete object from R2:', error);
  }

  await db
    .update(storageFiles)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(eq(storageFiles.id, fileId));
}
