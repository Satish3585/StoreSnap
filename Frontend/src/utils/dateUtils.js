const DAY_MS = 86400000;

const MONTHS = {
  JAN: 1,
  JANUARY: 1,
  FEB: 2,
  FEBRUARY: 2,
  MAR: 3,
  MARCH: 3,
  APR: 4,
  APRIL: 4,
  MAY: 5,
  JUN: 6,
  JUNE: 6,
  JUL: 7,
  JULY: 7,
  AUG: 8,
  AUGUST: 8,
  SEP: 9,
  SEPT: 9,
  SEPTEMBER: 9,
  OCT: 10,
  OCTOBER: 10,
  NOV: 11,
  NOVEMBER: 11,
  DEC: 12,
  DECEMBER: 12,
};

const MONTH_PATTERN =
  '(?:JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEPT?|SEPTEMBER|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)';

const LABEL_PREFIX = '(?:BEST\\s+BEFORE|USE\\s+BY|EXPIRY(?:\\s+DATE)?|EXP\\.?|B\\.?B\\.?|PKD\\s*&\\s*EXP)[:\\s.\\-]*';

function expandYear(yearStr) {
  const n = Number(yearStr);
  if (!Number.isFinite(n)) return null;
  if (yearStr.length === 2) return 2000 + n;
  if (yearStr.length === 4) return n;
  return null;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function buildValidIso(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 2000 || year > 2100) return null;
  if (month < 1 || month > 12) return null;
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Deterministic regex parser for packaged-goods expiry strings.
 * Supports EXP / BB / BEST BEFORE / USE BY across DD/MM/YYYY, DD-MM-YY, YYYY-MM-DD,
 * DD MMM YYYY, MMM YYYY, and MM/YY (resolved to last calendar day of that month).
 * Returns { expiryDate, confidence, matchedText, format }.
 */
export function parseExpiryFromText(rawText) {
  const text = String(rawText || '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!text) return { expiryDate: '', confidence: 0, matchedText: '', format: '' };

  // 1. Labeled ISO date: EXP 2027-03-15 or BEST BEFORE 2027/03/15
  const labeledIso = text.match(new RegExp(`${LABEL_PREFIX}(\\d{4})[/\\-.]([01]?\\d)[/\\-.]([0-3]?\\d)\\b`));
  if (labeledIso) {
    const iso = buildValidIso(Number(labeledIso[1]), Number(labeledIso[2]), Number(labeledIso[3]));
    if (iso) {
      return { expiryDate: iso, confidence: 0.95, matchedText: labeledIso[0].trim(), format: 'YYYY-MM-DD' };
    }
  }

  // 2. Labeled full day-month-year: EXP 15/03/2027 or BB 15-03-27
  const labeledDmy = text.match(new RegExp(`${LABEL_PREFIX}([0-3]?\\d)[/\\-.]([01]?\\d)[/\\-.](\\d{2,4})\\b`));
  if (labeledDmy) {
    const year = expandYear(labeledDmy[3]);
    const iso = buildValidIso(year, Number(labeledDmy[2]), Number(labeledDmy[1]));
    if (iso) {
      const confidence = labeledDmy[3].length === 4 ? 0.94 : 0.9;
      return {
        expiryDate: iso,
        confidence,
        matchedText: labeledDmy[0].trim(),
        format: labeledDmy[3].length === 4 ? 'DD/MM/YYYY' : 'DD/MM/YY',
      };
    }
  }

  // 3. Labeled text month with day: USE BY 18 JAN 2027 or EXP 05 MAR 27
  const labeledDayTextMonth = text.match(new RegExp(`${LABEL_PREFIX}([0-3]?\\d)\\s+(${MONTH_PATTERN})\\s+(\\d{2,4})\\b`));
  if (labeledDayTextMonth) {
    const year = expandYear(labeledDayTextMonth[3]);
    const month = MONTHS[labeledDayTextMonth[2]];
    const iso = buildValidIso(year, month, Number(labeledDayTextMonth[1]));
    if (iso) {
      return {
        expiryDate: iso,
        confidence: labeledDayTextMonth[3].length === 4 ? 0.92 : 0.88,
        matchedText: labeledDayTextMonth[0].trim(),
        format: 'DD MMM YYYY',
      };
    }
  }

  // 4. Labeled text month + year: BEST BEFORE MAR 2027 / EXP FEB 28
  const labeledTextMonthYear = text.match(new RegExp(`${LABEL_PREFIX}(${MONTH_PATTERN})\\s+(\\d{2,4})\\b`));
  if (labeledTextMonthYear) {
    const year = expandYear(labeledTextMonthYear[2]);
    const month = MONTHS[labeledTextMonthYear[1]];
    if (year && month) {
      const iso = buildValidIso(year, month, daysInMonth(year, month));
      if (iso) {
        return {
          expiryDate: iso,
          confidence: 0.78,
          matchedText: labeledTextMonthYear[0].trim(),
          format: 'MMM YYYY',
        };
      }
    }
  }

  // 5. Labeled month/year: EXP 02/28 or BB 03/2027
  const labeledMy = text.match(new RegExp(`${LABEL_PREFIX}([01]?\\d)[/\\-.](\\d{2,4})\\b`));
  if (labeledMy) {
    const year = expandYear(labeledMy[2]);
    const month = Number(labeledMy[1]);
    if (year && month >= 1 && month <= 12) {
      const iso = buildValidIso(year, month, daysInMonth(year, month));
      if (iso) {
        return {
          expiryDate: iso,
          confidence: 0.78,
          matchedText: labeledMy[0].trim(),
          format: labeledMy[2].length === 4 ? 'MM/YYYY' : 'MM/YY',
        };
      }
    }
  }

  // 6. Unlabeled ISO date fallback (lower confidence so user confirms carefully)
  const bareIso = text.match(/\b(\d{4})[/\-.]([01]?\d)[/\-.]([0-3]?\d)\b/);
  if (bareIso) {
    const iso = buildValidIso(Number(bareIso[1]), Number(bareIso[2]), Number(bareIso[3]));
    if (iso) {
      return { expiryDate: iso, confidence: 0.65, matchedText: bareIso[0], format: 'YYYY-MM-DD (unlabeled)' };
    }
  }

  // 7. Unlabeled DD/MM/YYYY fallback
  const bareDmy = text.match(/\b([0-3]?\d)[/\-.]([01]?\d)[/\-.](\d{4})\b/);
  if (bareDmy) {
    const iso = buildValidIso(Number(bareDmy[3]), Number(bareDmy[2]), Number(bareDmy[1]));
    if (iso) {
      return { expiryDate: iso, confidence: 0.62, matchedText: bareDmy[0], format: 'DD/MM/YYYY (unlabeled)' };
    }
  }

  return { expiryDate: '', confidence: 0, matchedText: '', format: '' };
}

export function daysUntil(isoDate, referenceDate = new Date()) {
  if (!isoDate || typeof isoDate !== 'string') return null;
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const refUtc = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  );
  return Math.round((targetUtc - refUtc) / DAY_MS);
}

export function getExpiryStatus(isoDate, referenceDate = new Date()) {
  const days = daysUntil(isoDate, referenceDate);
  if (days === null) return 'UNKNOWN';
  if (days < 0) return 'EXPIRED';
  if (days <= 3) return 'CRITICAL';
  if (days <= 7) return 'URGENT';
  if (days <= 14) return 'SOON';
  return 'OK';
}

export function formatDisplayDate(isoOrDate) {
  if (!isoOrDate) return '—';
  const d = typeof isoOrDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)
    ? new Date(`${isoOrDate}T00:00:00Z`)
    : new Date(isoOrDate);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatRelativeDays(days) {
  if (days === null || days === undefined) return 'No date';
  if (days < 0) return `Expired ${Math.abs(days)}d ago`;
  if (days === 0) return 'Expires today';
  if (days === 1) return '1 day left';
  return `${days} days left`;
}
