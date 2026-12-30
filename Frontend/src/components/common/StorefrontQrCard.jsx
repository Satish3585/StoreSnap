import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export default function StorefrontQrCard({ url, storeName }) {
  const [dataUrl, setDataUrl] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    let active = true;
    if (!url) {
      setDataUrl('');
      return undefined;
    }
    QRCode.toDataURL(url, {
      width: 220,
      margin: 1,
      color: { dark: '#101B2B', light: '#FFFFFF' },
    })
      .then((res) => {
        if (active) setDataUrl(res);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [url]);

  if (!url) return null;

  const handleDownload = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `storefront-qr-${String(storeName || 'storesnap').replace(/[^a-z0-9]/gi, '-').toLowerCase()}.png`;
    a.click();
  };

  const handleShare = async () => {
    setFeedback('');
    const title = storeName ? `${storeName} — Online Store` : 'StoreSnap Store';
    if (navigator.share) {
      try {
        await navigator.share({ title, text: `Browse and order online from ${title}`, url });
        return;
      } catch {
        // Fall through to clipboard copy
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setFeedback('Store link copied.');
    } catch {
      setFeedback(url);
    }
  };

  return (
    <div className="qr-card">
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={`Public storefront QR for ${storeName || 'StoreSnap'}`}
          width={180}
          height={180}
          className="qr-image"
        />
      ) : (
        <div className="qr-placeholder">Generating QR...</div>
      )}
      <div className="qr-meta">
        <strong>Storefront QR Code</strong>
        <p className="field-hint">Customers scan this to browse your online store and place orders.</p>
        <div className="btn-row spacer-xs">
          <button type="button" className="btn btn-outline btn-sm" onClick={handleDownload} disabled={!dataUrl}>
            Download QR
          </button>
          <button type="button" className="btn btn-dark btn-sm" onClick={handleShare}>
            Share Store
          </button>
        </div>
        {feedback && <p className="field-hint spacer-xs">{feedback}</p>}
      </div>
    </div>
  );
}
