# Security Architecture & Controls

## Enforced Controls
- **Password Hashing:** `bcryptjs` with cost ≥ 12 (`BCRYPT_COST`); plaintext and legacy hashes rejected.
- **Startup Secret Guards:** When `NODE_ENV=production`, server fails fast if `JWT_SECRET` or `JWT_REFRESH_SECRET` are missing, weak, or `< 32` characters, or if `CORS_ORIGIN` contains `*`.
- **Token Lifecycle & Reset Flow:** Short-lived typed access JWTs (`15m`) paired with HttpOnly, `SameSite=Lax/Strict`, `Secure` (prod) refresh cookies stored as SHA-256 hashes with automatic rotation, logout revocation, and family-wide reuse revocation. Password reset tokens are stored hashed, expire in 30 minutes, use non-enumerating responses, and revoke all existing refresh sessions on reset.
- **Tenant Isolation & RBAC:** `ENFORCE_AUTH=true` defaults in production. Protected routers enforce `tenantGuard` (`req.user.storeId === targetStoreId`, `403` on mismatch). Owner-only operations (CSV exports, product deletes, store edits, staff creation) enforce `requireRole('owner')`. Logout clears `storesnap_store_id` and `storesnap_store_profile` on shared devices.
- **Public Storefront & Photo Hardening:** `GET /api/store/public/:storeId` strips `ownerId`, `ownerName`, `gstin`, `rawScanText`, and `photoStorageKey` (while exposing public `logoUrl` and `imageUrl`). `POST /api/store/public/:storeId/orders` is rate-limited, derives prices strictly server-side, guards `stockQty >= qty`, deduplicates via `idempotencyKey`, and keeps UPI orders `PENDING_MANUAL`. `GET /api/products/photo/:storeId/:filename` and `GET /api/store/logo/:storeId/:filename` block `..`, path separators, and non-image extensions, verify canonical containment inside `RESOLVED_UPLOADS_DIR`, and set `X-Content-Type-Options: nosniff`. `PUT /api/store` rejects unsafe `logoUrl` schemes and `..` in `logoStorageKey`.
- **Transport, Headers & Logging:** `helmet`, strict CORS allow-list, `1MB` JSON limit, `X-Request-Id` correlation, and structured JSON logging with PII/secret redaction (`password`, `token`, `cookie`, `email`, `phone`, `upiRef`).
- **Rate Limiting:** Redis fixed-window limiter when `REDIS_URL` is configured, with bounded LRU-like key eviction in memory fallback.
- **File Uploads:** `multer` memory storage with size cap (`MAX_UPLOAD_BYTES`), extension/MIME allow-list (blocking SVG/HTML), path-traversal guards, sanitized storage keys, and magic-byte sniffing (JPEG/PNG/WebP/HEIC).
- **CSV & Payments:** Formula-injection neutralization (`'=`) on all CSV exports. Optional gateway webhooks enforce constant-time HMAC-SHA256 verification and return `503` when unconfigured, keeping confirmation explicitly scoped as **Assisted UPI reconciliation**.

## Remaining Limitations (Before Public Production Launch)
1. **Password-reset delivery provider:** Email/SMS sending is not integrated; `devResetToken` is only returned when `NODE_ENV !== 'production'`. Wire SMTP/SES/MSG91/Twilio before production launch.
2. **External image storage:** Uploaded pack photos currently save to `Backend/uploads/` on local disk. Switch to S3/R2/GCS for multi-replica deployments.
3. **Redis & MongoDB RS required in production:** Ensure `REDIS_URL` points to managed Redis (avoiding per-instance memory rate limiting) and `MONGO_URI` points to a replica set so multi-document transactions run reliably.
4. **Unused `zod` package:** `zod` is present in `Backend/package.json` while custom validators are currently active; remove it or standardize schemas across routes during the next maintenance pass.
5. **TLS & reverse proxy:** Terminate HTTPS at Nginx/ALB and set `COOKIE_SECURE=true`.
6. **Live E2E verification:** MongoDB, Redis, Docker, and Chrome remote debugging must be running in CI/staging to validate full live transactions, cookies, camera permissions, and visual responsiveness.
