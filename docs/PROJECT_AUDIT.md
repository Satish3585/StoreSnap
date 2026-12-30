# StoreSnap — Project Audit Report

> **Source of truth:** `e:\StoreSnap`  
> **Brand identity:** StoreSnap — Snap. Speak. Sell.  
> **Audit date:** 2026-12-29

---

## 1. Reference Material & Skills Checked

| Resource | Status | Notes |
| --- | --- | --- |
| `e:\StoreSnap` (`Frontend/`, `Backend/`, `docs/`) | Inspected | Complete MERN codebase reviewed across models, services, controllers, routes, middleware, pages, contexts, sync engine, CSS, and tests. |
| `retainly-complete-secure-starter.zip` | **Not found on disk** | Searched `e:\` and user `Downloads`, `Desktop`, and `Documents`. Only `e:\StoreSnap` and `e:\StoreSnap.zip` exist. No Retainly files, code, or `.env` were copied; UI/UX palette and typography updates follow the explicit design specification in the task brief. |
| Unslop skill (`C:\Users\LENOVO\.agents\skills\unslop\SKILL.md`) | Read & applied | Enforcing 4px spacing grid, quiet chrome, single line-icon set, no emojis/glows/hue gradients/blobs, sentence case, `tabular-nums`, honest copy, and clear hierarchy alongside the requested Times New Roman + Navy/Warm-Yellow identity. |

---

## 2. Existing Architecture

- **Frontend (`Frontend/`):** React 18, Vite 5, React Router v6, IndexedDB v2 (`storesnap_local_db`), PWA manifest + service worker, lazy-loaded `tesseract.js` OCR worker, Web Speech API voice entry (`voiceParser.js`), QR code generation (`qrcode`), multilingual context (`en`, `kn`, `hi` in `src/i18n/translations.js` — 350 keys with exact parity).
- **Backend (`Backend/`):** Node.js ESM (`v24.15.0`), Express 4, Mongoose 8 / MongoDB (`rs0` transactions), optional Redis (`redis`) for distributed rate limiting, `bcryptjs` (cost >= 12), typed JWT access/refresh tokens (`RefreshToken` rotation + reuse detection), `PasswordResetToken`, `helmet`, `cors` allow-list, `multer` memory uploads + magic-byte sniffing, formula-safe CSV exports, structured JSON logger with `requestId` and PII redaction.
- **Mounted Backend Routes (`Backend/src/app.js`):** `/api/health`, `/api/auth`, `/api/products`, `/api/customers`, `/api/orders`, `/api/udhaar`, `/api/expiry`, `/api/store`, `/api/sync`, `/api/repeat-purchase`, `/api/payments`.

---

## 3. Working Features (Preserved Intact)

- Auth flow: register, login, logout, HttpOnly refresh cookie rotation, token reuse family revocation, forgot/reset password (non-enumerating), `requireAuth`, `requireRole`, `tenantGuard`.
- Offline sync engine: IndexedDB v2 (`sync_queue`, entity caches, `store_meta`), UUID `client_op_id` deduplication, `11000` race handling (`ACK_DUPLICATE`), MongoDB transaction wrapper (`withTransaction`), exponential backoff, conflict resolution UI in `Settings.jsx`.
- Expiry confirmation: deterministic parser (`EXP`/`BB`/`BEST BEFORE`/`USE BY`, leap-year/invalid-date rejection, `MM/YY` end-of-month), mandatory user confirmation checkbox before saving.
- Repeat-purchase attribution: `avgIntervalDays`, `daysSinceLastOrder`, `1.25×` lapse-risk rule, WhatsApp reminder logging (`wa.me`), strict `0 <= orderedAt - sentAt <= windowDays` attribution separating **Attributed Retained Revenue (INR)** from **Baseline Revenue** with single-counting per order.
- Payments: `upi://pay` deep-link + QR generation, HMAC-SHA256 webhook verifier returning `503` when gateway secrets are unconfigured (**Assisted UPI reconciliation** kept explicit).
- Security baseline: `ENFORCE_AUTH=true` and `REQUIRE_TRANSACTIONS=true` defaults in production, fail-fast secret checks, `CORS_ORIGIN` allow-list, `helmet`, PII redaction, CSV formula neutralization, magic-byte image checks.
- Hygiene: zero leftover `BIMTECH`, `Build to Lead`, `hackathon`, `prototype`, `retainly`, `llama.cpp`, or `Ankali` strings in `Frontend/src` and `Backend/src` (opt-in `Backend/scripts/seed.js` fixture remains separate).

---

## 4. Bugs Identified & Incomplete Features

### High Priority — Bugs & Functional Gaps
1. **React `useEffect` refetch loops in `Orders.jsx` and `UdhaarBook.jsx`:**
   - `Orders.jsx` included `customerId` and `selectedProductId` inside `loadData`'s `useCallback` dependency array; changing a dropdown selection re-triggered full API reloads.
   - `UdhaarBook.jsx` included `newCustomerId` inside `loadData`'s dependency array, causing full reloads when switching customers in the new-credit form.
2. **Camera cleanup coupled to `photoPreview` in `ScanProduct.jsx`:**
   - Cleanup effect depends on `[photoPreview]`, calling `stopCamera()` whenever preview changes. Camera stream teardown and speech recognition abort should run on unmount, while previous object URLs are revoked via a dedicated ref.
   - Voice entry hardcodes `recognition.lang = 'en-IN'` instead of matching active language (`en-IN`, `kn-IN`, `hi-IN`).
   - Duplicate-save prevention uses state only; adding a synchronous `savingRef` guard prevents rapid double-submits.
3. **Udhaar partial repayment & immutable ledger history missing:**
   - `Backend/src/models/Udhaar.js` and `udhaarService.js` only support full settlement (`PENDING`, `SETTLED_ASSISTED_UPI`, `SETTLED_CASH`). No `paidAmount`, `balanceAmount`, `payments[]` append-only history, `PARTIAL` status, or `POST /api/udhaar/:udhaarId/payments` endpoint.
4. **Order fulfillment lifecycle, details & direct-order idempotency missing:**
   - `Order.js` tracks `reconciliationStatus` only; lacks `orderStatus` (`NEW`, `CONFIRMED`, `PACKED`, `COMPLETED`, `CANCELLED`), `idempotencyKey` (unique sparse index per store), and `PATCH /api/orders/:orderId/status`.
   - `Orders.jsx` lacks an order details view and fulfillment status update controls.
5. **Product images & published visibility missing:**
   - `Product.js` lacks `imageUrl`, `photoStorageKey`, and `isPublished` (`default: true`).
   - `Backend/src/controllers/productController.js` stores uploaded images in `Backend/uploads/<storeId>/<key>` but has no safe read route (`GET /api/products/photo/:storeId/:filename`) to render them.
   - `Products.jsx` lacks product edit modal (price, stock, category, unit, expiry, threshold, `isPublished`), image thumbnails, and out-of-stock pill.
6. **Public storefront, shopping cart & checkout missing:**
   - `MyStore.jsx` supports metadata editing, UPI QR, WhatsApp share, and CSV export, but has no public read-only storefront endpoint (`GET /api/store/public/:storeId`), no public checkout (`POST /api/store/public/:storeId/orders` deriving prices strictly from the DB), and no `/shop/:storeId` cart/checkout page.
   - `MyStore.jsx` share text formats `(${form.location})` even when location is blank (`"Store ()"`).
7. **Customer edit & history view missing:**
   - `customerRoutes.js` has `GET /` and `POST /` only; lacks `PUT /api/customers/:customerId` and `GET /api/customers/:customerId/history`.
8. **Auth logout state leak on shared devices:**
   - `AuthContext.jsx` `logout()` clears `storesnap_token` and `storesnap_user`, but leaves `storesnap_store_profile` and `storesnap_store_id` populated in memory/`localStorage`.
9. **Offline fallback gap on `RepeatCustomers.jsx`:**
   - When offline, `RepeatCustomers.jsx` skips rendering customer retention data instead of deriving read-only stats from `customers_cache` and `orders_cache`.
10. **Exact offline sync status messages missing:**
    - Sync feedback should clearly distinguish: `Saved on this device`, `Waiting to sync`, `Syncing`, `Successfully synced`, and `Sync failed`.

### Medium Priority — UI/UX & Typography Alignment
1. **Font & Palette mismatch:** `Frontend/src/index.css` uses `Inter` and `#0F172A`/`#F59E0B`/`#F8FAFC`/`#E2E8F0` with `0.75rem` (`12px`) helper text. Upgrading to **Times New Roman** (with Kannada/Devanagari serif/system fallbacks), Navy `#101B2B`, Raised navy `#1B2B40`, Warm yellow `#F3BB35`, Canvas `#F6F5F0`, Main text `#172335`, Secondary `#536174`, Border `#DEDFDC`, and target sizes (`30–34px` page title, `22–26px` section, `18–20px` card, `16–18px` body, `16–17px` sidebar, `16px` labels/buttons, `>=14px` helper text).
2. **Dashboard completeness:** Add **Voice Entry** CTA (`/scan?mode=voice`), **Add Product** CTA, **shop-record counter** (real DB/cache count), **Recent Orders** panel, and **Next Steps** checklist derived from live store state (zero fake metrics).
3. **Hero eyebrow & Unslop copy hygiene:** Ensure no exclamation marks, no hype language, no uppercase tracked micro-labels, no italic emphasis, no looping pulse animations, consistent `1.65` stroke line icons, and strict 4px spacing grid.

### Low Priority — Security & Code Hygiene Notes
1. **Unused dependency:** `zod` is listed in `Backend/package.json` but existing custom validators handle validation cleanly (document in security/audit notes; do not introduce redundant rewrites).
2. **Password-reset dev token:** `authService.js` returns `devResetToken` when `NODE_ENV !== 'production'`; strictly gated by `!env.isProd`. Production requires an email/SMS provider to deliver reset tokens.
3. **Product photo serving:** Any `GET /api/products/photo/:storeId/:filename` route must reject `..`, slashes, and non-image extensions, verify path stays within `RESOLVED_UPLOADS_DIR`, and set `X-Content-Type-Options: nosniff`.
4. **In-memory `rateLimitMiddleware` fallback:** Production should run with `REDIS_URL` configured.
5. **Public checkout safety:** `POST /api/store/public/:storeId/orders` must rate-limit strictly, verify `isPublished !== false` and `isDeleted !== true`, compute line prices and `totalAmount` strictly server-side from `Product` documents, decrement stock atomically (`stockQty >= qty`), require idempotency key support, and mark UPI orders `PENDING_MANUAL` (**Assisted UPI reconciliation**).
6. **README location/seed note:** `README.md` mentions `store_ankali_01` explicitly for the seed script; keep seed instructions accurate and clearly labeled as optional sample fixture data.
7. **Live environment verification limits:** Local `mongod`, `redis`, Docker, and Chrome remote debugging (`DevToolsActivePort`) are unavailable in this environment. Automated unit/HTTP integration tests run in-process; live MongoDB replica-set and browser screenshot checks must be documented honestly as not run here.

### Finalization Pass Findings (Fixed)
1. **Sidebar section headings (`Operations`, `Retention`, `Store & account`):** Removed completely; rendered as a single continuous 10-item list ending with `Settings & sync`.
2. **Optional shop profile & logo:** Added `logoUrl` / `logoStorageKey` to `Store`, `POST /api/store/upload-logo` (2 MB max, magic-byte validation), safe `GET /api/store/logo/:storeId/:filename`, default initials avatar, sidebar display, and `Settings.jsx` editor separated from personal login account info.
3. **KPI validation bug (`Expiring ≤ 14d` & `CANCELLED` orders):** Fixed `Expiring ≤ 14d` subtitle to report expiry breakdown (`expired` vs `upcoming`) instead of low-stock SKUs; added separate cards for `Low-stock SKUs`, `Repeat buyers`, and `Shop records`; excluded `CANCELLED` orders from `Recorded sales`, `confirmedCollected`, `calculateAttribution`, and `scoreLapseRisk`.
4. **API timeout gap:** Added `AbortController` timeouts (`12s` requests, `25s` uploads/downloads) in `Frontend/src/services/api.js`.
5. **First-time language selection & hardcoded strings:** Added non-blocking first-time language banner (`storesnap_lang_chosen`) and localized remaining error/feedback strings in `ScanProduct.jsx`, `Orders.jsx`, `RepeatCustomers.jsx`, and `MyStore.jsx`.
6. **Stale Playwright selector:** Updated `Frontend/e2e/storesnap.spec.js` to use `.desktop-topbar select` and assert zero group headings + `Settings & sync` last.

---

## 5. Features That Must Remain Untouched (Logic Preserved)

- Unique `client_op_id` deduplication + `11000` race handling (`ACK_DUPLICATE`).
- Strict `0 <= orderedAt - sentAt <= windowDays` 7-day attribution & `1.25×` lapse-risk formula.
- Deterministic expiry parser with leap-year validation and human confirmation checkbox.
- **Assisted UPI reconciliation** scope (no fake bank webhook verification).
- `bcryptjs` (cost >= 12), refresh rotation/reuse detection, `tenantGuard`, `requireRole`, PII redaction, magic-byte sniffing, and CSV formula neutralization.

---

## 6. Implementation Priorities

1. **Phase 2 (UI/UX):** Update `index.html`, `index.css` (Times New Roman + Navy/Yellow/Ivory tokens + Unslop rhythm + target font sizes), `AppShell.jsx`, `Dashboard.jsx` (real stats, Add/Scan/Voice CTAs, Recent Orders, Next Steps).
2. **Phase 3 (Backend + Frontend Functionality):**
   - Udhaar append-only partial repayments (`payments[]`, `paidAmount`, `balanceAmount`, `POST /api/udhaar/:udhaarId/payments`) + sync action `PAYMENT`.
   - Order lifecycle (`orderStatus`, `idempotencyKey`, `PATCH /api/orders/:orderId/status`) + order details UI + fix `Orders.jsx` & `UdhaarBook.jsx` refetch loops.
   - Product `imageUrl`/`photoStorageKey`/`isPublished`, safe photo serving route, `Products.jsx` edit modal & thumbnails, `ScanProduct.jsx` camera/speech ref cleanup + language-aware voice + duplicate-save lock + `?mode=voice` cue.
   - Customer `PUT /api/customers/:customerId` & `GET /api/customers/:customerId/history` + edit/history modal + offline retention cache computation in `RepeatCustomers.jsx`.
   - Public storefront routes (`GET /api/store/public/:storeId`, `POST /api/store/public/:storeId/orders`), `PublicStorefront.jsx` (`/shop/:storeId`), cart & checkout, `MyStore.jsx` preview/copy/share fix.
   - `AuthContext.jsx` logout cleanup + exact offline sync status keys across `en`/`kn`/`hi`.
3. **Phase 8 (Verification):** Expand `node:test` suites covering all new endpoints/edge cases, run `node --check`, `npm test`, `npm run build`, i18n parity check, and static hygiene checks.
4. **Phase 9 (Docs):** Create `SETUP_GUIDE.md`, `CHANGELOG.md`, update `README.md`, `PROJECT_OVERVIEW.md`, `SYSTEM_ARCHITECTURE.md`, `API_DOCUMENTATION.md`, `DATABASE_SCHEMA.md`, `SECURITY.md`.
