# StoreSnap – Dashboard Improvement, OCR Integration & Pending Feature Fixes Report

**Date:** 2026-12-30  
**Project:** StoreSnap – Snap. Speak. Sell.  
**Scope:** Phases 1–7 (Dashboard Redesign, Scanner → Add Product Integration, API Unreachable Investigation, Data Consistency, Responsiveness, Testing & Verification)

---

## 1. Actual Problems Identified

1. **False "API unreachable" / "Server unavailable" state when signed out**
   - Live probe against `https://storesnap.onrender.com/api/health` returned HTTP 200 with `ok: true`, `database: "connected"`, and `enforceAuth: true`.
   - Protected frontend API calls returning HTTP `401` / `403` caused the app to display **"API unreachable"** and **"Server unavailable — please check your connection and retry."** even when the backend was healthy.
2. **Hardcoded port-5000 error message & background sync while unauthenticated**
   - `useSync.js` automatically triggered sync requests on mount/reconnect even when `isAuthenticated === false`, caught 401 responses, marked `apiUnreachable = true`, and surfaced a hardcoded `"Sync paused — backend API unreachable on port 5000."` notice.
3. **Production API base URL fallback**
   - `Frontend/src/services/api.js` fell back to `http://localhost:5000/api` even in production builds when `VITE_API_BASE_URL` was unset.
4. **Scanner → Add Product form integration gap**
   - `ScanProduct.jsx` had no draft handoff to `/add-product` (`AddProduct.jsx`).
   - `AddProduct.jsx` did not include fields for `brand`, `netQuantity`, `mfgDate`, `barcode`, `ocrConfidence`, `expiryConfirmed`, or `rawScanText`, and did not hydrate scan results after navigation or page refresh.
   - `ScanProduct.jsx` did not separate native barcode scanning (`BarcodeDetector`) from OCR text extraction, nor display OCR text confidence alongside expiry parser confidence.
5. **Next Steps card & missing real database-backed dashboard charts**
   - `Dashboard.jsx` displayed a `Next Steps` card that needed complete removal without leaving an empty column.
   - The dashboard lacked real data-driven charts for daily sales trends, order activity, product stock distribution, expiry overview buckets, and repeat buyer metrics.

---

## 2. Root Causes

| Issue | Root Cause |
| --- | --- |
| False "API unreachable" banner | `Dashboard.jsx` and `useSync.js` caught *all* errors (including HTTP `401` / `403`) and unconditionally called `setApiUnreachable(true)`. |
| Sync running while signed out | `AppRoutes.jsx` called `useSync(storeId)` without passing `isAuthenticated`. |
| Production API fallback mismatch | `getApiBaseUrl()` used `http://localhost:5000/api` regardless of `import.meta.env.PROD`. |
| Scan values lost between routes | No `sessionStorage` draft persistence or `location.state.scanDraft` handoff existed between `/scan` and `/add-product`, and `AddProduct.jsx` lacked the extracted fields. |
| Misleading OCR / barcode workflow | `ScanProduct.jsx` only parsed expiry dates in `rawText` `useEffect` (not full metadata) and had no separate `BarcodeDetector` trigger. |
| Incomplete dashboard visual hierarchy | Single asymmetric column with `Next Steps` card and no sales/stock/expiry trend charts. |

---

## 3. Files Created & Modified

### Created
- `Frontend/src/utils/scanDraft.js` – `sessionStorage`-backed draft persistence (`saveScanDraft`, `loadScanDraft`, `clearScanDraft`) so scanned OCR & barcode values survive route navigation and page refresh.
- `Frontend/src/components/dashboard/DashboardCharts.jsx` – Zero-dependency, responsive, accessible charts strictly backed by real database/cache records (`SalesOrdersChart`, `StockDistributionChart`, `ExpiryOverviewChart`, `RepeatBuyerChart`).
- `docs/STORE_SNAP_DASHBOARD_AND_OCR_FIX_REPORT.md` – This report.

### Modified
- `Frontend/src/services/api.js` – Added `PRODUCTION_API_BASE_URL` (`https://storesnap.onrender.com/api`) for production fallback when `VITE_API_BASE_URL` is absent, plus `isAuthError(err)` and `isServerUnavailableError(err)` helpers.
- `Frontend/src/hooks/useSync.js` – Accepted `isAuthenticated`, skipped automatic background sync while signed out, stopped treating 401/403 as backend outages, and added `auth_required` sync state.
- `Frontend/src/routes/AppRoutes.jsx` – Passed `isAuthenticated` into `useSync(storeId, isAuthenticated)`.
- `Frontend/src/components/layout/AppShell.jsx` – Updated top-bar and mobile status badges to accurately show `Online`, `Online · Signed out`, `Online · N pending`, `Sync failed`, `Offline`, `Offline mode`, and `API unreachable`.
- `Frontend/src/i18n/translations.js` – Replaced hardcoded `"port 5000"` sync error text with an environment-accurate message.
- `Frontend/src/pages/Settings.jsx` – Updated connection mode readout to distinguish signed-out, sync-pending, sync-failed, and online-authenticated states.
- `Frontend/src/pages/ScanProduct.jsx` – Added separate `BarcodeDetector` scan button, OCR text confidence pill alongside expiry confidence pill, `Extract fields from text` helper button, automatic draft saving on OCR, and **Open in Add Product Form** navigation button.
- `Frontend/src/pages/AddProduct.jsx` – Hydrated scanned fields automatically from `location.state.scanDraft` / `sessionStorage`, added `brand`, `netQuantity`, `mfgDate`, `barcode`, preview image, mandatory expiry confirmation for OCR-sourced dates, **Clear draft** button, and post-save links to **Products Stock** and **Expiry Tracker**.
- `Frontend/src/pages/Dashboard.jsx` – Removed the **Next Steps** card completely; redesigned into the balanced 8-section layout using real data and all four chart components; differentiated `signed_out` from `unreachable` and `offline`.
- `Frontend/src/index.css` – Added responsive styles for the new dashboard layout, charts, status chips (`signed_out` / `pending`), and sync/reconciliation grid while preserving the Navy, Yellow, and Cream theme and `Times New Roman` typography.

---

## 4. Dashboard Improvements (Phase 1 & Phase 4)

- **Removed Next Steps card completely** — no relocated card, no empty container, no blank column.
- **Balanced 8-section structure:**
  1. Shop identity & welcome hero (real `storeProfile.name` / `location`, uploaded photo or `/images/default-kirana-hero.jpg`, Add Product / Scan Product / Voice Entry / Sync actions, accurate connection status pill).
  2. KPI overview strip (Today's sales, Total active orders, Pending Udhaar, Products in stock with low-stock & expiring counts).
  3. **Sales & Order Performance Chart** (toggleable `7d` / `14d` / `30d` range from real non-cancelled orders, with informative empty state).
  4. **Inventory Overview & Expiry Overview Charts** (category SKU/unit distribution, stock health bar, and 6-bucket expiry breakdown across all products).
  5. **Urgent Expiry Watch & Low-Stock Alerts** (side-by-side cards with direct links to `/expiry` and `/products`).
  6. **Recent Orders & Repeat Buyer Retention Analytics** (real order rows + repeat buyer rate, at-risk count, nudge conversion, and attributed vs baseline revenue bar).
  7. **Offline Synchronization & Payment Reconciliation Summary** (connection state, pending offline ops, sync conflicts, confirmed payments total, pending reconciliation order count, last sync timestamp, and Sync/Settings actions).
- **No hardcoded shop details** — verified via repository search that zero references to `ABB` or `Chikodi` exist in `Frontend/src` or `Backend/src`.

---

## 5. Scanner / OCR & Barcode Corrections (Phase 2)

- End-to-end flow now works across both inline save on `/scan` and navigation to `/add-product`:
  - Camera / file upload → client-side preprocessing (`ocrWorker.js`) → Tesseract.js / Vision API OCR → `parseLabelMetadata()` → `saveScanDraft()` (`sessionStorage`) + `location.state.scanDraft` → `AddProduct.jsx` auto-population → manual review & mandatory expiry confirmation → save to API + IndexedDB cache → clear draft → link to **Products Stock** and **Expiry Tracker**.
- Barcode detection uses `window.BarcodeDetector` separately from OCR and clearly informs the user when unsupported or when no barcode is found.
- Missing fields are never invented; OCR text confidence and expiry parser confidence are both shown transparently.

---

## 6. API Corrections (Phase 3)

- Verified live Render backend health: `https://storesnap.onrender.com/api/health` returned:
  ```json
  {
    "ok": true,
    "service": "storesnap-backend",
    "version": "2.0.0",
    "database": "connected",
    "paymentMode": "Assisted UPI reconciliation",
    "enforceAuth": true,
    "transactionsRequired": true
  }
  ```
- Unauthenticated `401` / `403` responses no longer trigger `apiUnreachable` or display a backend outage banner.
- Production frontend builds now default to `https://storesnap.onrender.com/api` if `VITE_API_BASE_URL` is not explicitly set.

---

## 7. Verification & Tests Performed (Phase 6)

| Check | Command / Action | Result |
| --- | --- | --- |
| Live backend health check | `GET https://storesnap.onrender.com/api/health` | **PASS** (HTTP 200, `ok: true`, MongoDB `connected`) |
| Hardcoded shop name grep | `Select-String "ABB\|Chikodi"` on `Frontend/src` & `Backend/src` | **PASS** (0 matches) |
| Backend unit tests | `npm --prefix E:\StoreSnap\Backend test` | **PASS** (22 / 22 tests passed, 0 failed) |
| Frontend production build | `npm --prefix E:\StoreSnap\Frontend run build` | **PASS** (`vite build` succeeded in 3.78s, 0 errors) |

---

## 8. Remaining Issues / Notes for Manual Browser QA

- **Authenticated live UI walkthrough (Workflows A–F):** Because no production user credentials or live MongoDB session were provided in this environment, please run a quick authenticated smoke test on the deployed Vercel site to confirm:
  - Signed-in dashboard metrics match Products Stock, Expiry Tracker, Orders, Udhaar Book, and Repeat Buyers.
  - Camera/file OCR → **Open in Add Product Form** → manual correction → Save → appears in Products Stock & Expiry Tracker.
  - Mobile Android viewport check for horizontal scrolling and chart readability.
- **Vercel environment variable check:** Ensure `VITE_API_BASE_URL` is set to `https://storesnap.onrender.com/api` in the Vercel project settings and trigger a redeploy (production builds also now safely default to that URL).
- **Render CORS check:** Ensure the deployed Vercel frontend origin is included in Render's `CORS_ORIGIN` environment variable.
