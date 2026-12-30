# StoreSnap — Snap. Speak. Sell.

**Your shop, online in minutes.**
Offline-first retail ledger, camera OCR expiry tracker, voice product entry, Udhaar book, public storefront, QR payments, and repeat-buyer retention platform for neighbourhood kirana, medical, and general stores.

## Tech Stack
- **Frontend:** React 18 + Vite 5 + React Router 6 (`tesseract.js` OCR, Web Speech API, `qrcode`)
- **Backend:** Node.js + Express 4 + Zod + Multer + Helmet + CORS + JWT (`bcryptjs` cost ≥ 12)
- **Database:** MongoDB Atlas (replica set recommended for atomic transactions)
- **Offline Storage:** IndexedDB v2 + Service Worker + idempotent `client_op_id` sync queue

## Core Features
- **Shopkeeper Workflow:** Product CRUD with image upload, categories, units, search, stock filters, sorting, stock-in/stock-out, and low-stock alerts.
- **Scan Product & Expiry:** Live rear camera + gallery upload, client-side `tesseract.js` OCR, deterministic expiry parser (`EXP 15/08/2027`, `BEST BEFORE 12/2027`, `BB 03/27`), manual correction, and mandatory confirmation before saving.
- **Voice Entry:** Browser Web Speech API (`en-IN`, `hi-IN`, `kn-IN`) extracting product name, price, and quantity with manual fallback.
- **Expiry Tracker:** Expired, ≤ 7 days, ≤ 14 days, ≤ 30 days, and all-expiry filters with clearance discount suggestions and WhatsApp deal sharing.
- **Orders & Udhaar Book:** Fulfillment statuses (`NEW`, `CONFIRMED`, `PACKED`, `COMPLETED`, `CANCELLED`), duplicate stock deduction prevention via `idempotencyKey`, append-only partial/full Udhaar repayments (Cash / Assisted UPI), duplicate repayment and overpayment prevention.
- **Public Storefront:** Real shop data and published products at `/shop/:storeId`, category filters, search, persistent `localStorage` cart, pickup/delivery toggle, server-priced checkout, and authorized order tracking (`GET /api/store/public/:storeId/orders/:orderId?phone=...`).
- **Storefront QR & UPI QR:** Separate QR codes for the public storefront URL and UPI payment deep-link (`upi://pay`), each with PNG download and share actions.
- **Honest Payment Reconciliation:** Entering a UPI reference/UTR never auto-marks a payment as verified; explicit reconciliation (`POST /api/orders/:orderId/reconcile`) prevents duplicate confirmation and reused UTR numbers within the same store. When no licensed payment gateway credentials are configured, `/api/payments/webhook` returns `503` and StoreSnap uses **Assisted UPI reconciliation**.
- **Offline-First Sync:** Queues product, stock, order, Udhaar, and store operations in IndexedDB when offline, detects restored connectivity, syncs idempotently, and displays online/offline status, pending count, and last sync time in **Settings & sync**.

## Local Setup (Windows PowerShell)

### 1. Backend
```powershell
Set-Location e:\StoreSnap\Backend
Copy-Item .env.example .env
# Edit .env with your MongoDB Atlas MONGO_URI and strong >=32-char JWT secrets
npm install
npm test
npm run dev
```

### 2. Frontend (separate PowerShell window)
```powershell
Set-Location e:\StoreSnap\Frontend
Copy-Item .env.example .env
npm install
npm run build
npm run dev
```

### 3. Production Preview & Testing
```powershell
# Backend unit & API tests
Set-Location e:\StoreSnap\Backend
npm test

# Frontend production build
Set-Location e:\StoreSnap\Frontend
npm run build
npm run preview
```

## Production Deployment Guide

### 1. MongoDB Atlas Configuration
1. Create an **M0/M10+ replica-set cluster** in MongoDB Atlas.
2. Add your backend host's outbound IP addresses to **Network Access**.
3. Create a least-privilege database user (`readWrite` on the `storesnap` database).
4. Set `MONGO_URI=mongodb+srv://<user>:<url_encoded_password>@<cluster>.mongodb.net/storesnap?retryWrites=true&w=majority`.

### 2. Environment Variables (Backend Production)
```env
NODE_ENV=production
PORT=5000
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/storesnap?retryWrites=true&w=majority
JWT_SECRET=<random-32-plus-char-secret>
JWT_REFRESH_SECRET=<different-random-32-plus-char-secret>
ACCESS_TOKEN_TTL=15m
REFRESH_TOKEN_TTL_DAYS=7
BCRYPT_COST=12
CORS_ORIGIN=https://app.yourdomain.com
ENFORCE_AUTH=true
REQUIRE_TRANSACTIONS=true
COOKIE_SECURE=true
COOKIE_SAME_SITE=lax
MAX_UPLOAD_BYTES=5242880
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=180
# Optional external services:
REDIS_URL=
PAYMENT_GATEWAY_PROVIDER=assisted_upi
PAYMENT_WEBHOOK_SECRET=
OCR_API_URL=
OCR_API_KEY=
S3_BUCKET=
S3_REGION=
```

### 3. Environment Variables (Frontend Production)
```env
VITE_API_BASE_URL=https://api.yourdomain.com/api
```

### 4. Hosting, HTTPS, CORS & Domain Setup
- **Backend Hosting (Render):** Use the included [Backend/render.yaml](Backend/render.yaml) Blueprint (or deploy `Backend/` manually on Render/Railway/Fly.io/Docker). Set `healthCheckPath: /api/health`, `buildCommand: npm ci`, and `startCommand: npm start`. Express uses `process.env.PORT`, `app.set('trust proxy', 1)`, and graceful `SIGTERM`/`SIGINT` shutdown.
- **Frontend Hosting (Vercel):** Deploy `Frontend/` using the included [Frontend/vercel.json](Frontend/vercel.json) SPA rewrite (`/(.*) → /index.html`) and security headers. Set `VITE_API_BASE_URL=https://api.yourdomain.com/api` in Vercel Environment Variables before building.
- **CORS:** Set `CORS_ORIGIN` on the backend to your exact HTTPS frontend origin(s) (no `*` wildcard in production).
- **File Storage:** Local `Backend/uploads/` works on a persistent disk volume. For multi-instance or ephemeral cloud deployments, configure S3-compatible object storage (`S3_BUCKET`, `S3_REGION`).

### 5. Pre-Deployment Folder Structure
```text
e:\StoreSnap
├── Backend/
│   ├── src/
│   │   ├── config/          # environment, MongoDB Atlas, Redis
│   │   ├── controllers/     # auth, products, orders, udhaar, expiry, store, sync, payments
│   │   ├── middleware/      # JWT auth, tenantGuard, RBAC, rate limit, multer upload, validation
│   │   ├── models/          # Mongoose schemas
│   │   ├── routes/          # 10 Express routers
│   │   ├── services/        # Business logic & transactional sync
│   │   ├── utils/           # ApiError, CSV, JWT, logger, magicBytes, payments, transactions
│   │   └── validators/      # Request validators
│   ├── tests/               # 22 Node.js unit/API tests
│   ├── .env.example
│   ├── .env.production.example
│   ├── Dockerfile
│   └── render.yaml
└── Frontend/
    ├── src/
    │   ├── components/      # layout, StorefrontQrCard, UpiQrCard
    │   ├── context/         # AuthContext, LanguageContext, OfflineContext (/api/health probe)
    │   ├── database/        # IndexedDB v2 (sync_queue + caches)
    │   ├── hooks/           # useAuth, useOffline, useSync (auto-sync on reconnect)
    │   ├── pages/           # Dashboard, ScanProduct, Products, AddProduct, Expiry, Orders, Udhaar, Repeat, MyStore, Settings, PublicStorefront, Login, Register
    │   ├── services/        # api client, auth/product/order/customer services
    │   ├── sync/            # syncManager & syncQueue (client_op_id dedupe)
    │   └── utils/           # dateUtils, labelParser, ocrWorker (preprocessing), voiceParser, validation
    ├── .env.example
    ├── .env.production.example
    ├── Dockerfile
    ├── nginx.conf
    ├── vercel.json
    └── vite.config.js
```

### 6. Deployment Checklist
- [ ] `GET /api/health` returns `ok: true`, `database: "connected"`, `enforceAuth: true`, `transactionsRequired: true`
- [ ] MongoDB Atlas uses dedicated least-privilege DB user and restricted IP access (remove `0.0.0.0/0` where possible)
- [ ] `JWT_SECRET` and `JWT_REFRESH_SECRET` are distinct random strings ≥ 32 characters
- [ ] `CORS_ORIGIN` matches the exact deployed HTTPS frontend URL
- [ ] No `MONGO_URI` or backend secrets exist in frontend env vars or GitHub
- [ ] Registration, Login, Product CRUD, Image Upload, Public Storefront, Orders, Udhaar, QR codes, and Offline Sync verified over HTTPS

### 7. Troubleshooting
- **App shows "Offline: ON":** Check the header **Offline Mode** toggle (`storesnap_force_offline` in `localStorage`) — turn it off to resume automatic `/api/health` probing.
- **App shows "Server unavailable":** Browser is online, but `${VITE_API_BASE_URL}/health` did not respond. Verify the backend is running and `CORS_ORIGIN` permits the frontend origin.
- **Webhook returns `503`:** Expected when `PAYMENT_GATEWAY_PROVIDER` / `PAYMENT_WEBHOOK_SECRET` are unconfigured; StoreSnap uses **Assisted UPI reconciliation**.

### 8. Health Check
Verify the running backend:
```powershell
Invoke-RestMethod -Uri "https://api.yourdomain.com/api/health"
```
Expected response includes `"ok": true`, `"database": "connected"`, `"enforceAuth": true`, `"transactionsRequired": true`, and `"paymentMode": "Assisted UPI reconciliation"` (or `"gateway_webhook_hmac"` when a payment gateway is configured).

## API Highlights
- `GET /api/health` — Service, DB, auth, transaction, and payment-mode health check
- `POST /api/auth/register`, `/login`, `/refresh`, `/logout`, `GET /api/auth/me`
- `GET/POST/PUT/DELETE /api/products`, `POST /api/products/upload-photo`, `GET /api/products/photo/:storeId/:filename`
- `GET /api/expiry?storeId=...&days=...`
- `GET/POST /api/orders`, `PATCH /api/orders/:orderId/status`, `POST /api/orders/:orderId/reconcile`
- `GET/POST /api/udhaar`, `POST /api/udhaar/:udhaarId/payments`, `POST /api/udhaar/:udhaarId/settle`
- `GET /api/store/public/:storeId` — Sanitized public storefront
- `POST /api/store/public/:storeId/orders` — Server-priced public checkout
- `GET /api/store/public/:storeId/orders/:orderId?phone=...` — Authorized public order tracking
- `POST /api/sync/push`, `GET /api/sync/pull` — Idempotent offline sync
- `GET /api/payments/upi-link`, `POST /api/payments/webhook` (returns `503` when gateway credentials are unconfigured)
