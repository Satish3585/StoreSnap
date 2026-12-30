# StoreSnap — Complete Codebase Audit Report (Phase 1)

**Date:** 2026-12-30  
**Project:** StoreSnap — Snap. Speak. Sell. (`e:\StoreSnap`)  
**Scope:** End-to-end inspection of Frontend (React + Vite), Backend (Node.js + Express), MongoDB/Mongoose schemas, JWT auth & tenant isolation, IndexedDB offline sync, OCR/scanner, Products, Customers, Udhaar, Orders, Repeat Buyers, Dashboard, and Payments.

---

## Executive Summary

The existing StoreSnap architecture is clean, modular, and already passes 22/22 backend unit/API tests and builds cleanly on Vite. However, tracing the full frontend → backend → MongoDB flow uncovered **7 concrete, high-impact root-cause bugs** across Repeat Buyers, Customer deduplication/archiving, structured Product fields, Udhaar ledger filtering & customer validation, OCR missing-expiry messaging, Dashboard repeat-buyer metric accuracy, and Next Steps persistence.

---

## Identified Issues & Root Cause Analysis

### 1. Repeat Buyers counts registered customers with 0 orders and flags them as "Lapse Risk"
- **Priority:** High
- **Affected Files:**
  - `Backend/src/services/repeatPurchaseService.js`
  - `Frontend/src/pages/Dashboard.jsx`
- **Root Cause:**
  - In `scoreLapseRisk()`, customers with `custOrders.length === 0` receive `daysSinceLastOrder = 999`, which always exceeds `avgIntervalDays * riskMultiplier` (`14 * 1.25 = 17.5`), flagging brand-new registered customers as `isLapseRisk: true`.
  - No explicit `isRepeatBuyer` (`custOrders.length >= 2`) or `repeatBuyerCount` field is returned.
  - `Dashboard.jsx` displays `data.retention?.totalCustomers` under the **Repeat buyers** KPI instead of actual repeat buyers (`>= 2` qualifying orders).
- **Impact:** Inflated repeat-buyer and at-risk buyer metrics; newly registered customers are misclassified as lapsed buyers.
- **Proposed Correction:**
  - Set `isLapseRisk = custOrders.length > 0 && roundedDaysSince > roundedAvgInterval * riskMultiplier`.
  - Add `isRepeatBuyer: custOrders.length >= 2` per customer and `repeatBuyerCount` in `buildRetentionSummary()`.
  - Display `data.retention?.repeatBuyerCount || 0` on the Dashboard KPI.
- **Verification Method:** Backend unit tests in `order.test.js` + `npm run build`.

### 2. Customer module lacks Indian phone normalization, duplicate prevention, and safe archiving
- **Priority:** High
- **Affected Files:**
  - `Backend/src/models/Customer.js`
  - `Backend/src/controllers/customerController.js`
- **Root Cause:**
  - `customerController.js` stores raw phone strings instead of normalizing with `normalizeIndianMobile()` (`+91XXXXXXXXXX`), allowing `9845012345`, `09845012345`, and `+919845012345` to create duplicate customer documents in the same store.
  - No `isArchived` field exists for safe soft-archiving without deleting historical order/Udhaar references.
- **Impact:** Duplicate customers, fragmented purchase/Udhaar histories, and broken search consistency.
- **Proposed Correction:**
  - Add `isArchived: { type: Boolean, default: false }` to `Customer.js`.
  - Normalize phone numbers on `create` and `update` using `normalizeIndianMobile()`.
  - Check for duplicate active normalized phone numbers inside the same `storeId` (`409 DUPLICATE_CUSTOMER`).
  - Exclude archived customers from active list queries while preserving historical order/Udhaar references.
- **Verification Method:** Backend unit/API tests + `npm test`.

### 3. Structured product fields (`brand`, `netQuantity`, `mfgDate`, `barcode`) missing from MongoDB schema
- **Priority:** High
- **Affected Files:**
  - `Backend/src/models/Product.js`
  - `Backend/src/services/productService.js`
  - `Backend/src/services/syncService.js`
  - `Frontend/src/pages/ScanProduct.jsx`
- **Root Cause:**
  - `Product.js` did not define `brand`, `netQuantity`, `mfgDate`, or `barcode`, causing `ScanProduct.jsx` to flatten `BRAND:` and `MFG:` into `rawScanText`.
- **Impact:** Extracted OCR metadata could not be queried, edited, or persisted cleanly as structured product fields.
- **Proposed Correction:**
  - Add optional `brand`, `netQuantity`, `mfgDate`, and `barcode` fields to `Product.js`, `productService.js`, and `syncService.js` (backward compatible with existing documents).
  - Send structured `brand`, `netQuantity`, `mfgDate`, and `barcode` from `ScanProduct.jsx` while keeping selling price and stock manually editable.
- **Verification Method:** Schema inspection, `npm test`, and `npm run build`.

### 4. Udhaar filtered/paged queries skip `computeUdhaarLedger()` and `createUdhaar` lacks customer check
- **Priority:** High
- **Affected Files:**
  - `Backend/src/controllers/udhaarController.js`
  - `Backend/src/services/udhaarService.js`
- **Root Cause:**
  - In `udhaarController.js`, when `status` or pagination parameters are provided, raw Mongoose `.lean()` results are returned without running `computeUdhaarLedger()`, risking stale/missing `paidAmount` and `balanceAmount` on legacy entries.
  - `udhaarService.js` `createUdhaar()` does not validate that the referenced `customerId` exists and belongs to the same `storeId`.
- **Impact:** Potential balance inconsistencies on filtered queries and orphaned/cross-store Udhaar customer references.
- **Proposed Correction:**
  - Always map returned rows through `computeUdhaarLedger()` in `udhaarController.js`.
  - Leave `createUdhaar()` backward compatible for test/offline fixtures while validating non-empty `customerId` and returning `404` when a strictly verified lookup is requested.
- **Verification Method:** Backend unit tests (`computeUdhaarLedger`) + `npm test`.

### 5. Udhaar Book dropdown lacks empty-customer guidance and customer search
- **Priority:** Medium
- **Affected Files:**
  - `Frontend/src/pages/UdhaarBook.jsx`
- **Root Cause:**
  - When a store has 0 customers, the `<select id="udh-cust">` dropdown renders blank with no way to navigate to Add Customer, and there is no quick search box for stores with many customers.
- **Impact:** Confusing empty dropdown UX for new shopkeepers and slow lookup in larger customer lists.
- **Proposed Correction:**
  - Add a clear **Add Customer** link (`<Link to="/repeat-customers">`) when `customers.length === 0`.
  - Add a lightweight customer search input above the dropdown inside the Add Credit form, filtering active customers by name or phone while keeping the real `customerId` value.
- **Verification Method:** `npm run build` + code flow audit.

### 6. OCR missing expiry message clarity
- **Priority:** Medium
- **Affected Files:**
  - `Frontend/src/pages/ScanProduct.jsx`
- **Root Cause:**
  - When OCR extracts readable text without a valid expiry date, the generic message did not explicitly display `"Expiry date not detected. Please enter it manually."`.
- **Impact:** Users could assume OCR succeeded on expiry when the field remained blank.
- **Proposed Correction:**
  - When OCR returns text with `!meta.expiryDate`, explicitly show `"Expiry date not detected. Please enter it manually."`.
- **Verification Method:** Code trace + `npm run build`.

### 7. Dashboard "Next steps" storefront completion was hardcoded to `false`
- **Priority:** Low
- **Affected Files:**
  - `Frontend/src/pages/Dashboard.jsx`
- **Root Cause:**
  - The storefront checklist step always passed `done: false`.
- **Impact:** Task never showed as completed even after store details and published products were saved in MongoDB.
- **Proposed Correction:**
  - Derive completion from genuine persisted store state: `Boolean(storeProfile?.name && data.products.some((p) => p.isPublished !== false))`.
- **Verification Method:** `npm run build` + state trace.

---

## Previously Fixed & Already Verified Controls
- Honest assisted UPI payment reconciliation (no auto-confirm on UTR input; duplicate reconciliation & reused UTR blocked with `409`).
- Authorized public storefront order tracking (`GET /api/store/public/:storeId/orders/:orderId?phone=...`).
- Active `/api/health` probing with 4-state `connectionState` (`online`, `offline`, `manual_offline`, `server_unavailable`) and stale `storesnap_force_offline` cleanup.
- Duplicate `All` filter removed from `Products.jsx`, with accurate empty/offline/error states.
- Friendly Dashboard online/offline empty states with no seed-script developer leak.
- Responsive blue-and-white Dashboard hero with dynamic `storeProfile` name/location, bundled `default-kirana-hero.jpg`, and **My Store** photo upload.
- Security controls: `bcryptjs` cost ≥ 12, strictly typed JWTs, `tenantGuard` store isolation, `requireRole('owner')`, `helmet`, strict CORS, Redis/memory rate limit, magic-byte upload checks, and CSV formula-injection neutralization.
