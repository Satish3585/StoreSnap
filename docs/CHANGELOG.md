# StoreSnap Changelog

## 2026-12-29 — Audit, Functional Upgrade & Design System Refresh

### Added
- `docs/PROJECT_AUDIT.md`, `docs/SETUP_GUIDE.md`, and `docs/CHANGELOG.md`.
- Public storefront experience: `Frontend/src/pages/PublicStorefront.jsx` (`/shop/:storeId`), `GET /api/store/public/:storeId`, and rate-limited server-priced `POST /api/store/public/:storeId/orders`.
- Safe product photo serving: `GET /api/products/photo/:storeId/:filename` with path-traversal protection and `X-Content-Type-Options: nosniff`.
- Append-only Udhaar partial repayment ledger: `payments[]`, `paidAmount`, `balanceAmount`, `PARTIAL` status, `POST /api/udhaar/:udhaarId/payments`, sync `PAYMENT` action, and UI payment history panel.
- Order fulfillment lifecycle: `orderStatus` (`NEW`, `CONFIRMED`, `PACKED`, `COMPLETED`, `CANCELLED`), `channel` (`POS`/`STOREFRONT`), sparse unique `idempotencyKey`, `PATCH /api/orders/:orderId/status`, sync `UPDATE_STATUS` action, and expandable order details.
- Customer edit & ledger history endpoints: `PUT /api/customers/:customerId`, `GET /api/customers/:customerId/history`, and modals in `RepeatCustomers.jsx`.
- Product `imageUrl`, `photoStorageKey`, and `isPublished` fields plus product edit modal and thumbnails in `Products.jsx`.
- Offline cached retention metrics in `RepeatCustomers.jsx` and explicit sync status labels (`Saved on this device`, `Waiting to sync`, `Syncing`, `Successfully synced`, `Sync failed`).
- 78 new translation keys across `en`, `kn`, and `hi` (428 total per language with exact parity).

### Changed
- Upgraded typography across the app to **Times New Roman** (with Kannada/Devanagari fallbacks) and minimum `14px` helper text (`30–34px` page title, `16–18px` body, `16px` labels/buttons/sidebar).
- Updated design tokens to `#101B2B` (navy), `#1B2B40` (raised navy), `#F3BB35` (warm yellow), `#F6F5F0` (canvas), `#172335` (main text), `#536174` (secondary), and `#DEDFDC` (border).
- Enhanced `Dashboard.jsx` hero with dynamic store name, `Snap. Speak. Sell.` branding, real shop-record counter, **Add Product**, **Scan Product**, and **Voice Entry** actions, **Recent Orders**, and live **Next Steps** checklist.
- Improved `ScanProduct.jsx`: unmount-only camera/speech cleanup, language-aware Web Speech API (`en-IN`/`kn-IN`/`hi-IN`), `?mode=voice` cue, retake action, `savingRef` duplicate-save guard, OCR uncertainty notice, and attachment of uploaded `imageUrl`/`photoStorageKey`.
- Fixed `MyStore.jsx` WhatsApp share message formatting when location/hours are empty and added public storefront preview + copy-link controls.

### Fixed
- Eliminated `useEffect` refetch loops in `Orders.jsx` (`customerId`/`selectedProductId` deps) and `UdhaarBook.jsx` (`newCustomerId` dep).
- Cleared `storesnap_store_id` and `storesnap_store_profile` on logout in `AuthContext.jsx` to avoid shared-device state leakage.
- Decoupled camera stream teardown from `photoPreview` dependency changes in `ScanProduct.jsx`.
- Added validation rejecting unsafe `imageUrl` schemes (`javascript:`) and `..` in `photoStorageKey`.

## 2026-12-29 — Finalization Pass (Sidebar, Shop Profile, KPIs, Timeouts, i18n)

### Added
- Optional shop profile editor in `Settings.jsx` (separated from personal login account) with `POST /api/store/upload-logo` (2 MB max, magic-byte validation), safe `GET /api/store/logo/:storeId/:filename`, default initials avatar, and sidebar display.
- First-time non-blocking language picker banner (`storesnap_lang_chosen`) in `AppShell.jsx` / `LanguageContext.jsx`.
- Secondary KPI cards (`Low-stock SKUs`, `Repeat buyers`, `Shop records`) on `Dashboard.jsx`.
- `AbortController` timeouts (`12s` API requests, `25s` uploads/CSV downloads) in `Frontend/src/services/api.js`.
- Added 43 net new translation keys across `en`, `kn`, and `hi` (468 total per language with exact parity after removing 3 unused `nav.section.*` keys).

### Changed
- Removed `Operations`, `Retention`, and `Store & account` headings from the sidebar; rendered a flat continuous 10-item list ending with `Settings & sync`.
- Updated `Frontend/e2e/storesnap.spec.js` to verify removed headings, 10-item sidebar ending with `Settings & sync`, and `.desktop-topbar select` language switching.

### Fixed
- Fixed `Expiring ≤ 14d` KPI subtitle to display expiry breakdown (`expired` vs `upcoming`) instead of low-stock SKUs.
- Excluded `CANCELLED` orders from `Recorded sales`, `confirmedCollected`, `calculateAttribution`, and `scoreLapseRisk`.
- Localized remaining hardcoded error/feedback alerts across `ScanProduct.jsx`, `Orders.jsx`, `RepeatCustomers.jsx`, and `MyStore.jsx`.
