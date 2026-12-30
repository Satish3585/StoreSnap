# StoreSnap — Final Audit & Verification Report

**Date:** 2026-12-30  
**Project:** StoreSnap — Snap. Speak. Sell. (`e:\StoreSnap`)  
**Companion Audit:** [STORE_SNAP_AUDIT_REPORT.md](STORE_SNAP_AUDIT_REPORT.md)

---

## 1. Identified Bugs & Root Causes Fixed

| # | Bug / Gap | Actual Root Cause | Fix Applied | Status |
|---|---|---|---|---|
| 1 | Repeat Buyers inflated & 0-order customers flagged as lapse risk | `scoreLapseRisk()` assigned `daysSinceLastOrder = 999` for 0-order customers and had no `isRepeatBuyer` (`>= 2` orders) / `repeatBuyerCount`; Dashboard displayed `totalCustomers` instead | Updated `repeatPurchaseService.js` (`isRepeatBuyer: custOrders.length >= 2`, `isLapseRisk: custOrders.length > 0 && ...`, `repeatBuyerCount`) and `Dashboard.jsx` | **Fixed and verified** (unit tests + build) |
| 2 | Duplicate customers & missing safe archiving | `customerController.js` stored unnormalized phone strings; no duplicate check per store; no `isArchived` field in `Customer.js` | Normalized phones via `normalizeIndianMobile()`, blocked duplicate active phones (`409 DUPLICATE_CUSTOMER`), added `isArchived` soft-archive filtering | **Fixed but not fully verified** (live MongoDB test pending) |
| 3 | Product metadata (`brand`, `netQuantity`, `mfgDate`, `barcode`) not structured | `Product.js`, `productService.js`, and `syncService.js` lacked schema fields; OCR data was concatenated into `rawScanText` | Added optional structured fields across model, service, sync, and `ScanProduct.jsx` | **Fixed and verified** (schema + build + unit tests) |
| 4 | Filtered/paged Udhaar API bypassed ledger balance computation | `udhaarController.js` returned raw `.lean()` docs when `status` or paging query params were passed | Mapped all filtered and paginated Udhaar responses through `computeUdhaarLedger()` | **Fixed and verified** (code + `computeUdhaarLedger` tests) |
| 5 | Udhaar dropdown lacked search and empty-customer CTA | `UdhaarBook.jsx` rendered an empty `<select>` when a store had 0 customers and had no customer search box | Added **Search Customer** input and **Add Customer** link when `customers.length === 0` | **Fixed but not fully verified** (browser UI pending) |
| 6 | OCR missing-expiry feedback lacked explicit message | `ScanProduct.jsx` didn't display the explicit warning when OCR returned text with no valid expiry date | Explicitly shows `"Expiry date not detected. Please enter it manually."` when `!meta.expiryDate` | **Fixed and verified** (code + build) |
| 7 | Dashboard "Next steps" storefront item hardcoded `false` | `Dashboard.jsx` never evaluated whether storefront data was configured | Now derives `done` from real persisted state (`storeProfile?.name && data.products.some(p => p.isPublished !== false)`) | **Fixed and verified** (code + build) |

---

## 2. Modified Files
- **Backend:**
  - `Backend/src/services/repeatPurchaseService.js`
  - `Backend/src/models/Customer.js`
  - `Backend/src/controllers/customerController.js`
  - `Backend/src/models/Product.js`
  - `Backend/src/services/productService.js`
  - `Backend/src/services/syncService.js`
  - `Backend/src/controllers/udhaarController.js`
  - `Backend/tests/order.test.js`
- **Frontend:**
  - `Frontend/src/pages/Dashboard.jsx`
  - `Frontend/src/pages/ScanProduct.jsx`
  - `Frontend/src/pages/UdhaarBook.jsx`
- **Documentation:**
  - `docs/STORE_SNAP_AUDIT_REPORT.md`
  - `docs/STORE_SNAP_FINAL_AUDIT_REPORT.md`

---

## 3. Database / Schema Changes (Backward Compatible)
- **`Customer` collection:** Added optional `isArchived: Boolean` (default `false`). Existing documents are unaffected (`{ isArchived: { $ne: true } }`).
- **`Product` collection:** Added optional `brand`, `netQuantity`, `mfgDate`, `barcode` (`String`, default `""`). Existing documents are unaffected.

---

## 4. API Changes
- No breaking route changes or duplicate endpoints created.
- `POST /api/customers` now returns `409 DUPLICATE_CUSTOMER` if an active customer in the same `storeId` already uses the same normalized Indian mobile number.
- `PUT /api/customers/:customerId` now accepts `isArchived` (boolean) and normalizes updated phone numbers.
- `GET /api/udhaar` now consistently returns computed `paidAmount` and `balanceAmount` for filtered and paginated queries.
- `GET /api/repeat-purchase/summary` now includes `repeatBuyerCount` and per-customer `isRepeatBuyer`, with `isLapseRisk: false` for 0-order customers.

---

## 5. Build & Test Results
- **Backend Test Suite (`npm test`):** **22/22 passed** (`4455ms`), including new assertions for `isRepeatBuyer`, `repeatBuyerCount`, and 0-order `isLapseRisk: false`.
- **Frontend Production Build (`npm run build`):** **Passed** (`2.69s`, 197 modules transformed).
- **Previous Live API Checks (MongoDB Atlas):** Verified `/api/health` (`database: "connected"`), `INVALID_LOGIN` (`401`), `PRODUCTS` (`200`), `EXPIRY_30` (`200`), `ORDERS` (`200`), `UDHAAR` (`200`), `STORE` (`200`), `TRACK_BAD_PHONE` (`400`), `TRACK_NOT_FOUND` (`404`), and `WEBHOOK_503` (`503`).

---

## 6. Blocked / Manual Device Tests (Honest Status)
- **Live Chrome E2E Workflows (Tests A–G):** **Requires manual device testing** — Chrome remote debugging (`DevToolsActivePort`) is not enabled in this environment, so interactive browser tests (camera capture, OCR on real printed packaging, voice mic input, Android touch layout, date pickers, physical offline/reconnect sync) could not be driven automatically.
- **Automated Payment Gateway Webhook:** **Not fixed (external dependency)** — returns `503 GATEWAY_NOT_CONFIGURED` because no gateway provider credentials (`PAYMENT_GATEWAY_PROVIDER` / `PAYMENT_WEBHOOK_SECRET`) are configured. StoreSnap honestly uses **Assisted UPI reconciliation**.
- **Separate Barcode Scanner Library:** **Requires manual device testing / future enhancement** — `barcode` is now a first-class editable/persistent field on Products and Scan & Expiry, separate from OCR text extraction. Live camera barcode decoding is not bundled as a separate dependency.

---

## 7. Deployment Recommendations
1. Generate distinct ≥32-char random `JWT_SECRET` and `JWT_REFRESH_SECRET` values in production.
2. Enforce `ENFORCE_AUTH=true`, `REQUIRE_TRANSACTIONS=true`, and `COOKIE_SECURE=true` (HTTPS).
3. Restrict `CORS_ORIGIN` to your exact HTTPS frontend origin(s) and MongoDB Atlas IP allowlist.
4. Keep `.env` files out of Git (verified excluded by `.gitignore`, 0 secrets found in tracked source files).
