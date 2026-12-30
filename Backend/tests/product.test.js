import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseExpiryFromText,
  daysUntil,
  getExpiryStatus,
} from '../../Frontend/src/utils/dateUtils.js';
import { parseVoiceProductTranscript } from '../../Frontend/src/utils/voiceParser.js';
import { parseLabelMetadata } from '../../Frontend/src/utils/labelParser.js';
import { validateProduct, validateProductUpdate } from '../src/validators/productValidator.js';
import { validateUploadMetadata } from '../src/middleware/validateMiddleware.js';
import { sniffImageMagicBytes } from '../src/utils/magicBytes.js';
import { toCsv } from '../src/utils/csv.js';
import { filterExpiringProducts } from '../src/services/expiryService.js';

test('parseExpiryFromText parses labeled DD/MM/YYYY, DD-MM-YY, YYYY-MM-DD, and text months', () => {
  assert.equal(parseExpiryFromText('MFG 01/01/2026 EXP 15/08/2027 MRP Rs 56').expiryDate, '2027-08-15');
  assert.equal(parseExpiryFromText('BB: 05-03-27').expiryDate, '2027-03-05');
  assert.equal(parseExpiryFromText('BEST BEFORE 2027-02-14').expiryDate, '2027-02-14');
  assert.equal(parseExpiryFromText('USE BY 18 JAN 2027').expiryDate, '2027-01-18');
});

test('parseExpiryFromText resolves MM/YY including leap years and rejects invalid dates', () => {
  assert.equal(parseExpiryFromText('EXP 02/28').expiryDate, '2028-02-29');
  assert.equal(parseExpiryFromText('BB 02/2027').expiryDate, '2027-02-28');
  assert.equal(parseExpiryFromText('BEST BEFORE 04/27').expiryDate, '2027-04-30');
  assert.equal(parseExpiryFromText('BEST BEFORE 12/2027').expiryDate, '2027-12-31');
  assert.equal(parseExpiryFromText('BB 03/27').expiryDate, '2027-03-31');
  assert.equal(parseExpiryFromText('EXP 31/02/2027').expiryDate, '');
  assert.equal(parseExpiryFromText('EXP 29/02/2027').expiryDate, '');
  assert.equal(parseExpiryFromText('BB 13/27').expiryDate, '');
  assert.equal(parseExpiryFromText('').expiryDate, '');
});

test('parseVoiceProductTranscript extracts name, price, and stockQty', () => {
  assert.deepEqual(parseVoiceProductTranscript('Amul milk 56 rupees 10 packs'), {
    name: 'Amul milk',
    price: '56',
    stockQty: '10',
  });
  assert.deepEqual(parseVoiceProductTranscript('Fortune oil price 155 qty 8'), {
    name: 'Fortune oil',
    price: '155',
    stockQty: '8',
  });
  assert.deepEqual(parseVoiceProductTranscript('12 packs rs 40 biscuit'), {
    name: 'biscuit',
    price: '40',
    stockQty: '12',
  });
});

test('daysUntil, getExpiryStatus, and filterExpiringProducts compute urgency accurately', () => {
  const ref = new Date('2026-12-29T10:00:00Z');
  assert.equal(daysUntil('2026-12-28', ref), -1);
  assert.equal(daysUntil('2026-12-29', ref), 0);
  assert.equal(daysUntil('2027-01-05', ref), 7);

  assert.equal(getExpiryStatus('2026-12-28', ref), 'EXPIRED');
  assert.equal(getExpiryStatus('2026-12-31', ref), 'CRITICAL');
  assert.equal(getExpiryStatus('2027-01-04', ref), 'URGENT');
  assert.equal(getExpiryStatus('2027-01-10', ref), 'SOON');
  assert.equal(getExpiryStatus('2027-02-20', ref), 'OK');

  const expiring = filterExpiringProducts(
    [
      { productId: 'p1', name: 'Curd', price: 30, expiryDate: '2026-12-28' },
      { productId: 'p2', name: 'Milk', price: 56, expiryDate: '2027-01-02' },
      { productId: 'p3', name: 'Atta', price: 245, expiryDate: '2027-03-01' },
      { productId: 'p4', name: 'Deleted Milk', price: 50, expiryDate: '2026-12-30', isDeleted: true },
    ],
    14,
    ref
  );
  assert.deepEqual(expiring.map((p) => p.productId), ['p1', 'p2']);
  assert.equal(expiring[1].suggestedDiscountPct, 20);
  assert.equal(expiring[1].clearancePrice, 45);
});

test('validateProduct, validateUploadMetadata, and magic-byte sniffing reject spoofed files', () => {
  assert.match(validateProduct({ name: '', price: 10 }), /name/);
  assert.match(validateProduct({ name: 'Salt', price: 28, expiryDate: '2027-02-29' }), /calendar/);
  assert.equal(validateProduct({ name: 'Salt', price: 28, stockQty: 10, expiryDate: '2028-02-29' }), null);
  assert.match(validateProduct({ name: 'Salt', price: 28, imageUrl: 'javascript:alert(1)' }), /imageUrl/);
  assert.match(validateProduct({ name: 'Salt', price: 28, photoStorageKey: '../secret.jpg' }), /photoStorageKey/);
  assert.equal(
    validateProduct({ name: 'Salt', price: 28, imageUrl: '/api/products/photo/store_01/pack.jpg' }),
    null
  );
  assert.match(validateProductUpdate({ price: -5 }), /price/);

  assert.equal(
    validateUploadMetadata({ filename: 'pack_01.jpg', mimeType: 'image/jpeg', sizeBytes: 50000 }),
    null
  );
  assert.match(
    validateUploadMetadata({ filename: '../../evil.jpg', mimeType: 'image/jpeg', sizeBytes: 1000 }),
    /path/
  );
  assert.match(
    validateUploadMetadata({ filename: 'xss.svg', mimeType: 'image/svg+xml', sizeBytes: 1000 }),
    /extension/
  );

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const htmlSpoof = Buffer.from('<html><script>alert(1)</script></html>');

  assert.equal(sniffImageMagicBytes(jpeg)?.mimeType, 'image/jpeg');
  assert.equal(sniffImageMagicBytes(png)?.mimeType, 'image/png');
  assert.equal(sniffImageMagicBytes(htmlSpoof), null);
});

test('parseLabelMetadata extracts only readable fields and never invents missing values', () => {
  const rich = parseLabelMetadata('Amul Taaza Toned Milk\nNET WT 500 ml\nMFG 10/12/2026\nEXP 15/08/2027');
  assert.equal(rich.brand, 'Amul');
  assert.equal(rich.netQuantity, '500 ml');
  assert.equal(rich.mfgDate, '10/12/2026');
  assert.equal(rich.expiryDate, '2027-08-15');
  assert.ok(rich.productName.includes('Amul'));
  assert.ok(rich.extractedFields.includes('Expiry date'));

  const minimal = parseLabelMetadata('BB 03/27');
  assert.equal(minimal.expiryDate, '2027-03-31');
  assert.equal(minimal.brand, '');
  assert.equal(minimal.netQuantity, '');
  assert.equal(minimal.mfgDate, '');
  assert.deepEqual(minimal.extractedFields, ['Expiry date']);
});

test('toCsv neutralizes formula injection and escapes quotes', () => {
  const csv = toCsv(
    [{ name: '=CMD("calc")', note: 'Milk, "Fresh"' }],
    [
      { key: 'name', label: 'Name' },
      { key: 'note', label: 'Note' },
    ]
  );
  assert.ok(csv.includes("'=CMD(\"calc\")") || csv.includes("\"'=CMD(\"\"calc\"\")\""));
  assert.ok(csv.includes('"Milk, ""Fresh"""'));
});
