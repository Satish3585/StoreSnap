import React, { useMemo, useState } from 'react';
import { formatINR } from '../../utils/formatCurrency.js';
import { daysUntil } from '../../utils/dateUtils.js';

function toLocalYmd(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatShortDay(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

/**
 * Daily Sales & Order Activity Chart built strictly from real non-cancelled orders.
 */
export function SalesOrdersChart({ orders = [] }) {
  const [rangeDays, setRangeDays] = useState(7);

  const series = useMemo(() => {
    const activeOrders = (orders || []).filter(
      (o) => String(o?.orderStatus || '').toUpperCase() !== 'CANCELLED'
    );
    const today = new Date();
    const buckets = [];
    const byDay = new Map();

    for (let i = rangeDays - 1; i >= 0; i -= 1) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      const key = toLocalYmd(d);
      const item = { date: key, label: formatShortDay(key), sales: 0, orderCount: 0 };
      buckets.push(item);
      byDay.set(key, item);
    }

    for (const order of activeOrders) {
      if (!order?.orderedAt) continue;
      const d = new Date(order.orderedAt);
      if (!Number.isFinite(d.getTime())) continue;
      const key = toLocalYmd(d);
      const bucket = byDay.get(key);
      if (bucket) {
        bucket.sales += Number(order.totalAmount || 0);
        bucket.orderCount += 1;
      }
    }

    const totalSales = buckets.reduce((s, b) => s + b.sales, 0);
    const totalOrders = buckets.reduce((s, b) => s + b.orderCount, 0);
    const maxSales = Math.max(0, ...buckets.map((b) => b.sales));
    const maxOrders = Math.max(0, ...buckets.map((b) => b.orderCount));
    return { buckets, totalSales, totalOrders, maxSales, maxOrders };
  }, [orders, rangeDays]);

  const labelStep = rangeDays === 7 ? 1 : rangeDays === 14 ? 2 : 5;

  return (
    <section className="card chart-card" aria-label="Sales and order performance">
      <div className="card-title-row">
        <div>
          <h2 className="card-title">Sales &amp; order performance</h2>
          <p className="field-hint tabular-nums">
            Last {rangeDays} days · {formatINR(series.totalSales)} across {series.totalOrders}{' '}
            {series.totalOrders === 1 ? 'order' : 'orders'}
          </p>
        </div>
        <div className="chart-range-tabs" role="group" aria-label="Chart date range">
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              type="button"
              className={`chart-range-btn ${rangeDays === d ? 'is-active' : ''}`}
              onClick={() => setRangeDays(d)}
              aria-pressed={rangeDays === d}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {series.totalOrders === 0 ? (
        <div className="empty-state chart-empty">
          <strong>No orders recorded in the last {rangeDays} days</strong>
          Complete or record an order to see real daily sales trends and order activity here.
        </div>
      ) : (
        <div className="sales-chart-scroll">
          <div className="sales-bar-grid" role="img" aria-label={`Daily sales bar chart for the last ${rangeDays} days`}>
            {series.buckets.map((b, idx) => {
              const pct = series.maxSales > 0 ? Math.max(b.sales > 0 ? 6 : 0, Math.round((b.sales / series.maxSales) * 100)) : 0;
              const isToday = idx === series.buckets.length - 1;
              return (
                <div
                  key={b.date}
                  className="sales-bar-col"
                  title={`${b.label}: ${formatINR(b.sales)} · ${b.orderCount} ${b.orderCount === 1 ? 'order' : 'orders'}`}
                >
                  <div className="sales-bar-track">
                    {b.orderCount > 0 && (
                      <span className="sales-bar-count tabular-nums">{b.orderCount}</span>
                    )}
                    <div
                      className={`sales-bar-fill ${isToday ? 'is-today' : ''}`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span className="sales-bar-label tabular-nums">
                    {idx % labelStep === 0 || isToday ? b.label : ''}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="chart-inline-legend">
            <span className="chart-legend-item">
              <span className="chart-swatch swatch-navy" aria-hidden="true" />
              <span>Daily sales (₹)</span>
            </span>
            <span className="chart-legend-item">
              <span className="chart-swatch swatch-amber" aria-hidden="true" />
              <span>Today</span>
            </span>
            <span className="chart-legend-item">
              <span className="tabular-nums"><strong>#</strong></span>
              <span>Orders count above bar</span>
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Product Stock Distribution by category + stock health.
 */
export function StockDistributionChart({ products = [] }) {
  const stats = useMemo(() => {
    const active = products || [];
    const outOfStock = active.filter((p) => Number(p.stockQty || 0) <= 0).length;
    const lowStock = active.filter((p) => {
      const qty = Number(p.stockQty || 0);
      const thr = Number(p.lowStockThreshold ?? 5);
      return qty > 0 && qty <= thr;
    }).length;
    const healthy = Math.max(0, active.length - outOfStock - lowStock);

    const catMap = new Map();
    for (const p of active) {
      const cat = String(p.category || 'Uncategorized').trim() || 'Uncategorized';
      const entry = catMap.get(cat) || { category: cat, skuCount: 0, units: 0 };
      entry.skuCount += 1;
      entry.units += Math.max(0, Number(p.stockQty || 0));
      catMap.set(cat, entry);
    }

    const categories = [...catMap.values()]
      .sort((a, b) => b.skuCount - a.skuCount || b.units - a.units)
      .slice(0, 6);
    const maxSkus = Math.max(1, ...categories.map((c) => c.skuCount));

    return { total: active.length, healthy, lowStock, outOfStock, categories, maxSkus };
  }, [products]);

  const healthyPct = stats.total > 0 ? Math.round((stats.healthy / stats.total) * 100) : 0;
  const lowPct = stats.total > 0 ? Math.round((stats.lowStock / stats.total) * 100) : 0;
  const outPct = stats.total > 0 ? Math.max(0, 100 - healthyPct - lowPct) : 0;

  return (
    <section className="card chart-card" aria-label="Product stock distribution">
      <div className="card-title-row">
        <h2 className="card-title">Inventory overview</h2>
        <span className="pill pill-navy tabular-nums">{stats.total} SKUs</span>
      </div>

      {stats.total === 0 ? (
        <div className="empty-state chart-empty">
          <strong>No products in stock yet</strong>
          Add or scan products to see category distribution and stock health.
        </div>
      ) : (
        <>
          <div className="revenue-bar spacer-xs" aria-label="Stock health breakdown">
            <div className="seg-emerald" style={{ width: `${healthyPct}%` }} title={`Healthy: ${stats.healthy}`} />
            <div className="seg-amber" style={{ width: `${lowPct}%` }} title={`Low stock: ${stats.lowStock}`} />
            <div className="seg-red" style={{ width: `${outPct}%` }} title={`Out of stock: ${stats.outOfStock}`} />
          </div>

          <div className="stock-health-row">
            <span className="chart-legend-item tabular-nums">
              <span className="chart-swatch swatch-emerald" aria-hidden="true" />
              Healthy: <strong>{stats.healthy}</strong>
            </span>
            <span className="chart-legend-item tabular-nums">
              <span className="chart-swatch swatch-amber" aria-hidden="true" />
              Low: <strong>{stats.lowStock}</strong>
            </span>
            <span className="chart-legend-item tabular-nums">
              <span className="chart-swatch swatch-red" aria-hidden="true" />
              Out: <strong>{stats.outOfStock}</strong>
            </span>
          </div>

          <div className="horiz-bar-list spacer-sm">
            {stats.categories.map((c) => (
              <div key={c.category} className="horiz-bar-row">
                <div className="horiz-bar-meta">
                  <span className="horiz-bar-label">{c.category}</span>
                  <span className="horiz-bar-val tabular-nums">
                    {c.skuCount} {c.skuCount === 1 ? 'SKU' : 'SKUs'} · {c.units} units
                  </span>
                </div>
                <div className="horiz-bar-track">
                  <div
                    className="horiz-bar-fill"
                    style={{ width: `${Math.round((c.skuCount / stats.maxSkus) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Expiry Overview chart across all products (consistent with Expiry Tracker).
 */
export function ExpiryOverviewChart({ products = [] }) {
  const buckets = useMemo(() => {
    const counts = { expired: 0, critical: 0, urgent: 0, soon: 0, safe: 0, undated: 0 };
    for (const p of products || []) {
      if (!p?.expiryDate) {
        counts.undated += 1;
        continue;
      }
      const d = daysUntil(p.expiryDate);
      if (d === null) {
        counts.undated += 1;
      } else if (d < 0) {
        counts.expired += 1;
      } else if (d <= 3) {
        counts.critical += 1;
      } else if (d <= 7) {
        counts.urgent += 1;
      } else if (d <= 14) {
        counts.soon += 1;
      } else {
        counts.safe += 1;
      }
    }
    return [
      { key: 'expired', label: 'Expired', count: counts.expired, cls: 'seg-red' },
      { key: 'critical', label: '0–3 days left', count: counts.critical, cls: 'seg-red-soft' },
      { key: 'urgent', label: '4–7 days left', count: counts.urgent, cls: 'seg-amber' },
      { key: 'soon', label: '8–14 days left', count: counts.soon, cls: 'seg-amber-soft' },
      { key: 'safe', label: 'Safe (> 14 days)', count: counts.safe, cls: 'seg-emerald' },
      { key: 'undated', label: 'No expiry date', count: counts.undated, cls: 'seg-slate' },
    ];
  }, [products]);

  const total = products.length;
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  return (
    <section className="card chart-card" aria-label="Expiry overview">
      <div className="card-title-row">
        <h2 className="card-title">Expiry overview</h2>
        <span className="pill pill-amber tabular-nums">
          {buckets.slice(0, 4).reduce((s, b) => s + b.count, 0)} to review
        </span>
      </div>

      {total === 0 ? (
        <div className="empty-state chart-empty">
          <strong>No products to track for expiry</strong>
          Scan packaged items or enter expiry dates in Add Product.
        </div>
      ) : (
        <div className="horiz-bar-list spacer-xs">
          {buckets.map((b) => (
            <div key={b.key} className="horiz-bar-row">
              <div className="horiz-bar-meta">
                <span className="horiz-bar-label">{b.label}</span>
                <span className="horiz-bar-val tabular-nums">{b.count}</span>
              </div>
              <div className="horiz-bar-track">
                <div
                  className={`horiz-bar-fill ${b.cls}`}
                  style={{ width: b.count > 0 ? `${Math.max(5, Math.round((b.count / maxCount) * 100))}%` : '0%' }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * Repeat Buyer & Retention Activity summary built strictly from real customer & order records.
 */
export function RepeatBuyerChart({ retention = {} }) {
  const totalCustomers = Number(retention?.totalCustomers || 0);
  const repeatBuyers = Number(retention?.repeatBuyerCount || 0);
  const atRisk = Number(retention?.atRiskCount || 0);
  const attributed = Number(retention?.attributedRetainedRevenue || 0);
  const baseline = Number(retention?.baselineRevenue || 0);
  const windowDays = Number(retention?.windowDays || 7);
  const nudgesSent = Number(retention?.nudgesSent || retention?.nudgeCount || 0);
  const conversionRatePct = Number(retention?.conversionRatePct || 0);
  const revSum = attributed + baseline;
  const attributedPct = revSum > 0 ? Math.round((attributed / revSum) * 100) : 0;
  const repeatRatePct = totalCustomers > 0 ? Math.round((repeatBuyers / totalCustomers) * 100) : 0;

  return (
    <div className="retention-chart-body">
      <div className="retention-stat-grid">
        <div className="retention-stat-box">
          <span className="retention-stat-label">Repeat buyers</span>
          <strong className="retention-stat-value tabular-nums">{repeatBuyers}</strong>
          <span className="field-hint tabular-nums">{repeatRatePct}% of {totalCustomers} customers</span>
        </div>
        <div className="retention-stat-box">
          <span className="retention-stat-label">At lapse risk</span>
          <strong className="retention-stat-value tabular-nums">{atRisk}</strong>
          <span className="field-hint tabular-nums">{nudgesSent} nudges sent</span>
        </div>
        <div className="retention-stat-box">
          <span className="retention-stat-label">Nudge conversion</span>
          <strong className="retention-stat-value tabular-nums">{conversionRatePct}%</strong>
          <span className="field-hint tabular-nums">{windowDays}d attribution window</span>
        </div>
      </div>

      {revSum === 0 ? (
        <div className="empty-state chart-empty spacer-sm">
          <strong>No completed order revenue yet</strong>
          Attributed vs baseline retention revenue calculates automatically once customers place orders.
        </div>
      ) : (
        <>
          <div className="revenue-bar spacer-sm" aria-label="Attributed vs baseline revenue">
            <div className="revenue-bar-attributed" style={{ width: `${attributedPct}%` }} />
            <div className="revenue-bar-baseline" style={{ width: `${100 - attributedPct}%` }} />
          </div>
          <div className="attribution-legend">
            <div className="legend-item">
              <span className="legend-heading">
                <span className="legend-swatch legend-swatch-attributed" aria-hidden="true" />
                <span>Attributed retained</span>
              </span>
              <span className="legend-amount tabular-nums">{formatINR(attributed)}</span>
              <span className="legend-sub tabular-nums">
                {attributedPct}% · {retention?.attributedOrderCount || 0} orders
              </span>
            </div>
            <div className="legend-item">
              <span className="legend-heading">
                <span className="legend-swatch legend-swatch-baseline" aria-hidden="true" />
                <span>Baseline revenue</span>
              </span>
              <span className="legend-amount tabular-nums">{formatINR(baseline)}</span>
              <span className="legend-sub tabular-nums">
                {100 - attributedPct}% · {retention?.baselineOrderCount || 0} orders
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
