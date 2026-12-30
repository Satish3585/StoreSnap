import { parseExpiryFromText } from './dateUtils.js';

const KNOWN_BRANDS = [
  'Amul',
  'Britannia',
  'Parle',
  'Nestle',
  'Nescafe',
  'Maggi',
  'Aashirvaad',
  'Fortune',
  'Saffola',
  'Tata',
  'Dabur',
  'Himalaya',
  'Patanjali',
  'Colgate',
  'Pepsodent',
  'Lifebuoy',
  'Dettol',
  'Dove',
  'Lux',
  'Surf Excel',
  'Rin',
  'Vim',
  'Harpic',
  'Lizol',
  'Haldiram',
  'Lay\'s',
  'Lays',
  'Kurkure',
  'Sunfeast',
  'ITC',
  'MTR',
  'Nandini',
  'Mother Dairy',
  'Bru',
  'Red Label',
  'Taj Mahal',
  'Bournvita',
  'Horlicks',
  'Boost',
  'Kissan',
  'MDH',
  'Everest',
  'Aachi',
  'Catch',
  'Cipla',
  'Sun Pharma',
  'GSK',
];

const IGNORE_LINE_RE =
  /^(?:MRP|RS\.?|INR|PKD|MFD|MFG|EXP|BEST\s+BEFORE|USE\s+BY|BATCH|B\.?NO|LOT|NET\s*WT|NET\s*QTY|INGREDIENTS|NUTRITION|FSSAI|LIC|MKT|MFD\s+BY|WWW\.|HTTP|CUSTOMER\s+CARE|TOLL\s+FREE|MADE\s+IN)/i;

/**
 * Deterministic extractor for packaged-goods OCR text.
 * Never invents missing fields; returns empty strings when unreadable so users confirm manually.
 */
export function parseLabelMetadata(rawText = '') {
  const cleaned = String(rawText || '').replace(/\r/g, '\n');
  const lines = cleaned
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // 1. Expiry date (reuses deterministic parser)
  const expiry = parseExpiryFromText(cleaned);

  // 2. Manufacturing / Packed date
  let mfgDate = '';
  const mfgMatch = cleaned.match(
    /(?:MFG\.?|MFD\.?|PKD\.?|PACKED(?:\s+ON)?|DATE\s+OF\s+MFG)[:\s.\-]*([0-3]?\d[/\-.][01]?\d[/\-.]\d{2,4}|\d{4}[/\-.][01]?\d[/\-.][0-3]?\d|[01]?\d[/\-.]\d{2,4})/i
  );
  if (mfgMatch) {
    mfgDate = mfgMatch[1].trim();
  }

  // 3. Net quantity / weight / volume
  let netQuantity = '';
  let unit = '';
  const qtyMatch = cleaned.match(
    /(?:NET\s*(?:WT\.?|WEIGHT|QTY\.?|QUANTITY|CONTENT|VOL\.?)[:\s.\-]*)?\b(\d+(?:\.\d{1,2})?)\s*(kg|g|gm|gms|grams?|l|lt|ltr|litre|liter|ml|pcs?|pieces?|packs?|tabs?|capsules?)\b/i
  );
  if (qtyMatch) {
    const rawUnit = qtyMatch[2].toLowerCase();
    const normUnit =
      rawUnit === 'gm' || rawUnit === 'gms' || rawUnit === 'gram' || rawUnit === 'grams'
        ? 'g'
        : rawUnit === 'lt' || rawUnit === 'ltr' || rawUnit === 'litre' || rawUnit === 'liter'
          ? 'L'
          : rawUnit;
    netQuantity = `${qtyMatch[1]} ${normUnit}`;
    unit = netQuantity;
  }

  // 4. Brand (explicit label prefix or exact known brand match)
  let brand = '';
  const explicitBrand = cleaned.match(/(?:BRAND|MKT\.?\s*BY|MARKETED\s+BY)[:\s.\-]*([A-Za-z][A-Za-z0-9'&\s]{1,28})/i);
  if (explicitBrand) {
    brand = explicitBrand[1].split(/[,.\n]/)[0].trim();
  } else {
    const upper = cleaned.toUpperCase();
    for (const candidate of KNOWN_BRANDS) {
      const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped.toUpperCase()}\\b`).test(upper)) {
        brand = candidate;
        break;
      }
    }
  }

  // 5. Product name candidate (first readable title-like line, not pure digits or metadata headers)
  let productName = '';
  for (const line of lines) {
    if (line.length < 3 || line.length > 60) continue;
    if (IGNORE_LINE_RE.test(line)) continue;
    if (/^\d[\d\s./\-:]*$/.test(line)) continue;
    const alphaCount = (line.match(/[A-Za-z]/g) || []).length;
    if (alphaCount < 3) continue;
    productName = line.replace(/[^A-Za-z0-9\s'&\-().]/g, '').replace(/\s+/g, ' ').trim();
    if (productName) break;
  }

  const extractedFields = [];
  if (productName) extractedFields.push('Product name');
  if (brand) extractedFields.push('Brand');
  if (netQuantity) extractedFields.push('Quantity');
  if (mfgDate) extractedFields.push('Mfg date');
  if (expiry.expiryDate) extractedFields.push('Expiry date');

  return {
    productName,
    brand,
    netQuantity,
    unit,
    mfgDate,
    expiryDate: expiry.expiryDate,
    expiryConfidence: expiry.confidence,
    expiryMatchedText: expiry.matchedText,
    expiryFormat: expiry.format,
    extractedFields,
  };
}
