import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import useOffline from '../hooks/useOffline.js';
import { useLanguage } from '../context/LanguageContext.jsx';
import { createProduct, uploadPackPhoto } from '../services/productService.js';
import { upsertCacheItem } from '../database/localDatabase.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { recognizeLabelText } from '../utils/ocrWorker.js';
import { parseLabelMetadata } from '../utils/labelParser.js';
import { saveScanDraft, clearScanDraft } from '../utils/scanDraft.js';
import { parseVoiceProductTranscript } from '../utils/voiceParser.js';
import { parseExpiryFromText, daysUntil, formatDisplayDate } from '../utils/dateUtils.js';
import { isNonEmptyString, isValidPrice } from '../utils/validation.js';

const SPEECH_LANG_MAP = {
  en: 'en-IN',
  kn: 'kn-IN',
  hi: 'hi-IN',
};

export default function ScanProduct({ sync }) {
  const { storeId } = useAuth();
  const isOffline = useOffline();
  const { t, lang } = useLanguage();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const voiceMode = searchParams.get('mode') === 'voice';

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const recognitionRef = useRef(null);
  const previewUrlRef = useRef('');
  const savingRef = useRef(false);
  const fileInputRef = useRef(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [uploadedPhotoMeta, setUploadedPhotoMeta] = useState({ imageUrl: '', photoStorageKey: '' });
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrTextConfidence, setOcrTextConfidence] = useState(0);
  const [barcodeLoading, setBarcodeLoading] = useState(false);
  const [barcodeStatus, setBarcodeStatus] = useState('');
  const [rawText, setRawText] = useState('');
  const [parsed, setParsed] = useState({ expiryDate: '', confidence: 0, matchedText: '', format: '' });
  const [editableExpiry, setEditableExpiry] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [unit, setUnit] = useState('pack');
  const [mfgDate, setMfgDate] = useState('');
  const [barcode, setBarcode] = useState('');
  const [extractedSummary, setExtractedSummary] = useState([]);
  const [category, setCategory] = useState('Dairy');
  const [price, setPrice] = useState('');
  const [stockQty, setStockQty] = useState('6');
  const [listening, setListening] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const result = parseExpiryFromText(rawText);
    setParsed(result);
    if (result.expiryDate) {
      setEditableExpiry(result.expiryDate);
    }
    setConfirmed(false);
  }, [rawText]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore abort errors on unmount.
        }
        recognitionRef.current = null;
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = '';
      }
    };
  }, []);

  const replacePreview = (nextUrl) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = nextUrl;
    setPhotoPreview(nextUrl);
  };

  const openLiveCamera = async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(t('scan.errCameraUnavailable'));
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 0);
    } catch {
      setError(t('scan.errCameraAccess'));
    }
  };

  const captureFromCamera = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `pack_${Date.now()}.jpg`, { type: 'image/jpeg' });
        replacePreview(URL.createObjectURL(file));
        setPhotoFile(file);
        setUploadedPhotoMeta({ imageUrl: '', photoStorageKey: '' });
        stopCamera();
      },
      'image/jpeg',
      0.92
    );
  };

  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    replacePreview(URL.createObjectURL(file));
    setPhotoFile(file);
    setUploadedPhotoMeta({ imageUrl: '', photoStorageKey: '' });
    setError('');
    setFeedback('');
  };

  const handleRetake = () => {
    replacePreview('');
    setPhotoFile(null);
    setUploadedPhotoMeta({ imageUrl: '', photoStorageKey: '' });
    setRawText('');
    setOcrTextConfidence(0);
    setBarcodeStatus('');
    setExtractedSummary([]);
    clearScanDraft();
    setError('');
    setFeedback('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const applyExtractedMetadata = (extractedText, { forceOverwrite = false } = {}) => {
    const meta = parseLabelMetadata(extractedText);
    setExtractedSummary(meta.extractedFields);
    if (meta.productName && (forceOverwrite || !name.trim())) setName(meta.productName);
    if (meta.brand && (forceOverwrite || !brand.trim())) setBrand(meta.brand);
    if (meta.unit && (forceOverwrite || !unit.trim() || unit === 'pack')) setUnit(meta.unit);
    if (meta.mfgDate && (forceOverwrite || !mfgDate.trim())) setMfgDate(meta.mfgDate);
    if (meta.expiryDate && (forceOverwrite || !editableExpiry)) {
      setEditableExpiry(meta.expiryDate);
      setConfirmed(false);
    }
    return meta;
  };

  const handleDetectBarcode = async () => {
    if (!photoFile && !photoPreview) {
      setError('Select or capture a product photo first to scan a barcode.');
      return;
    }
    if (typeof window === 'undefined' || !('BarcodeDetector' in window)) {
      setBarcodeStatus('Automatic barcode detection is not supported in this browser. Enter the barcode manually.');
      return;
    }
    setBarcodeLoading(true);
    setBarcodeStatus('');
    setError('');
    try {
      const detector = new window.BarcodeDetector({
        formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'],
      });
      const bitmap = await createImageBitmap(photoFile || (await fetch(photoPreview).then((r) => r.blob())));
      const barcodes = await detector.detect(bitmap);
      if (bitmap.close) bitmap.close();
      const first = barcodes?.[0]?.rawValue ? String(barcodes[0].rawValue).trim() : '';
      if (first) {
        setBarcode(first);
        setBarcodeStatus(`Barcode detected separately from OCR: ${first}`);
      } else {
        setBarcodeStatus('No barcode detected in this image. You can enter it manually.');
      }
    } catch {
      setBarcodeStatus('Could not decode a barcode from this image. Enter it manually.');
    } finally {
      setBarcodeLoading(false);
    }
  };

  const buildCurrentDraft = (overrides = {}) => ({
    name: overrides.name ?? name,
    brand: overrides.brand ?? brand,
    netQuantity: overrides.unit ?? unit,
    unit: overrides.unit ?? unit,
    mfgDate: overrides.mfgDate ?? mfgDate,
    expiryDate: overrides.expiryDate ?? editableExpiry,
    barcode: overrides.barcode ?? barcode,
    category,
    price,
    stockQty,
    rawScanText: overrides.rawText ?? rawText,
    ocrConfidence: overrides.ocrTextConfidence ?? ocrTextConfidence,
    expiryConfidence: overrides.expiryConfidence ?? parsed.confidence ?? 0,
    expiryConfirmed: Boolean(overrides.confirmed ?? confirmed),
    extractedFields: overrides.extractedSummary ?? extractedSummary,
    imageUrl: overrides.imageUrl ?? uploadedPhotoMeta.imageUrl,
    photoStorageKey: overrides.photoStorageKey ?? uploadedPhotoMeta.photoStorageKey,
    barcodeSource: barcode ? 'detected_or_manual' : '',
  });

  const handleOpenInAddProduct = async () => {
    let photoDataUrl = '';
    if (!uploadedPhotoMeta.imageUrl && photoFile && photoFile.size <= 400 * 1024) {
      photoDataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => resolve('');
        reader.readAsDataURL(photoFile);
      });
    }
    const draft = { ...buildCurrentDraft(), photoDataUrl };
    saveScanDraft(draft);
    navigate('/add-product', { state: { scanDraft: draft } });
  };

  const handleRunOcr = async () => {
    if (!photoFile && !photoPreview) {
      setError(t('scan.errSelectPhoto'));
      return;
    }
    setOcrLoading(true);
    setOcrProgress(0);
    setError('');
    setFeedback('');

    try {
      // Try server upload + optional Vision API when online; fall back cleanly to local Tesseract.js worker
      let extractedText = '';
      let detectedConfidence = 0;
      let nextImageUrl = uploadedPhotoMeta.imageUrl;
      let nextStorageKey = uploadedPhotoMeta.photoStorageKey;

      if (!isOffline && photoFile) {
        try {
          const uploaded = await uploadPackPhoto(storeId, photoFile);
          if (uploaded?.imageUrl || uploaded?.storageKey) {
            nextImageUrl = uploaded.imageUrl || '';
            nextStorageKey = uploaded.storageKey || '';
            setUploadedPhotoMeta({
              imageUrl: nextImageUrl,
              photoStorageKey: nextStorageKey,
            });
          }
          if (uploaded?.ocrText) {
            extractedText = uploaded.ocrText;
            detectedConfidence = Number(uploaded.ocrConfidence || 0.75);
          }
        } catch {
          // Upload failure falls through to on-device OCR worker below
        }
      }

      if (!extractedText) {
        const res = await recognizeLabelText(photoFile || photoPreview, {
          onProgress: (pct) => setOcrProgress(pct),
        });
        extractedText = res.text;
        detectedConfidence = Number(res.confidence || 0);
      }

      setOcrTextConfidence(detectedConfidence);

      if (extractedText) {
        setRawText(extractedText);
        const meta = applyExtractedMetadata(extractedText);
        const nextDraft = buildCurrentDraft({
          name: meta.productName || name,
          brand: meta.brand || brand,
          unit: meta.unit || unit,
          mfgDate: meta.mfgDate || mfgDate,
          expiryDate: meta.expiryDate || editableExpiry,
          rawText: extractedText,
          ocrTextConfidence: detectedConfidence,
          expiryConfidence: meta.expiryConfidence || 0,
          extractedSummary: meta.extractedFields,
          imageUrl: nextImageUrl,
          photoStorageKey: nextStorageKey,
        });
        saveScanDraft(nextDraft);

        if (meta.extractedFields.length > 0) {
          const expiryNote = meta.expiryDate
            ? ' Please review and confirm the expiry date before saving.'
            : ' Expiry date not detected. Please enter it manually.';
          setFeedback(
            `OCR read text (${Math.round(detectedConfidence * 100)}% text confidence) and detected: ${meta.extractedFields.join(', ')}. You can edit here or click "Open in Add Product Form".${expiryNote}`
          );
        } else {
          setFeedback(
            `OCR read text (${Math.round(detectedConfidence * 100)}% text confidence), but could not reliably identify product fields. Enter missing details manually.`
          );
        }
      } else {
        setExtractedSummary([]);
        setError(t('scan.errOcrEmpty'));
      }
    } catch {
      setError(t('scan.errOcrFail'));
    } finally {
      setOcrLoading(false);
    }
  };

  const handleVoiceInput = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError(t('scan.errVoiceUnsupported'));
      return;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // Ignore abort errors.
      }
    }
    const recognition = new SpeechRecognition();
    recognitionRef.current = recognition;
    recognition.lang = SPEECH_LANG_MAP[lang] || 'en-IN';
    recognition.interimResults = false;
    setListening(true);
    setError('');
    recognition.onresult = (event) => {
      const spoken = event.results?.[0]?.[0]?.transcript || '';
      const parsedVoice = parseVoiceProductTranscript(spoken);
      if (parsedVoice.name) setName(parsedVoice.name);
      if (parsedVoice.price) setPrice(parsedVoice.price);
      if (parsedVoice.stockQty) setStockQty(parsedVoice.stockQty);
      setFeedback(t('scan.voiceCaptured', { lang: recognition.lang, text: spoken }));
    };
    recognition.onerror = () => setError(t('scan.errVoiceFail'));
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognition.start();
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (savingRef.current) return;
    setError('');
    setFeedback('');

    if (!isNonEmptyString(name)) return setError(t('addProduct.errName'));
    if (!isValidPrice(price)) return setError(t('addProduct.errPrice'));
    if (Number(stockQty) < 0) return setError(t('addProduct.errStock'));
    if (editableExpiry && !confirmed) return setError(t('scan.errConfirm'));

    const productId = `prod_${Date.now().toString(36)}`;
    const payload = {
      productId,
      storeId,
      name: name.trim(),
      brand: brand.trim(),
      netQuantity: unit.trim(),
      mfgDate: mfgDate.trim(),
      barcode: barcode.trim(),
      category,
      unit: unit.trim() || 'pack',
      price: Number(price),
      stockQty: Math.max(0, Number(stockQty || 0)),
      lowStockThreshold: 5,
      expiryDate: editableExpiry,
      ocrConfidence: parsed.confidence || (editableExpiry ? 1 : 0),
      expiryConfirmed: Boolean(editableExpiry && confirmed),
      rawScanText: [brand ? `BRAND: ${brand}` : '', mfgDate ? `MFG: ${mfgDate}` : '', rawText.trim()]
        .filter(Boolean)
        .join('\n'),
      imageUrl: uploadedPhotoMeta.imageUrl,
      photoStorageKey: uploadedPhotoMeta.photoStorageKey,
      isPublished: true,
      updatedAt: new Date().toISOString(),
    };

    savingRef.current = true;
    setSaving(true);
    try {
      await upsertCacheItem('products_cache', payload).catch(() => {});
      if (isOffline) throw new Error('offline');
      await createProduct(payload);
      clearScanDraft();
      setFeedback(`${payload.name} saved.`);
      setConfirmed(false);
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        return;
      }
      await enqueueSyncOp({ storeId, entity: 'product', action: 'UPSERT', payload });
      clearScanDraft();
      await sync?.refreshCount(storeId);
      setFeedback(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
      setConfirmed(false);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const confPct = Math.round((parsed.confidence || 0) * 100);
  const confBarClass =
    confPct >= 88
      ? 'confidence-fill'
      : confPct >= 65
        ? 'confidence-fill confidence-fill-mid'
        : 'confidence-fill confidence-fill-low';
  const daysLeft = editableExpiry ? daysUntil(editableExpiry) : null;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('scan.title')}</h1>
          <p className="page-subtitle">{t('scan.subtitle')}</p>
        </div>
        <Link to="/expiry" className="btn btn-outline btn-sm">
          {t('nav.expiry')}
        </Link>
      </div>

      {voiceMode && <div className="alert alert-info">{t('scan.voiceFocusNote')}</div>}
      {error && <div className="alert alert-error">{error}</div>}
      {feedback && <div className="alert alert-success">{feedback}</div>}

      <div className="dashboard-columns">
        <section className="card">
          <h2 className="card-title">{t('scan.step1')}</h2>

          <div className="field spacer-sm">
            <label className="field-label" htmlFor="pack-photo">
              {t('scan.uploadPhoto')}
            </label>
            <input
              ref={fileInputRef}
              id="pack-photo"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoChange}
            />
          </div>

          <div className="btn-row spacer-xs">
            {!cameraActive ? (
              <button type="button" className="btn btn-outline btn-sm" onClick={openLiveCamera}>
                {t('scan.openCamera')}
              </button>
            ) : (
              <>
                <button type="button" className="btn btn-primary btn-sm" onClick={captureFromCamera}>
                  {t('scan.captureFrame')}
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={stopCamera}>
                  {t('scan.closeCamera')}
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-dark btn-sm"
              disabled={ocrLoading || (!photoFile && !photoPreview)}
              onClick={handleRunOcr}
            >
              {ocrLoading ? t('scan.ocrRunning', { pct: ocrProgress }) : t('scan.runOcr')}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={barcodeLoading || (!photoFile && !photoPreview)}
              onClick={handleDetectBarcode}
            >
              {barcodeLoading ? 'Scanning barcode…' : 'Detect Barcode'}
            </button>
            {photoPreview && (
              <button type="button" className="btn btn-outline btn-sm" onClick={handleRetake}>
                {t('scan.retake')}
              </button>
            )}
          </div>

          {barcodeStatus && <p className="field-hint spacer-xs">{barcodeStatus}</p>}

          {cameraActive && (
            <div className="camera-box spacer-sm">
              <video ref={videoRef} playsInline muted className="camera-video" />
              <canvas ref={canvasRef} style={{ display: 'none' }} />
            </div>
          )}

          {photoPreview && (
            <img src={photoPreview} alt="Product pack preview" className="preview-img spacer-sm" />
          )}

          <p className="field-hint spacer-xs">{t('scan.ocrHint')}</p>
          <p className="field-hint spacer-xs">{t('scan.ocrUncertainNote')}</p>

          <div className="field spacer-sm">
            <div className="card-title-row">
              <label className="field-label" htmlFor="raw-label-text">
                {t('scan.rawText')}
              </label>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={!rawText.trim()}
                onClick={() => {
                  const meta = applyExtractedMetadata(rawText);
                  saveScanDraft(buildCurrentDraft({ extractedSummary: meta.extractedFields }));
                  if (meta.extractedFields.length > 0) {
                    setFeedback(`Extracted from text: ${meta.extractedFields.join(', ')}. Review carefully.`);
                  } else {
                    setFeedback('Could not reliably extract product fields from the text. Enter manually.');
                  }
                }}
              >
                Extract fields from text
              </button>
            </div>
            <textarea
              id="raw-label-text"
              placeholder={t('scan.rawPlaceholder')}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
            />
          </div>

          <div className="card card-tight card-amber">
            <div className="card-title-row">
              <strong className="card-title">{t('scan.parsedTitle')}</strong>
              <div className="btn-row">
                {ocrTextConfidence > 0 && (
                  <span className="pill pill-navy tabular-nums">
                    OCR {Math.round(ocrTextConfidence * 100)}%
                  </span>
                )}
                <span className={`pill tabular-nums ${confPct >= 88 ? 'pill-emerald' : confPct >= 65 ? 'pill-amber' : 'pill-red'}`}>
                  {t('scan.confidence', { pct: confPct })}
                </span>
              </div>
            </div>
            <div className="confidence-track">
              <div className={confBarClass} style={{ width: `${confPct}%` }} />
            </div>
            <p className="field-hint spacer-xs tabular-nums">
              {parsed.expiryDate
                ? `${parsed.matchedText} (${parsed.format}) → ${parsed.expiryDate}`
                : t('scan.noMatch')}
            </p>
          </div>
        </section>

        <form className={`card ${voiceMode ? 'voice-highlight' : ''}`} onSubmit={handleSave}>
          <h2 className="card-title">{t('scan.step2')}</h2>

          <div className="field spacer-sm">
            <label className="field-label" htmlFor="scan-name">
              {t('addProduct.name')}
            </label>
            <div className="btn-row">
              <input
                id="scan-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <button type="button" className="btn btn-dark btn-sm" onClick={handleVoiceInput}>
                {listening ? t('scan.listening') : t('scan.speak')}
              </button>
            </div>
            <p className="field-hint">{t('scan.voiceHint')}</p>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label className="field-label" htmlFor="scan-brand">
                Brand (optional)
              </label>
              <input
                id="scan-brand"
                type="text"
                placeholder="Detected or enter manually"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="scan-unit">
                Net Quantity / Unit
              </label>
              <input
                id="scan-unit"
                type="text"
                placeholder="e.g. 500 ml, 1 kg, pack"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
              />
            </div>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label className="field-label" htmlFor="scan-mfg">
                Manufacturing / Packed Date (optional)
              </label>
              <input
                id="scan-mfg"
                type="text"
                placeholder="e.g. 01/2026"
                value={mfgDate}
                onChange={(e) => setMfgDate(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="scan-barcode">
                Barcode (optional)
              </label>
              <input
                id="scan-barcode"
                type="text"
                placeholder="EAN / UPC barcode"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
              />
            </div>
          </div>

          {extractedSummary.length > 0 && (
            <p className="field-hint spacer-xs">
              Detected from label: {extractedSummary.join(' · ')}. Selling price and stock remain manually editable.
            </p>
          )}

          <div className="form-row-2">
            <div className="field">
              <label className="field-label" htmlFor="scan-price">
                {t('addProduct.price')}
              </label>
              <input
                id="scan-price"
                type="number"
                min="0.5"
                step="0.5"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="scan-qty">
                {t('addProduct.stockQty')}
              </label>
              <input
                id="scan-qty"
                type="number"
                min="0"
                value={stockQty}
                onChange={(e) => setStockQty(e.target.value)}
              />
            </div>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label className="field-label" htmlFor="scan-category">
                {t('addProduct.category')}
              </label>
              <select id="scan-category" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="Dairy">Dairy</option>
                <option value="Bakery">Bakery</option>
                <option value="Staples">Staples</option>
                <option value="Oil & Ghee">Oil &amp; Ghee</option>
                <option value="Snacks">Snacks</option>
                <option value="Beverages">Beverages</option>
                <option value="Instant Food">Instant Food</option>
                <option value="Medicine">Medicine</option>
                <option value="Household">Household</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="scan-expiry">
                {t('scan.confirmExpiry')}
              </label>
              <input
                id="scan-expiry"
                type="date"
                value={editableExpiry}
                onChange={(e) => {
                  setEditableExpiry(e.target.value);
                  setConfirmed(false);
                }}
              />
              {daysLeft !== null && (
                <div className="field-hint tabular-nums">
                  {daysLeft < 0
                    ? t('expiry.expiredDays', { days: Math.abs(daysLeft) })
                    : daysLeft === 0
                      ? t('expiry.expiresToday')
                      : t('expiry.daysLeft', { days: daysLeft })}
                </div>
              )}
            </div>
          </div>

          {editableExpiry && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              <span>{t('scan.confirmCheckbox', { date: formatDisplayDate(editableExpiry) })}</span>
            </label>
          )}

          <div className="btn-row" style={{ flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" style={{ flex: '1 1 200px' }} disabled={saving}>
              {saving
                ? t('common.saving')
                : isOffline
                  ? t('scan.saveOffline')
                  : t('scan.saveOnline')}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              style={{ flex: '1 1 200px' }}
              onClick={handleOpenInAddProduct}
            >
              Open in Add Product Form
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
