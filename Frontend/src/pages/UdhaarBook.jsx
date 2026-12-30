import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import { useOfflineControl } from '../context/OfflineContext.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';
import { listUdhaar, createUdhaar, addUdhaarPayment, settleUdhaar } from '../services/orderService.js';
import { listCustomers } from '../services/customerService.js';
import { isAuthError } from '../services/api.js';
import { getCacheItems, replaceCacheItems, upsertCacheItem } from '../database/localDatabase.js';
import { enqueueSyncOp } from '../sync/syncQueue.js';
import { formatINR } from '../utils/formatCurrency.js';
import { formatDisplayDate } from '../utils/dateUtils.js';

function getLedgerFigures(entry) {
  const amount = Number(entry?.amount || 0);
  const payments = Array.isArray(entry?.payments) ? entry.payments : [];
  const legacySettled =
    entry?.status === 'SETTLED_CASH' || entry?.status === 'SETTLED_ASSISTED_UPI';
  const sum = payments.reduce((s, p) => s + Number(p?.amount || 0), 0);
  const paidAmount =
    entry?.paidAmount !== undefined && entry?.paidAmount !== null
      ? Number(entry.paidAmount)
      : payments.length > 0
        ? Math.min(amount, sum)
        : legacySettled
          ? amount
          : 0;
  const balanceAmount =
    entry?.balanceAmount !== undefined && entry?.balanceAmount !== null
      ? Math.max(0, Number(entry.balanceAmount))
      : Math.max(0, Math.round((amount - paidAmount) * 100) / 100);
  return { amount, paidAmount, balanceAmount, payments };
}

function buildReminderLink(phone, customerName, balanceAmount) {
  const digits = String(phone || '').replace(/\D/g, '');
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  const text = `Namaste ${customerName}, reminder for pending udhaar balance of ${formatINR(balanceAmount)} at StoreSnap. Reply with your UPI reference / UTR once paid.`;
  return normalized ? `https://wa.me/${normalized}?text=${encodeURIComponent(text)}` : '';
}

export default function UdhaarBook({ sync }) {
  const { storeId } = useAuth();
  const { isOffline, forceOffline, setApiUnreachable } = useOfflineControl();
  const { t } = useLanguage();
  const [entries, setEntries] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('OPEN');
  const [fetchState, setFetchState] = useState('ok');

  const [newCustomerId, setNewCustomerId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [newNote, setNewNote] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [submittingEntry, setSubmittingEntry] = useState(false);

  const [activeActionId, setActiveActionId] = useState('');
  const [actionMode, setActionMode] = useState('PARTIAL'); // 'PARTIAL' | 'SETTLE'
  const [payAmount, setPayAmount] = useState('');
  const [payNote, setPayNote] = useState('');
  const [upiRef, setUpiRef] = useState('');
  const [settleMethod, setSettleMethod] = useState('UPI_ASSISTED');
  const [expandedHistoryId, setExpandedHistoryId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    if (isOffline) {
      const [cachedUdhaar, cachedCust] = await Promise.all([
        getCacheItems('udhaar_cache', storeId).catch(() => []),
        getCacheItems('customers_cache', storeId).catch(() => []),
      ]);
      setEntries(cachedUdhaar);
      setCustomers(cachedCust);
      setNewCustomerId((prev) => prev || cachedCust[0]?.customerId || '');
      setFetchState('offline');
      setApiUnreachable(false);
      setLoading(false);
      return;
    }
    try {
      const [udhaarRows, custRows] = await Promise.all([listUdhaar(storeId), listCustomers(storeId)]);
      setEntries(udhaarRows);
      setCustomers(custRows);
      setNewCustomerId((prev) => prev || custRows[0]?.customerId || '');
      await Promise.all([
        replaceCacheItems('udhaar_cache', udhaarRows, storeId),
        replaceCacheItems('customers_cache', custRows, storeId),
      ]).catch(() => {});
      setFetchState('ok');
      setApiUnreachable(false);
    } catch (err) {
      const [cachedUdhaar, cachedCust] = await Promise.all([
        getCacheItems('udhaar_cache', storeId).catch(() => []),
        getCacheItems('customers_cache', storeId).catch(() => []),
      ]);
      setEntries(cachedUdhaar);
      setCustomers(cachedCust);
      setNewCustomerId((prev) => prev || cachedCust[0]?.customerId || '');
      if (isAuthError(err)) {
        setFetchState('signed_out');
        setApiUnreachable(false);
        setError('Please sign in to view and manage the live Udhaar ledger.');
      } else {
        setFetchState('unreachable');
        setApiUnreachable(true);
        setError(t('dashboard.apiUnreachableBanner'));
      }
    } finally {
      setLoading(false);
    }
  }, [storeId, isOffline, setApiUnreachable, t]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const customerMap = useMemo(() => {
    const map = {};
    customers.forEach((c) => {
      map[c.customerId] = c;
    });
    return map;
  }, [customers]);

  const selectableCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.phone || '').toLowerCase().includes(q)
    );
  }, [customers, customerSearch]);

  const filtered = useMemo(() => {
    if (filter === 'OPEN') {
      return entries.filter((e) => e.status === 'PENDING' || e.status === 'PARTIAL');
    }
    if (filter === 'PARTIAL') return entries.filter((e) => e.status === 'PARTIAL');
    if (filter === 'SETTLED') {
      return entries.filter((e) => e.status === 'SETTLED_CASH' || e.status === 'SETTLED_ASSISTED_UPI');
    }
    return entries;
  }, [entries, filter]);

  const totalPending = entries.reduce((s, e) => s + getLedgerFigures(e).balanceAmount, 0);

  const handleAddEntry = async (e) => {
    e.preventDefault();
    if (submittingEntry) return;
    setError('');
    setMessage('');
    const amt = Number(newAmount);
    if (!newCustomerId || !Number.isFinite(amt) || amt <= 0) {
      return setError(t('udhaar.errCustomerAmount'));
    }
    setSubmittingEntry(true);
    const payload = {
      udhaarId: `udh_${Date.now().toString(36)}`,
      storeId,
      customerId: newCustomerId,
      amount: amt,
      paidAmount: 0,
      balanceAmount: amt,
      payments: [],
      daysOverdue: 0,
      note: newNote.trim(),
      status: 'PENDING',
      upiRef: '',
    };
    setEntries((prev) => [payload, ...prev]);
    await upsertCacheItem('udhaar_cache', payload).catch(() => {});
    setShowAdd(false);
    setNewAmount('');
    setNewNote('');

    try {
      if (isOffline) throw new Error('offline');
      await createUdhaar(payload);
      setMessage('Credit entry saved.');
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        loadData();
        return;
      }
      await enqueueSyncOp({ storeId, entity: 'udhaar', action: 'CREATE', payload });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    } finally {
      setSubmittingEntry(false);
    }
  };

  const openAction = (entry, mode) => {
    const { balanceAmount } = getLedgerFigures(entry);
    setActiveActionId(entry.udhaarId);
    setActionMode(mode);
    setPayAmount(mode === 'PARTIAL' ? String(Math.round(balanceAmount / 2) || balanceAmount) : String(balanceAmount));
    setPayNote('');
    setUpiRef('');
    setError('');
    setMessage('');
  };

  const handleRecordPayment = async (entry) => {
    setError('');
    setMessage('');
    const ledger = getLedgerFigures(entry);
    const amountVal = Math.round(Number(payAmount) * 100) / 100;
    if (!Number.isFinite(amountVal) || amountVal <= 0 || amountVal > ledger.balanceAmount + 0.001) {
      return setError(t('udhaar.errPaymentAmount'));
    }
    if (settleMethod === 'UPI_ASSISTED' && !upiRef.trim()) {
      return setError(t('udhaar.errUtr'));
    }

    const applied = Math.min(amountVal, ledger.balanceAmount);
    const paymentId = `pay_${Date.now().toString(36)}`;
    const nextPayment = {
      paymentId,
      amount: applied,
      method: settleMethod,
      upiRef: upiRef.trim(),
      note: payNote.trim(),
      recordedAt: new Date().toISOString(),
    };
    const nextPaid = Math.round((ledger.paidAmount + applied) * 100) / 100;
    const nextBal = Math.max(0, Math.round((ledger.amount - nextPaid) * 100) / 100);
    const nextStatus =
      nextBal <= 0
        ? settleMethod === 'CASH'
          ? 'SETTLED_CASH'
          : 'SETTLED_ASSISTED_UPI'
        : 'PARTIAL';

    const updated = {
      ...entry,
      paidAmount: nextPaid,
      balanceAmount: nextBal,
      status: nextStatus,
      upiRef: upiRef.trim() || entry.upiRef,
      daysOverdue: nextBal <= 0 ? 0 : entry.daysOverdue,
      settledAt: nextBal <= 0 ? new Date().toISOString() : entry.settledAt,
      payments: [...ledger.payments, nextPayment],
    };

    setEntries((prev) => prev.map((e) => (e.udhaarId === entry.udhaarId ? updated : e)));
    await upsertCacheItem('udhaar_cache', updated).catch(() => {});
    setActiveActionId('');
    setUpiRef('');
    setPayAmount('');
    setPayNote('');

    try {
      if (isOffline) throw new Error('offline');
      const serverEntry = await addUdhaarPayment(entry.udhaarId, {
        storeId,
        paymentId,
        amount: applied,
        method: settleMethod,
        upiRef: nextPayment.upiRef,
        note: nextPayment.note,
      });
      setEntries((prev) => prev.map((e) => (e.udhaarId === entry.udhaarId ? serverEntry : e)));
      await upsertCacheItem('udhaar_cache', serverEntry).catch(() => {});
      setMessage(`Recorded ${formatINR(applied)} payment on ${entry.udhaarId}.`);
    } catch (err) {
      if (err?.status === 400 || err?.status === 409) {
        setError(err.message);
        loadData();
        return;
      }
      await enqueueSyncOp({
        storeId,
        entity: 'udhaar',
        action: 'PAYMENT',
        payload: {
          udhaarId: entry.udhaarId,
          paymentId,
          amount: applied,
          method: settleMethod,
          upiRef: nextPayment.upiRef,
          note: nextPayment.note,
          recordedAt: nextPayment.recordedAt,
        },
      });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    }
  };

  const handleSettle = async (entry) => {
    setError('');
    setMessage('');
    if (settleMethod === 'UPI_ASSISTED' && !upiRef.trim()) {
      return setError(t('udhaar.errUtr'));
    }
    const ledger = getLedgerFigures(entry);
    const updated = {
      ...entry,
      paidAmount: ledger.amount,
      balanceAmount: 0,
      status: settleMethod === 'CASH' ? 'SETTLED_CASH' : 'SETTLED_ASSISTED_UPI',
      upiRef: upiRef.trim(),
      daysOverdue: 0,
      settledAt: new Date().toISOString(),
      payments:
        ledger.balanceAmount > 0
          ? [
              ...ledger.payments,
              {
                paymentId: `pay_${Date.now().toString(36)}`,
                amount: ledger.balanceAmount,
                method: settleMethod,
                upiRef: upiRef.trim(),
                note: 'Final settlement',
                recordedAt: new Date().toISOString(),
              },
            ]
          : ledger.payments,
    };
    setEntries((prev) => prev.map((e) => (e.udhaarId === entry.udhaarId ? updated : e)));
    await upsertCacheItem('udhaar_cache', updated).catch(() => {});
    setActiveActionId('');
    setUpiRef('');

    try {
      if (isOffline) throw new Error('offline');
      const serverEntry = await settleUdhaar(entry.udhaarId, {
        storeId,
        method: settleMethod,
        upiRef: updated.upiRef,
      });
      setEntries((prev) => prev.map((e) => (e.udhaarId === entry.udhaarId ? serverEntry : e)));
      await upsertCacheItem('udhaar_cache', serverEntry).catch(() => {});
      setMessage(`${entry.udhaarId} settled.`);
    } catch (err) {
      if (err?.status >= 400 && err?.status < 500) {
        setError(err.message);
        loadData();
        return;
      }
      await enqueueSyncOp({
        storeId,
        entity: 'udhaar',
        action: 'SETTLE',
        payload: { udhaarId: entry.udhaarId, method: settleMethod, upiRef: updated.upiRef },
      });
      await sync?.refreshCount(storeId);
      setMessage(`${t('sync.stateSavedDevice')} — ${t('sync.stateWaiting')}`);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('udhaar.title')}</h1>
          <p className="page-subtitle tabular-nums">
            {t('udhaar.pendingBalance', { amount: formatINR(totalPending) })}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => setShowAdd((prev) => !prev)}
        >
          {showAdd ? t('common.close') : t('udhaar.addCredit')}
        </button>
      </div>

      <div className="alert alert-muted">{t('udhaar.banner')}</div>

      {fetchState === 'offline' && (
        <div className="alert alert-info">
          {forceOffline ? t('dashboard.offlineBanner') : t('dashboard.offlineBrowserBanner')}
        </div>
      )}
      {error && (
        <div className="alert alert-error alert-with-action">
          <span>{error}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={loadData}>
            {t('dashboard.retry')}
          </button>
        </div>
      )}
      {message && <div className="alert alert-success">{message}</div>}

      {showAdd && (
        <form className="card" onSubmit={handleAddEntry}>
          <h2 className="card-title">{t('udhaar.newEntry')}</h2>
          <div className="field spacer-xs">
            <label className="field-label" htmlFor="udh-cust-search">
              Search Customer
            </label>
            <input
              id="udh-cust-search"
              type="search"
              placeholder="Search by name or mobile number"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
            />
          </div>
          <div className="field spacer-xs">
            <label className="field-label" htmlFor="udh-cust">
              {t('udhaar.customer')}
            </label>
            {customers.length === 0 ? (
              <div className="alert alert-info alert-with-action">
                <span>No customers found for this store yet.</span>
                <Link to="/repeat-customers" className="btn btn-primary btn-sm">
                  Add Customer
                </Link>
              </div>
            ) : (
              <select
                id="udh-cust"
                value={newCustomerId}
                onChange={(e) => setNewCustomerId(e.target.value)}
                required
              >
                <option value="">Select customer…</option>
                {selectableCustomers.map((c) => (
                  <option key={c.customerId} value={c.customerId}>
                    {c.name} ({c.phone})
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="form-row-2">
            <div className="field">
              <label className="field-label" htmlFor="udh-amt">
                {t('udhaar.amount')}
              </label>
              <input
                id="udh-amt"
                type="number"
                min="1"
                step="0.5"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="udh-note">
                {t('udhaar.note')}
              </label>
              <input
                id="udh-note"
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
              />
            </div>
          </div>
          <button type="submit" className="btn btn-primary btn-full">
            {t('udhaar.saveEntry')}
          </button>
        </form>
      )}

      <div className="chip-row">
        {[
          { key: 'OPEN', label: t('udhaar.filterOpen') },
          { key: 'PARTIAL', label: t('udhaar.filterPartial') },
          { key: 'SETTLED', label: t('udhaar.filterSettled') },
          { key: 'ALL', label: t('common.all') },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`chip ${filter === tab.key ? 'chip-active' : ''}`}
            onClick={() => setFilter(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="card loading-card">{t('common.loading')}</div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          <strong>{t('udhaar.emptyTitle')}</strong>
          {filter === 'OPEN' ? t('udhaar.emptyOpen') : t('udhaar.emptyOther')}
        </div>
      ) : (
        <div className="list-stack">
          {filtered.map((entry) => {
            const cust = customerMap[entry.customerId];
            const displayName = cust?.name || entry.customerId;
            const ledger = getLedgerFigures(entry);
            const isSettled = ledger.balanceAmount <= 0 || entry.status === 'SETTLED_CASH' || entry.status === 'SETTLED_ASSISTED_UPI';
            const isPartial = !isSettled && entry.status === 'PARTIAL';
            const waUrl = buildReminderLink(cust?.phone, displayName, ledger.balanceAmount);
            const showHistory = expandedHistoryId === entry.udhaarId;

            return (
              <div key={entry.udhaarId} className={`item-card ${isSettled ? 'card-emerald' : ''}`}>
                <div className="item-top">
                  <div>
                    <div className="item-name">{displayName}</div>
                    <div className="item-meta">
                      {entry.note || t('nav.udhaar')}
                      {entry.upiRef ? ` · ${entry.upiRef}` : ''}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="item-price">{formatINR(ledger.balanceAmount)}</div>
                    <span className={`pill ${isSettled ? 'pill-emerald' : isPartial ? 'pill-blue' : entry.daysOverdue > 5 ? 'pill-red' : 'pill-amber'}`}>
                      {isSettled
                        ? entry.status === 'SETTLED_CASH'
                          ? t('udhaar.statusSettledCash')
                          : t('udhaar.statusSettledUpi')
                        : isPartial
                          ? t('udhaar.statusPartial')
                          : `${entry.daysOverdue || 0}d overdue`}
                    </span>
                  </div>
                </div>

                <div className="item-meta spacer-xs tabular-nums">
                  Total {formatINR(ledger.amount)} · {t('udhaar.paidLabel')} {formatINR(ledger.paidAmount)} · {t('udhaar.balanceLabel')} {formatINR(ledger.balanceAmount)}
                </div>

                {ledger.payments.length > 0 && (
                  <div className="spacer-xs">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setExpandedHistoryId(showHistory ? '' : entry.udhaarId)}
                    >
                      {t('udhaar.paymentHistory')} ({ledger.payments.length})
                    </button>
                    {showHistory && (
                      <div className="ledger-list">
                        {ledger.payments.map((p, idx) => (
                          <div key={p.paymentId || idx} className="ledger-row tabular-nums">
                            <div>
                              <strong>{formatINR(p.amount)}</strong> · {p.method === 'CASH' ? 'Cash' : 'Assisted UPI'}
                              {p.upiRef ? ` · ${p.upiRef}` : ''}
                              {p.note ? ` · ${p.note}` : ''}
                            </div>
                            <span className="field-hint">{formatDisplayDate(p.recordedAt)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {!isSettled &&
                  (activeActionId === entry.udhaarId ? (
                    <div className="spacer-sm">
                      <div className="chip-row">
                        <button
                          type="button"
                          className={`chip ${settleMethod === 'UPI_ASSISTED' ? 'chip-active' : ''}`}
                          onClick={() => setSettleMethod('UPI_ASSISTED')}
                        >
                          Assisted UPI
                        </button>
                        <button
                          type="button"
                          className={`chip ${settleMethod === 'CASH' ? 'chip-active' : ''}`}
                          onClick={() => setSettleMethod('CASH')}
                        >
                          Cash
                        </button>
                      </div>
                      {actionMode === 'PARTIAL' && (
                        <div className="form-row-2 spacer-xs">
                          <div className="field">
                            <label className="field-label" htmlFor={`pay-amt-${entry.udhaarId}`}>
                              {t('udhaar.paymentAmount')}
                            </label>
                            <input
                              id={`pay-amt-${entry.udhaarId}`}
                              type="number"
                              min="0.5"
                              step="0.5"
                              max={ledger.balanceAmount}
                              value={payAmount}
                              onChange={(e) => setPayAmount(e.target.value)}
                            />
                          </div>
                          <div className="field">
                            <label className="field-label" htmlFor={`pay-note-${entry.udhaarId}`}>
                              {t('udhaar.note')}
                            </label>
                            <input
                              id={`pay-note-${entry.udhaarId}`}
                              type="text"
                              value={payNote}
                              onChange={(e) => setPayNote(e.target.value)}
                            />
                          </div>
                        </div>
                      )}
                      {settleMethod === 'UPI_ASSISTED' && (
                        <input
                          type="text"
                          placeholder={t('udhaar.utrPlaceholder')}
                          value={upiRef}
                          onChange={(e) => setUpiRef(e.target.value)}
                        />
                      )}
                      <div className="btn-row spacer-xs">
                        <button
                          type="button"
                          className="btn btn-emerald btn-sm"
                          onClick={() => (actionMode === 'PARTIAL' ? handleRecordPayment(entry) : handleSettle(entry))}
                        >
                          {actionMode === 'PARTIAL' ? t('udhaar.confirmPayment') : t('udhaar.confirmSettled')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => {
                            setActiveActionId('');
                            setUpiRef('');
                          }}
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="btn-row spacer-sm">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => openAction(entry, 'PARTIAL')}
                      >
                        {t('udhaar.recordPayment')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-dark btn-sm"
                        onClick={() => openAction(entry, 'SETTLE')}
                      >
                        {t('udhaar.markSettled')}
                      </button>
                      {waUrl && (
                        <a href={waUrl} target="_blank" rel="noreferrer" className="btn btn-whatsapp btn-sm">
                          {t('udhaar.remind')}
                        </a>
                      )}
                    </div>
                  ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
