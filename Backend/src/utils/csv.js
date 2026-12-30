/**
 * RFC 4180 CSV serializer with spreadsheet formula-injection neutralization.
 * Prefixes cells starting with =, +, -, @, \t, or \r with a leading single quote.
 */
function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(rows = [], columns = []) {
  const header = columns.map((col) => escapeCsvCell(col.label || col.key)).join(',');
  const lines = rows.map((row) =>
    columns
      .map((col) => {
        const val = typeof col.get === 'function' ? col.get(row) : row[col.key];
        return escapeCsvCell(val);
      })
      .join(',')
  );
  return `\uFEFF${[header, ...lines].join('\r\n')}\r\n`;
}
