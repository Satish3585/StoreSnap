export const DAY_MS = 1000 * 60 * 60 * 24;

export function normalizeIndianPhone(phone = '') {
  const digits = String(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return digits;
}

export function buildWhatsAppUrl(phone, message) {
  const normalized = normalizeIndianPhone(phone);
  if (!normalized) return '';
  return `https://wa.me/${normalized}?text=${encodeURIComponent(String(message || ''))}`;
}

export function computeSuggestedOfferAmount(avgOrderValue = 0, isLapseRisk = false) {
  if (!isLapseRisk) return 0;
  const raw = Number(avgOrderValue || 0) * 0.08;
  const rounded = Math.round(raw / 5) * 5;
  return Math.min(50, Math.max(10, rounded || 15));
}

export function scoreLapseRisk(
  customers = [],
  orders = [],
  riskMultiplier = 1.25,
  referenceDate = new Date()
) {
  const nowMs = referenceDate instanceof Date ? referenceDate.getTime() : new Date(referenceDate).getTime();

  const activeOrders = (orders || []).filter((o) => String(o?.orderStatus || '').toUpperCase() !== 'CANCELLED');

  return customers.map((cust) => {
    const custOrders = activeOrders
      .filter((o) => o.customerId === cust.customerId)
      .sort((a, b) => new Date(a.orderedAt).getTime() - new Date(b.orderedAt).getTime());

    let avgIntervalDays = 14;
    if (custOrders.length >= 2) {
      let gapDays = 0;
      for (let i = 1; i < custOrders.length; i += 1) {
        const diff = new Date(custOrders[i].orderedAt).getTime() - new Date(custOrders[i - 1].orderedAt).getTime();
        gapDays += Math.max(0, diff / DAY_MS);
      }
      avgIntervalDays = Math.max(3, gapDays / (custOrders.length - 1));
    }

    const lastOrder = custOrders[custOrders.length - 1] || null;
    const daysSinceLastOrder = lastOrder
      ? Math.max(0, (nowMs - new Date(lastOrder.orderedAt).getTime()) / DAY_MS)
      : 999;

    const totalSpend = custOrders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);
    const avgOrderValue = custOrders.length ? Math.round(totalSpend / custOrders.length) : 0;
    const roundedAvgInterval = Number(avgIntervalDays.toFixed(1));
    const roundedDaysSince = Number(daysSinceLastOrder.toFixed(1));
    const isRepeatBuyer = custOrders.length >= 2;
    const isLapseRisk = custOrders.length > 0 && roundedDaysSince > roundedAvgInterval * riskMultiplier;
    const suggestedOfferAmount = computeSuggestedOfferAmount(avgOrderValue, isLapseRisk);

    const itemPhrase = cust.usualItem ? `your usual ${cust.usualItem}` : 'your weekly essentials';
    const suggestedMessage = isLapseRisk
      ? `Namaste ${cust.name}! We missed you at StoreSnap. Restock ${itemPhrase} today and enjoy ₹${suggestedOfferAmount} off on your next order.`
      : `Namaste ${cust.name}! Thank you for shopping with us. Reply anytime to reorder ${itemPhrase}.`;

    const nudges = Array.isArray(cust.nudges) ? [...cust.nudges].sort((a, b) => new Date(b.sentAt) - new Date(a.sentAt)) : [];

    return {
      customerId: cust.customerId,
      name: cust.name,
      phone: cust.phone || '',
      usualItem: cust.usualItem || '',
      orderCount: custOrders.length,
      totalSpend: Math.round(totalSpend),
      avgOrderValue,
      avgIntervalDays: roundedAvgInterval,
      daysSinceLastOrder: roundedDaysSince,
      lastOrderAt: lastOrder ? new Date(lastOrder.orderedAt).toISOString() : null,
      isRepeatBuyer,
      isLapseRisk,
      suggestedOfferAmount,
      suggestedMessage,
      waUrl: buildWhatsAppUrl(cust.phone, suggestedMessage),
      nudgesCount: nudges.length,
      lastNudgeAt: nudges[0]?.sentAt ? new Date(nudges[0].sentAt).toISOString() : null,
    };
  });
}

/**
 * Separates Attributed Retained Revenue from Baseline Revenue using strict window boundaries:
 * an order is attributed to a nudge iff same customerId AND 0 <= orderedAt - sentAt <= windowDays * DAY_MS.
 * Each order is counted at most once (matched to the most recent qualifying nudge).
 */
export function calculateAttribution(orders = [], nudges = [], windowDays = 7) {
  const safeWindowDays = Math.max(1, Number(windowDays || 7));
  const windowMs = safeWindowDays * DAY_MS;

  const validNudges = nudges
    .filter((n) => n && n.customerId && n.sentAt)
    .map((n) => ({
      ...n,
      sentMs: new Date(n.sentAt).getTime(),
    }))
    .filter((n) => Number.isFinite(n.sentMs));

  const attributedOrders = [];
  const baselineOrders = [];
  const convertedNudgeKeys = new Set();

  const activeOrders = (orders || []).filter((o) => String(o?.orderStatus || '').toUpperCase() !== 'CANCELLED');

  for (const order of activeOrders) {
    const orderMs = new Date(order.orderedAt).getTime();
    if (!Number.isFinite(orderMs)) continue;

    let bestNudge = null;
    for (const nudge of validNudges) {
      if (nudge.customerId !== order.customerId) continue;
      const deltaMs = orderMs - nudge.sentMs;
      if (deltaMs >= 0 && deltaMs <= windowMs) {
        if (!bestNudge || nudge.sentMs > bestNudge.sentMs) {
          bestNudge = nudge;
        }
      }
    }

    const amount = Number(order.totalAmount || 0);
    if (bestNudge) {
      const nudgeKey = bestNudge.nudgeId || `${bestNudge.customerId}:${bestNudge.sentMs}`;
      convertedNudgeKeys.add(nudgeKey);
      attributedOrders.push({
        orderId: order.orderId,
        customerId: order.customerId,
        totalAmount: amount,
        orderedAt: new Date(orderMs).toISOString(),
        nudgeId: bestNudge.nudgeId || '',
        nudgeSentAt: new Date(bestNudge.sentMs).toISOString(),
        hoursAfterNudge: Number(((orderMs - bestNudge.sentMs) / 3600000).toFixed(1)),
      });
    } else {
      baselineOrders.push({
        orderId: order.orderId,
        customerId: order.customerId,
        totalAmount: amount,
        orderedAt: new Date(orderMs).toISOString(),
      });
    }
  }

  const attributedRetainedRevenue = attributedOrders.reduce((sum, o) => sum + o.totalAmount, 0);
  const baselineRevenue = baselineOrders.reduce((sum, o) => sum + o.totalAmount, 0);
  const convertedNudgeCount = convertedNudgeKeys.size;
  const conversionRatePct = validNudges.length
    ? Number(((convertedNudgeCount / validNudges.length) * 100).toFixed(1))
    : 0;

  return {
    windowDays: safeWindowDays,
    attributedRetainedRevenue: Number(attributedRetainedRevenue.toFixed(2)),
    baselineRevenue: Number(baselineRevenue.toFixed(2)),
    totalRevenue: Number((attributedRetainedRevenue + baselineRevenue).toFixed(2)),
    attributedOrderCount: attributedOrders.length,
    attributedOrderIds: attributedOrders.map((o) => o.orderId),
    baselineOrderCount: baselineOrders.length,
    nudgesSent: validNudges.length,
    nudgeCount: validNudges.length,
    convertedNudgeCount,
    conversionRatePct,
    attributedOrders: attributedOrders.sort((a, b) => new Date(b.orderedAt) - new Date(a.orderedAt)),
  };
}

export function buildRetentionSummary({
  customers = [],
  orders = [],
  nudges,
  riskMultiplier = 1.25,
  windowDays = 7,
  referenceDate = new Date(),
}) {
  const allNudges = Array.isArray(nudges)
    ? nudges
    : customers.flatMap((c) => (Array.isArray(c.nudges) ? c.nudges : []));

  const scored = scoreLapseRisk(customers, orders, riskMultiplier, referenceDate);
  scored.sort((a, b) => Number(b.isLapseRisk) - Number(a.isLapseRisk) || b.daysSinceLastOrder - a.daysSinceLastOrder);

  const attribution = calculateAttribution(orders, allNudges, windowDays);
  const recentNudges = [...allNudges]
    .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime())
    .slice(0, 20);

  return {
    atRiskCount: scored.filter((c) => c.isLapseRisk).length,
    repeatBuyerCount: scored.filter((c) => c.isRepeatBuyer).length,
    totalCustomers: scored.length,
    riskMultiplier,
    ...attribution,
    customers: scored,
    recentNudges,
  };
}
