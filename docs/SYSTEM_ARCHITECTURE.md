# StoreSnap System Architecture

```text
React 18 PWA (Frontend/ · Vite · Nginx in Docker)
  ├── Design System: Times New Roman + Indic fallbacks, #101B2B / #F3BB35 / #F6F5F0
  ├── Layouts:
  │     ├── AppShell: 256px flat collapsible desktop sidebar (shop avatar + 10 links) + 5-tab mobile nav
  │     ├── AuthLayout (single-column): /login, /register (isolated from ops chrome)
  │     └── PublicStorefront: /shop/:storeId (public browsing, cart, checkout)
  ├── Contexts & Hooks: LanguageContext (en/kn/hi), OfflineContext (forceOffline), AuthContext, useSync
  ├── Media Capture: getUserMedia / file picker / retake + lazy Tesseract.js worker + Web Speech API
  ├── Scannable UPI QR Generator (qrcode -> upi://pay?pa=...&am=...&tr=...)
  ├── PWA: manifest.webmanifest + Service Worker (sw.js)
  └── Offline Engine: IndexedDB v2 + sync_queue (UUID client_op_id) + backoff + conflict UI
          │  (Access JWT + HttpOnly Refresh Cookie + X-Request-Id)
          ▼
Express API v2 (Backend/)
  ├── Security & Ops: helmet, strict CORS allow-list, JSON logger w/ PII redaction, Redis rate limiter
  ├── Auth & RBAC: bcryptjs (>=12), access/refresh rotation + reuse detection, reset tokens, owner/staff, tenantGuard
  ├── Public Endpoints (strictly sanitized / rate-limited):
  │     ├── GET  /api/store/public/:storeId
  │     ├── POST /api/store/public/:storeId/orders (server-side pricing + stock guard)
  │     └── GET  /api/products/photo/:storeId/:filename (path-safe + nosniff)
  ├── 10 Protected Routers -> Controllers -> Services -> Mongoose Models
  ├── Transactional Engine: MongoDB Replica Set sessions (orders, public checkout, sync push)
  └── Media & Payments: multer + magic-byte validation, optional Vision OCR API, HMAC webhook gate
          │
          ├── MongoDB 7 (Replica Set rs0)
          └── Redis 7 (Distributed Rate Limiting; optional in dev)
```

## Core Guarantees
- Multi-document order creation, public checkout, and sync push writes commit atomically or roll back on insufficient stock or conflict when MongoDB replica-set transactions are enabled (`REQUIRE_TRANSACTIONS=true` in production).
- `client_op_id` uniqueness plus duplicate-key (`11000`) handling returns `ACK_DUPLICATE` without double-applying stock decrements, orders, or udhaar payments.
- Udhaar repayments are append-only (`payments[]`): `paidAmount`, `balanceAmount`, and `status` are computed deterministically from immutable payment entries.
- Repeat-purchase attribution counts each order at most once (`0 <= orderedAt - sentAt <= windowDays` for the same customer).
- Public storefront checkout never trusts client-submitted prices and never marks UPI orders `CONFIRMED` automatically.
