# StoreSnap API Documentation

Base URL: `/api` (local: `http://localhost:5000/api`)

List endpoints support optional `?page=1&limit=50`, returning `X-Total-Count`, `X-Page`, and `X-Limit` headers (or `{ items, total, page, limit }` when `paginate=true`).

### Health
- `GET /health` — Service version, active payment mode (`Assisted UPI reconciliation` or `gateway_webhook_hmac`), auth enforcement, and transaction requirement.

### Public Storefront & Photo Serving (Unauthenticated, Sanitized)
- `GET /store/public/:storeId` — Returns sanitized shop metadata (no `ownerId`, `ownerName`, or `gstin`) and published products (`isPublished !== false`, `isDeleted !== true`, no `rawScanText` or `photoStorageKey`). Returns `400` on invalid `storeId`, `404` when not found.
- `POST /store/public/:storeId/orders` — Rate-limited public checkout. Derives line prices and `totalAmount` strictly from DB `Product` records, enforces stock `>= qty`, deduplicates via `idempotencyKey`, and creates `channel: 'STOREFRONT'` order with `reconciliationStatus: 'PENDING_MANUAL'`.
- `GET /products/photo/:storeId/:filename` — Serves validated pack photos under `Backend/uploads/` with path-traversal guards, extension allow-list, and `X-Content-Type-Options: nosniff`.
- `GET /store/logo/:storeId/:filename` — Serves validated optional shop logos under `Backend/uploads/` with path-traversal guards, extension allow-list, and `X-Content-Type-Options: nosniff`.

### `/auth`
- `POST /auth/register` — Creates `owner` account (`bcryptjs` cost ≥ 12), store record, access JWT, and HttpOnly refresh cookie. Validates email, E.164 Indian mobile, and matching `confirmPassword`.
- `POST /auth/login` — Authenticates active user, issues access JWT + rotated refresh cookie.
- `POST /auth/forgot-password` — Rate-limited, non-enumerating password reset request by email or mobile. Returns `devResetToken` only when `NODE_ENV !== 'production'`.
- `POST /auth/reset-password` — Rate-limited reset token verification, password update, and revocation of all active refresh sessions.
- `POST /auth/refresh` — Rotates HttpOnly refresh token with family-wide reuse detection.
- `POST /auth/logout` — Revokes refresh token in MongoDB and clears cookie.
- `GET /auth/me` — Authenticated profile (`requireAuth`).
- `POST /auth/staff` — Creates `staff` account inside caller's store (`requireAuth`, `requireRole('owner')`).

### `/products`
- `GET /products?storeId=&search=&category=&page=&limit=` — Lists active SKUs.
- `GET /products/export.csv?storeId=` — Downloads CSV backup (`owner` role).
- `POST /products/upload-photo` — Multipart `photo` upload validated by MIME, extension, size cap, and magic bytes; returns `{ storageKey, imageUrl, mimeType, sizeBytes, sha256, ocrText, ocrSource }`.
- `GET /products/:productId?storeId=` — Fetches single product.
- `POST /products` / `PUT /products/:productId` — Creates/upserts/updates SKU (`imageUrl`, `photoStorageKey`, `isPublished`, real calendar `expiryDate`).
- `DELETE /products/:productId?storeId=` — Soft-deletes SKU (`owner` role).

### `/orders`
- `GET /orders?storeId=&paymentMode=&status=&orderStatus=&page=&limit=` — Lists orders.
- `GET /orders/export.csv?storeId=` — Downloads CSV backup (`owner` role, includes `Order Status`).
- `POST /orders` — Creates order inside MongoDB transaction with `stockQty >= qty` guard (`409 INSUFFICIENT_STOCK`), optional `idempotencyKey`, and pending udhaar creation for `UDHAAR` orders.
- `PATCH /orders/:orderId/status` — Updates `orderStatus` (`NEW`, `CONFIRMED`, `PACKED`, `COMPLETED`, `CANCELLED`).
- `POST /orders/:orderId/reconcile` — Confirms **Assisted UPI reconciliation** via UTR reference.

### `/udhaar`
- `GET /udhaar?storeId=&status=&page=&limit=` — Lists entries with computed `paidAmount`, `balanceAmount`, `status`, and `payments[]`.
- `GET /udhaar/export.csv?storeId=` — Downloads CSV backup (`owner` role, includes paid & balance columns).
- `POST /udhaar` — Creates credit entry (`paidAmount: 0`, `balanceAmount: amount`).
- `POST /udhaar/:udhaarId/payments` — Appends an immutable partial or full payment (`0 < amount <= remainingBalance`, UTR required for `UPI_ASSISTED`, idempotent by `paymentId`). Rejects overpayments (`400`) and already-settled entries (`409`).
- `POST /udhaar/:udhaarId/settle` — Appends final remaining balance payment and closes entry.

### `/customers`
- `GET /customers?storeId=&search=&page=&limit=` — Lists/searches buyers.
- `POST /customers` — Creates buyer.
- `PUT /customers/:customerId` — Updates buyer profile (`name`, `phone`, `usualItem`, `notes`).
- `GET /customers/:customerId/history?storeId=` — Returns buyer's orders, computed udhaar ledger rows, and `outstandingBalance`.

### `/expiry`, `/store`, `/sync`, `/repeat-purchase`, `/payments`
- `GET /expiry?storeId=&days=14` — Returns expiry urgency and suggested clearance discount.
- `GET /store?storeId=`, `PUT /store` (`owner` — validates `storeType`, `gstin`, `upiId`, `logoUrl`, `logoStorageKey`, `defaultAttributionDays`).
- `POST /store/upload-logo` (`owner`, multipart field `logo`, max 2 MB) — Validates MIME, extension, and magic bytes; saves optional shop profile photo and returns `{ storeId, logoUrl, storageKey, mimeType, sizeBytes, store }`.
- `POST /sync/push` — `{ storeId, ops[] }`: atomic per-op execution with `client_op_id` deduplication (`APPLIED`, `ACK_DUPLICATE`, `CONFLICT`, `INVALID`). Supports product (`UPSERT`/`DELETE`/`ADJUST_STOCK`), order (`CREATE`/`UPDATE_STATUS`), udhaar (`CREATE`/`PAYMENT`/`SETTLE`), customer, nudge, and store ops.
- `GET /sync/pull?storeId=&since=<ISO>` — Returns delta updates plus `serverTs`.
- `GET /repeat-purchase/summary?storeId=&windowDays=7&riskMultiplier=1.25` — Returns `attributedRetainedRevenue`, `baselineRevenue`, `attributedOrderIds`, `nudgesSent`, `atRiskCount`, and scored `customers`.
- `GET /repeat-purchase/nudges`, `POST /repeat-purchase/nudges`.
- `GET /payments/upi-link?storeId=&amount=&txnRef=` — Generates `upi://pay` deep link with active verification mode label.
- `POST /payments/webhook` — Constant-time HMAC-SHA256 verification (`PAYMENT_WEBHOOK_SECRET`); returns `503 GATEWAY_NOT_CONFIGURED` when unset.
