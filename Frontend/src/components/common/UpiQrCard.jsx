import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { formatINR } from '../../utils/formatCurrency.js';

export function buildUpiUri({ upiId, payeeName, amount, txnRef, note = 'StoreSnap Payment' }) {
  const cleaned = String(upiId || '').trim();
  if (!cleaned) return '';
  const params = new URLSearchParams({
    pa: cleaned,
    pn: String(payeeName || 'StoreSnap').slice(0, 50),
    cu: 'INR',
    tn: String(note).slice(0, 50),
  });
  const numeric = Number(amount);
  if (Number.isFinite(numeric) && numeric > 0) params.set('am', numeric.toFixed(2));
  if (txnRef) params.set('tr', String(txnRef).slice(0, 35));
  return `upi://pay?${params.toString()}`;
}

export default function UpiQrCard({ upiId, payeeName, amount, txnRef, caption }) {
  const [dataUrl, setDataUrl] = useState('');
  const [shareMsg, setShareMsg] = useState('');
  const uri = buildUpiUri({ upiId, payeeName, amount, txnRef });

  useEffect(() => {
    let active = true;
    if (!uri) {
      setDataUrl('');
      return undefined;
    }
    QRCode.toDataURL(uri, {
      width: 200,
      margin: 1,
      color: { dark: '#101B2B', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [uri]);

  if (!upiId) return null;

  const handleDownload = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `upi-qr-${String(payeeName || upiId).replace(/[^a-z0-9]/gi, '-').toLowerCase()}.png`;
    a.click();
  };

  const handleShare = async () => {
    setShareMsg('');
    const text = `Pay ${payeeName || upiId} via UPI: ${upiId}${amount ? ` (${formatINR(amount)})` : ''}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'UPI Payment', text, url: uri });
        return;
      } catch {
        // User cancelled or share unsupported for custom scheme; fall back to copy
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} — ${uri}`);
      setShareMsg('UPI details copied.');
    } catch {
      setShareMsg(upiId);
    }
  };

  return (
    <div className="qr-card">
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={`UPI payment QR for ${payeeName || upiId}`}
          width={180}
          height={180}
          className="qr-image"
        />
      ) : (
        <div className="qr-placeholder">Generating QR...</div>
      )}
      <div className="qr-meta">
        <div className="mono">{upiId}</div>
        {amount ? <strong className="tabular-nums">{formatINR(amount)}</strong> : null}
        {caption && <p className="field-hint">{caption}</p>}
        <div className="btn-row spacer-xs">
          <a href={uri} className="btn btn-dark btn-sm">
            Open UPI app
          </a>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleDownload} disabled={!dataUrl}>
            Download QR
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleShare}>
            Share
          </button>
        </div>
        {shareMsg && <p className="field-hint spacer-xs">{shareMsg}</p>}
      </div>
    </div>
  );
}
