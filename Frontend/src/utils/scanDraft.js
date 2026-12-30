const SCAN_DRAFT_KEY = 'storesnap_pending_scan_draft_v1';

/**
 * Persists a scanned product draft in sessionStorage so extracted OCR / barcode
 * values survive route navigation between /scan and /add-product and page refreshes.
 */
export function saveScanDraft(draft) {
  if (!draft || typeof draft !== 'object') return false;
  const payload = {
    name: String(draft.name || '').trim(),
    brand: String(draft.brand || '').trim(),
    netQuantity: String(draft.netQuantity || '').trim(),
    unit: String(draft.unit || '').trim(),
    mfgDate: String(draft.mfgDate || '').trim(),
    expiryDate: String(draft.expiryDate || '').trim(),
    barcode: String(draft.barcode || '').trim(),
    category: String(draft.category || '').trim(),
    price: draft.price !== undefined && draft.price !== null ? String(draft.price) : '',
    stockQty: draft.stockQty !== undefined && draft.stockQty !== null ? String(draft.stockQty) : '',
    rawScanText: String(draft.rawScanText || ''),
    ocrConfidence: Number.isFinite(Number(draft.ocrConfidence))
      ? Math.max(0, Math.min(1, Number(draft.ocrConfidence)))
      : 0,
    expiryConfidence: Number.isFinite(Number(draft.expiryConfidence))
      ? Math.max(0, Math.min(1, Number(draft.expiryConfidence)))
      : 0,
    expiryConfirmed: Boolean(draft.expiryConfirmed),
    extractedFields: Array.isArray(draft.extractedFields) ? draft.extractedFields : [],
    imageUrl: String(draft.imageUrl || '').trim(),
    photoStorageKey: String(draft.photoStorageKey || '').trim(),
    photoDataUrl: String(draft.photoDataUrl || ''),
    barcodeSource: String(draft.barcodeSource || ''),
    savedAt: new Date().toISOString(),
  };

  try {
    sessionStorage.setItem(SCAN_DRAFT_KEY, JSON.stringify(payload));
    return true;
  } catch {
    // If photoDataUrl exceeded sessionStorage quota, retry without inline data URL.
    try {
      sessionStorage.setItem(
        SCAN_DRAFT_KEY,
        JSON.stringify({ ...payload, photoDataUrl: '' })
      );
      return true;
    } catch {
      return false;
    }
  }
}

export function loadScanDraft() {
  try {
    const raw = sessionStorage.getItem(SCAN_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearScanDraft() {
  try {
    sessionStorage.removeItem(SCAN_DRAFT_KEY);
  } catch {
    // Ignore storage access errors.
  }
}
