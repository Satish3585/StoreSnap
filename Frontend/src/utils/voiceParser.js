/**
 * Deterministic voice transcript parser extracting product name, price (INR), and stockQty.
 * Works offline on transcripts captured by the browser Web Speech API.
 * Examples:
 *  - "Amul milk 56 rupees 10 packs" -> { name: "Amul milk", price: "56", stockQty: "10" }
 *  - "Fortune oil price 155 qty 8"  -> { name: "Fortune oil", price: "155", stockQty: "8" }
 *  - "12 packs rs 40 biscuit"       -> { name: "biscuit", price: "40", stockQty: "12" }
 */
export function parseVoiceProductTranscript(transcript = '') {
  let working = String(transcript || '').replace(/\s+/g, ' ').trim();
  if (!working) return { name: '', price: '', stockQty: '' };

  let price = '';
  let stockQty = '';

  // Match explicit suffix currency first so "56 rupees 10 packs" never matches "rupees 10".
  const pricePatterns = [
    /(\d+(?:\.\d{1,2})?)\s*(?:rs\.?|rupees?|rupaye|₹|\/-)\b/i,
    /(?:\b(?:price|mrp|rs\.?|rupees?|rate)|₹)\s*[:=-]?\s*(\d+(?:\.\d{1,2})?)\b/i,
  ];
  for (const re of pricePatterns) {
    const m = working.match(re);
    if (m) {
      price = m[1];
      working = working.replace(m[0], ' ');
      break;
    }
  }

  // Match explicit suffix unit counts first so "10 packs" binds accurately.
  const qtyPatterns = [
    /\b(\d+)\s*(?:packs?|pcs?|pieces?|units?|bottles?|bags?|loaves?|jars?|boxes?|kg|litre|liter)\b/i,
    /\b(?:qty|quantity|stock|count)\s*[:=-]?\s*(\d+)\b/i,
  ];
  for (const re of qtyPatterns) {
    const m = working.match(re);
    if (m) {
      stockQty = m[1];
      working = working.replace(m[0], ' ');
      break;
    }
  }

  // Fallback if bare numbers remain without labels.
  if (!price && !stockQty) {
    const nums = working.match(/\b\d+(?:\.\d{1,2})?\b/g) || [];
    if (nums.length >= 1) {
      price = nums[0];
      working = working.replace(nums[0], ' ');
    }
    if (nums.length >= 2) {
      stockQty = nums[1];
      working = working.replace(nums[1], ' ');
    }
  }

  const cleanedName = working
    .replace(/\b(?:add|product|item|at|for|of|rupees?|rs|qty|quantity|price|mrp|rate|stock)\b/gi, ' ')
    .replace(/[,.;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { name: cleanedName, price, stockQty };
}
