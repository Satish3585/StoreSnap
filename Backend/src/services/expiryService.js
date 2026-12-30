import Product from '../models/Product.js';

const DAY_MS = 86400000;

export function daysUntilIsoDate(isoDate, referenceDate = new Date()) {
  if (!isoDate || typeof isoDate !== 'string') return null;
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const refUtc = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
  return Math.round((targetUtc - refUtc) / DAY_MS);
}

export function classifyExpiryUrgency(daysRemaining) {
  if (daysRemaining === null) return { status: 'UNKNOWN', suggestedDiscountPct: 0 };
  if (daysRemaining < 0) return { status: 'EXPIRED', suggestedDiscountPct: 0 };
  if (daysRemaining <= 3) return { status: 'CRITICAL', suggestedDiscountPct: 25 };
  if (daysRemaining <= 7) return { status: 'URGENT', suggestedDiscountPct: 20 };
  if (daysRemaining <= 14) return { status: 'SOON', suggestedDiscountPct: 10 };
  return { status: 'OK', suggestedDiscountPct: 0 };
}

export function filterExpiringProducts(products = [], withinDays = 14, referenceDate = new Date()) {
  return products
    .filter((p) => !p.isDeleted && Boolean(p.expiryDate))
    .map((p) => {
      const daysRemaining = daysUntilIsoDate(p.expiryDate, referenceDate);
      const { status, suggestedDiscountPct } = classifyExpiryUrgency(daysRemaining);
      const clearancePrice =
        suggestedDiscountPct > 0
          ? Math.max(1, Math.round(Number(p.price || 0) * (1 - suggestedDiscountPct / 100)))
          : Number(p.price || 0);
      return {
        ...p,
        daysRemaining,
        expiryStatus: status,
        suggestedDiscountPct,
        clearancePrice,
      };
    })
    .filter((p) => p.daysRemaining !== null && p.daysRemaining <= withinDays)
    .sort((a, b) => a.daysRemaining - b.daysRemaining);
}

export async function getExpiringProducts(storeId, withinDays = 14) {
  const products = await Product.find({ storeId, isDeleted: { $ne: true }, expiryDate: { $ne: '' } }).lean();
  const safeDays = Number.isFinite(Number(withinDays)) ? Number(withinDays) : 14;
  return filterExpiringProducts(products, safeDays);
}
