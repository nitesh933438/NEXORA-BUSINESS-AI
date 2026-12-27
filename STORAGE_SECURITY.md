# Nexora Business AI — Storage Security Model

## Security Controls
1. **Tenant Isolation:** Every file upload and download request is validated against active organization membership (`verifyTenantAccess`). Cross-tenant access is strictly blocked.
2. **Real File Signature (Magic Bytes) Validation:** Every uploaded file buffer is inspected server-side for valid magic bytes (PNG, JPEG, WebP, GIF, PDF, XLSX, CSV, CFBF Excel) matching the declared MIME type, rejecting spoofed extensions, empty files, or executable/SVG/HTML payloads.
3. **Size Limits:** Hard enforcement of 10MB per file upload.
4. **Configurable Short-Lived Signed URLs:** Downloads are served via short-lived presigned URLs defaulting to 900 seconds (15 minutes), configurable between 60 and 900 seconds via `R2_SIGNED_URL_EXPIRES_SECONDS`. Deleted or soft-deleted files cannot receive new signed URLs.
5. **Path Traversal Prevention:** Object keys are generated server-side using UUIDs and sanitized filenames, preventing directory traversal attacks.
