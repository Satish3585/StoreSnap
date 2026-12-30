# StoreSnap — Project Overview

**Identity:** StoreSnap — Snap. Speak. Sell.

StoreSnap is a full-stack MERN retail operating application built for neighbourhood kirana, medical, and general stores across India.

## Functional Pillars
1. **Multilingual Retail Workspace (`en`, `kn`, `hi`)** — Times New Roman typography with Indic serif/system fallbacks, Navy/Warm-Yellow/Ivory palette, flat continuous 10-item collapsible desktop sidebar (`256px`, ending with **Settings & sync**), optional shop profile photo/logo (initials avatar fallback), first-time non-blocking language picker, fluid canvas (`max-width: 1280px`), and 5-tab mobile bottom nav (`>= 44px` tap targets, `tabular-nums`, persistent `storesnap_lang`).
2. **Camera Capture, OCR, Voice Entry & Confirmed Expiry** — Live rear camera (`getUserMedia`), gallery picker, retake, on-device `tesseract.js` OCR (plus optional Vision API hook), language-aware Web Speech API voice entry (`en-IN`, `kn-IN`, `hi-IN`), deterministic expiry regex parsing, explicit OCR uncertainty notice, and mandatory physical-pack confirmation before saving.
3. **Inventory Management & Public Storefront** — Product photos/thumbnails, edit modal, publish/hide visibility flag, non-negative stock steppers, safe photo endpoint, and customer-facing `/shop/:storeId` catalog with cart, server-priced checkout, and WhatsApp order sharing.
4. **Offline-First Transactional Sync** — IndexedDB v2 cache + `sync_queue` keyed by UUID `client_op_id`, exponential backoff, conflict resolution UI, MongoDB replica-set transactions, `11000` race handling (`ACK_DUPLICATE`), and clear status messaging (`Saved on this device`, `Waiting to sync`, `Syncing`, `Successfully synced`, `Sync failed`).
5. **Orders & Append-Only Udhaar Ledger** — Fulfillment lifecycle (`NEW` → `CONFIRMED` → `PACKED` → `COMPLETED` / `CANCELLED`), order details, direct-order `idempotencyKey`, immutable **partial repayment** history (`payments[]`, `paidAmount`, `balanceAmount`), scannable `upi://pay` QR codes, and explicit **Assisted UPI reconciliation**.
6. **Repeat-Purchase Retention** — Real order-history intervals, `1.25×` lapse-risk threshold, customer editing and ledger history modals, offline cached retention view, WhatsApp reminder logging (`wa.me`), and strict separation of **Attributed Retained Revenue (INR)** from **Baseline Revenue**.
7. **Security & Accounting Backups** — `bcryptjs` (cost ≥ 12), rotated HttpOnly refresh cookies, forgot/reset password flow, RBAC (`owner`/`staff`), `tenantGuard`, `helmet`, Redis rate limiting, PII log redaction, magic-byte upload checks, and formula-safe CSV exports (`owner`).

## Honest Scope Boundaries
- No predictive AI/ML claims: lapse risk and reorder offers use deterministic arithmetic on real order history.
- No fake payment confirmation: opening a UPI app does not mark an order paid; StoreSnap uses **Assisted UPI reconciliation** unless a licensed HMAC-verified gateway webhook is configured.
- No OCR price/stock hallucination: OCR outputs raw text for human review; price and stock always require shopkeeper confirmation.
