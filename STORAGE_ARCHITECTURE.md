# Nexora Business AI — Storage Architecture

## Overview
Nexora Business AI uses Cloudflare R2 (an S3-compatible, zero-egress object storage service) to manage persistent multi-tenant business files, including profile avatars, company logos, product images, and document attachments.

## Components
- **Storage Service (`src/services/storage.ts`)**: Centralized abstraction layer utilizing `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`.
- **Database Metadata (`storage_files` table)**: Tenant-scoped object metadata ensuring ACID consistency between database records and storage objects.
- **Security & Authorization**: Tenant membership verification, MIME allowlists, size caps (10MB), and cryptographically secure randomized object keys.
