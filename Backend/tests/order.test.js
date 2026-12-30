import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { Socket } from 'node:net';
import app from '../src/app.js';
import { pushOperations } from '../src/services/syncService.js';
import {
  DAY_MS,
  scoreLapseRisk,
  calculateAttribution,
  buildRetentionSummary,
} from '../src/services/repeatPurchaseService.js';
import { buildUpiDeepLink, verifyPaymentWebhookSignature } from '../src/utils/payments.js';
import { validateOrder } from '../src/validators/orderValidator.js';
import { generateAccessToken } from '../src/utils/generateToken.js';
import { computeUdhaarLedger } from '../src/services/udhaarService.js';
import { sanitizePublicStore, sanitizePublicProduct } from '../src/controllers/storeController.js';
import {
  validateMongoUri,
  redactMongoUri,
  describeMongoConnectionError,
} from '../src/config/database.js';

function createInMemorySyncAdapter() {
  const ops = new Map();
  const stock = new Map([['prod_milk', 20]]);
  const orders = new Map();
  const udhaar = new Map([['udh_1', { status: 'PENDING', settleCalls: 0, upiRef: '' }]]);
  const conflicts = [];

  return {
    stock,
    orders,
    udhaar,
    ops,
    conflicts,
    async runInTransaction(fn) {
      // Snapshot-based mock transaction so thrown errors roll back state atomically.
      const stockSnap = new Map(stock);
      const opsSnap = new Map(ops);
      try {
        return await fn({ tx: true });
      } catch (err) {
        stock.clear();
        for (const [k, v] of stockSnap) stock.set(k, v);
        ops.clear();
        for (const [k, v] of opsSnap) ops.set(k, v);
        throw err;
      }
    },
    async findOp(clientOpId) {
      return ops.get(clientOpId) || null;
    },
    async saveOp(doc) {
      if (ops.has(doc.client_op_id)) {
        const dup = new Error('E11000 duplicate key');
        dup.code = 11000;
        throw dup;
      }
      ops.set(doc.client_op_id, doc);
    },
    async markOpConflict(clientOpId, msg) {
      conflicts.push({ clientOpId, msg });
    },
    async applyDomainMutation(_storeId, op) {
      if (op.entity === 'product' && op.action === 'ADJUST_STOCK') {
        const current = stock.get(op.payload.productId) ?? 0;
        if (current + Number(op.payload.delta) < 0) {
          throw new Error('Insufficient stock');
        }
        stock.set(op.payload.productId, current + Number(op.payload.delta));
      }
      if (op.entity === 'order' && op.action === 'CREATE') {
        if (orders.has(op.payload.orderId)) throw new Error('Order duplicate');
        orders.set(op.payload.orderId, op.payload);
      }
      if (op.entity === 'udhaar' && op.action === 'SETTLE') {
        const entry = udhaar.get(op.payload.udhaarId);
        if (entry) {
          entry.status = 'SETTLED_ASSISTED_UPI';
          entry.upiRef = op.payload.upiRef;
          entry.settleCalls += 1;
        }
      }
    },
  };
}

function invokeApp({ method = 'GET', url = '/', headers = {}, rawBody = '' }) {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.httpVersion = '1.1';
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;

    const normalizedHeaders = {};
    for (const [k, v] of Object.entries(headers)) normalizedHeaders[k.toLowerCase()] = String(v);
    const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody || '', 'utf8');
    if (bodyBuf.length > 0 && !normalizedHeaders['content-length']) {
      normalizedHeaders['content-length'] = String(bodyBuf.length);
    }
    req.headers = normalizedHeaders;

    const res = new http.ServerResponse(req);
    const chunks = [];
    let resolved = false;

    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      if (typeof cb === 'function') cb();
      return true;
    };
    res.end = (chunk, encoding, cb) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      }
      const text = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      if (typeof chunk === 'function') chunk();
      else if (typeof cb === 'function') cb();
      if (!resolved) {
        resolved = true;
        resolve({ status: res.statusCode, text, json, headers: res.getHeaders() });
      }
      return res;
    };

    try {
      app.handle(req, res, (err) => {
        if (err && !resolved) {
          resolved = true;
          reject(err);
        }
      });
      if (bodyBuf.length > 0) req.push(bodyBuf);
      req.push(null);
    } catch (err) {
      if (!resolved) {
        resolved = true;
        reject(err);
      }
    }
  });
}

test('pushOperations deduplicates by client_op_id and rolls back transactional conflicts', async () => {
  const adapter = createInMemorySyncAdapter();
  const opStock = {
    client_op_id: 'op-uuid-stock-001',
    entity: 'product',
    action: 'ADJUST_STOCK',
    payload: { productId: 'prod_milk', delta: -3 },
  };
  const opSettle = {
    client_op_id: 'op-uuid-udh-001',
    entity: 'udhaar',
    action: 'SETTLE',
    payload: { udhaarId: 'udh_1', upiRef: 'UTR123456' },
  };
  const opOversell = {
    client_op_id: 'op-uuid-oversell',
    entity: 'product',
    action: 'ADJUST_STOCK',
    payload: { productId: 'prod_milk', delta: -99 },
  };

  const first = await pushOperations('store_ankali_01', [opStock, opSettle, opOversell], adapter);
  assert.deepEqual(first.map((r) => r.status), ['APPLIED', 'APPLIED', 'CONFLICT']);
  assert.equal(adapter.stock.get('prod_milk'), 17); // rolled back -99 cleanly!
  assert.equal(adapter.ops.has('op-uuid-oversell'), false); // rolled back SyncOperation!
  assert.equal(adapter.udhaar.get('udh_1').settleCalls, 1);

  const retry = await pushOperations('store_ankali_01', [opStock, opSettle], adapter);
  assert.deepEqual(retry.map((r) => r.status), ['ACK_DUPLICATE', 'ACK_DUPLICATE']);
  assert.equal(adapter.stock.get('prod_milk'), 17);
  assert.equal(adapter.udhaar.get('udh_1').settleCalls, 1);
});

test('pushOperations handles concurrent 11000 duplicate-key races with ACK_DUPLICATE', async () => {
  let mutations = 0;
  const raceAdapter = {
    async findOp() {
      return null;
    },
    async saveOp() {
      const err = new Error('E11000 duplicate key');
      err.code = 11000;
      throw err;
    },
    async applyDomainMutation() {
      mutations += 1;
    },
  };
  const out = await pushOperations(
    'store_ankali_01',
    [{ client_op_id: 'race-01', entity: 'product', action: 'ADJUST_STOCK', payload: {} }],
    raceAdapter
  );
  assert.equal(out[0].status, 'ACK_DUPLICATE');
  assert.equal(mutations, 0);
});

test('UPI deep-link builder and HMAC-SHA256 webhook signature verifier work accurately', () => {
  const link = buildUpiDeepLink({
    upiId: 'ankalikirana@upi',
    payeeName: 'Ankali Super Kirana',
    amount: 245.5,
    txnRef: 'ORD1001',
  });
  assert.ok(link.startsWith('upi://pay?'));
  assert.ok(link.includes('pa=ankalikirana%40upi'));
  assert.ok(link.includes('am=245.50'));
  assert.ok(link.includes('tr=ORD1001'));

  const payload = JSON.stringify({ orderId: 'ord_1', amount: 24550 });
  const secret = 'test_webhook_secret';
  const validSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  assert.equal(verifyPaymentWebhookSignature(payload, validSig, secret), true);
  assert.equal(verifyPaymentWebhookSignature(payload, 'deadbeef', secret), false);
  assert.equal(verifyPaymentWebhookSignature(payload, validSig, ''), false);
});

test('calculateAttribution and scoreLapseRisk enforce strict boundaries', () => {
  const sentAtMs = Date.UTC(2026, 11, 10, 10, 0, 0);
  const nudges = [{ nudgeId: 'n1', customerId: 'c1', sentAt: new Date(sentAtMs).toISOString() }];
  const orders = [
    { orderId: 'o_before', customerId: 'c1', totalAmount: 100, orderedAt: new Date(sentAtMs - 1).toISOString() },
    { orderId: 'o_start', customerId: 'c1', totalAmount: 200, orderedAt: new Date(sentAtMs).toISOString() },
    { orderId: 'o_end', customerId: 'c1', totalAmount: 150, orderedAt: new Date(sentAtMs + 7 * DAY_MS).toISOString() },
    { orderId: 'o_after', customerId: 'c1', totalAmount: 400, orderedAt: new Date(sentAtMs + 7 * DAY_MS + 1).toISOString() },
    { orderId: 'o_other', customerId: 'c2', totalAmount: 250, orderedAt: new Date(sentAtMs + DAY_MS).toISOString() },
  ];

  const attr = calculateAttribution(orders, nudges, 7);
  assert.equal(attr.attributedRetainedRevenue, 350);
  assert.equal(attr.baselineRevenue, 750);
  assert.deepEqual([...attr.attributedOrderIds].sort(), ['o_end', 'o_start']);

  const summary = buildRetentionSummary({
    customers: [{ customerId: 'c1', name: 'Sunita', phone: '9845111001', nudges }],
    orders,
    windowDays: 7,
    referenceDate: new Date(sentAtMs + 20 * DAY_MS),
  });
  assert.equal(summary.nudgesSent, 1);

  const scored = scoreLapseRisk(
    [{ customerId: 'c1', name: 'A', phone: '9845000001' }],
    [
      { orderId: '1', customerId: 'c1', totalAmount: 100, orderedAt: '2026-12-11T00:00:00Z' },
      { orderId: '2', customerId: 'c1', totalAmount: 100, orderedAt: '2026-12-19T00:00:00Z' },
    ],
    1.25,
    new Date('2026-12-29T00:00:00Z')
  );
  assert.equal(scored[0].isLapseRisk, false);
  assert.equal(validateOrder({ customerId: 'c1', totalAmount: 50, orderedAt: 'bad' }), 'orderedAt must be a valid ISO date');
});

test('Express app mounts all 10 routers, enforces RBAC, helmet headers, CORS, and returns 503 for unconfigured webhook', async () => {
  const mounted = app._router.stack.filter((layer) => layer.name === 'router');
  assert.equal(mounted.length, 10);

  const health = await invokeApp({ method: 'GET', url: '/api/health' });
  assert.equal(health.status, 200);
  assert.equal(health.json.version, '2.0.0');
  assert.ok(health.headers['x-request-id']);
  assert.ok(health.headers['x-content-type-options']);

  const webhook = await invokeApp({
    method: 'POST',
    url: '/api/payments/webhook',
    headers: { 'Content-Type': 'application/json' },
    rawBody: '{}',
  });
  assert.equal(webhook.status, 503);

  const staffToken = generateAccessToken({ id: 'u2', storeId: 'store_ankali_01', role: 'staff' });
  const staffDelete = await invokeApp({
    method: 'DELETE',
    url: '/api/products/prod_1?storeId=store_ankali_01',
    headers: { Authorization: `Bearer ${staffToken}` },
  });
  assert.equal(staffDelete.status, 403);

  const crossTenant = await invokeApp({
    method: 'GET',
    url: '/api/products?storeId=store_other_99',
    headers: { Authorization: `Bearer ${staffToken}` },
  });
  assert.equal(crossTenant.status, 403);

  const blockedCors = await invokeApp({
    method: 'GET',
    url: '/api/health',
    headers: { Origin: 'https://evil.example.com' },
  });
  assert.equal(blockedCors.status, 403);

  const badPush = await invokeApp({
    method: 'POST',
    url: '/api/sync/push',
    headers: { 'Content-Type': 'application/json' },
    rawBody: JSON.stringify({ storeId: 'store_ankali_01', ops: 'oops' }),
  });
  assert.equal(badPush.status, 400);

  const badJson = await invokeApp({
    method: 'POST',
    url: '/api/sync/push',
    headers: { 'Content-Type': 'application/json' },
    rawBody: '{broken',
  });
  assert.equal(badJson.status, 400);

  const ownerToken = generateAccessToken({ id: 'u1', storeId: 'store_ankali_01', role: 'owner' });
  const badStoreType = await invokeApp({
    method: 'PUT',
    url: '/api/store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
    rawBody: JSON.stringify({ storeId: 'store_ankali_01', storeType: 'invalid_type' }),
  });
  assert.equal(badStoreType.status, 400);

  const badGstin = await invokeApp({
    method: 'PUT',
    url: '/api/store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
    rawBody: JSON.stringify({ storeId: 'store_ankali_01', gstin: 'SHORT' }),
  });
  assert.equal(badGstin.status, 400);

  const badForgot = await invokeApp({
    method: 'POST',
    url: '/api/auth/forgot-password',
    headers: { 'Content-Type': 'application/json' },
    rawBody: JSON.stringify({ identifier: 'not-email-or-phone' }),
  });
  assert.equal(badForgot.status, 400);

  const badReset = await invokeApp({
    method: 'POST',
    url: '/api/auth/reset-password',
    headers: { 'Content-Type': 'application/json' },
    rawBody: JSON.stringify({ token: 'short', password: 'password123' }),
  });
  assert.equal(badReset.status, 400);

  const badOrderStatus = await invokeApp({
    method: 'PATCH',
    url: '/api/orders/ord_1/status',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
    rawBody: JSON.stringify({ storeId: 'store_ankali_01', orderStatus: 'FLYING' }),
  });
  assert.equal(badOrderStatus.status, 400);

  const badUdhaarPay = await invokeApp({
    method: 'POST',
    url: '/api/udhaar/udh_1/payments',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
    rawBody: JSON.stringify({ storeId: 'store_ankali_01', amount: -50, method: 'CASH' }),
  });
  assert.equal(badUdhaarPay.status, 400);

  const badUdhaarUtr = await invokeApp({
    method: 'POST',
    url: '/api/udhaar/udh_1/payments',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
    rawBody: JSON.stringify({ storeId: 'store_ankali_01', amount: 100, method: 'UPI_ASSISTED', upiRef: '' }),
  });
  assert.equal(badUdhaarUtr.status, 400);

  const badPhotoExt = await invokeApp({
    method: 'GET',
    url: '/api/products/photo/store_ankali_01/evil.svg',
  });
  assert.equal(badPhotoExt.status, 400);

  const badPhotoTraversal = await invokeApp({
    method: 'GET',
    url: '/api/products/photo/store_ankali_01/..%2Fsecret.jpg',
  });
  assert.equal(badPhotoTraversal.status, 400);

  const badPublicStoreId = await invokeApp({
    method: 'GET',
    url: '/api/store/public/x',
  });
  assert.equal(badPublicStoreId.status, 400);

  const badLogoUrl = await invokeApp({
    method: 'PUT',
    url: '/api/store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
    rawBody: JSON.stringify({ storeId: 'store_ankali_01', logoUrl: 'javascript:alert(1)' }),
  });
  assert.equal(badLogoUrl.status, 400);

  const badLogoKey = await invokeApp({
    method: 'PUT',
    url: '/api/store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
    rawBody: JSON.stringify({ storeId: 'store_ankali_01', logoStorageKey: '../evil.png' }),
  });
  assert.equal(badLogoKey.status, 400);

  const badLogoExt = await invokeApp({
    method: 'GET',
    url: '/api/store/logo/store_ankali_01/evil.svg',
  });
  assert.equal(badLogoExt.status, 400);

  const badLogoTraversal = await invokeApp({
    method: 'GET',
    url: '/api/store/logo/store_ankali_01/..%2Fsecret.png',
  });
  assert.equal(badLogoTraversal.status, 400);

  const trackMissingPhone = await invokeApp({
    method: 'GET',
    url: '/api/store/public/store_ankali_01/orders/ord_123',
  });
  assert.equal(trackMissingPhone.status, 400);

  const trackBadPhone = await invokeApp({
    method: 'GET',
    url: '/api/store/public/store_ankali_01/orders/ord_123?phone=123',
  });
  assert.equal(trackBadPhone.status, 400);
});

test('computeUdhaarLedger calculates partial repayments, final settlement, and legacy rows accurately', () => {
  const open = computeUdhaarLedger({ amount: 500, status: 'PENDING', payments: [] });
  assert.equal(open.paidAmount, 0);
  assert.equal(open.balanceAmount, 500);
  assert.equal(open.status, 'PENDING');

  const partial = computeUdhaarLedger({
    amount: 500,
    status: 'PENDING',
    payments: [{ paymentId: 'p1', amount: 200, method: 'CASH' }],
  });
  assert.equal(partial.paidAmount, 200);
  assert.equal(partial.balanceAmount, 300);
  assert.equal(partial.status, 'PARTIAL');

  const closedCash = computeUdhaarLedger({
    amount: 500,
    status: 'PARTIAL',
    payments: [
      { paymentId: 'p1', amount: 200, method: 'UPI_ASSISTED' },
      { paymentId: 'p2', amount: 300, method: 'CASH' },
    ],
  });
  assert.equal(closedCash.paidAmount, 500);
  assert.equal(closedCash.balanceAmount, 0);
  assert.equal(closedCash.status, 'SETTLED_CASH');

  const legacy = computeUdhaarLedger({ amount: 350, status: 'SETTLED_ASSISTED_UPI', payments: [] });
  assert.equal(legacy.paidAmount, 350);
  assert.equal(legacy.balanceAmount, 0);
  assert.equal(legacy.status, 'SETTLED_ASSISTED_UPI');
});

test('public storefront sanitizers strip private store and internal product fields', () => {
  const safeStore = sanitizePublicStore(
    {
      storeId: 'store_demo_01',
      name: 'Neighbourhood Mart',
      ownerName: 'Private Owner',
      ownerId: 'mongo-id-123',
      gstin: '29ABCDE1234F1Z5',
      location: 'Main Road',
      whatsappNumber: '+919845012345',
      upiId: 'mart@upi',
      logoUrl: '/api/store/logo/store_demo_01/logo.png',
      storeType: 'kirana',
    },
    'store_demo_01'
  );
  assert.equal(safeStore.ownerId, undefined);
  assert.equal(safeStore.ownerName, undefined);
  assert.equal(safeStore.gstin, undefined);
  assert.equal(safeStore.name, 'Neighbourhood Mart');
  assert.equal(safeStore.logoUrl, '/api/store/logo/store_demo_01/logo.png');
  assert.equal(safeStore.paymentMode, 'Assisted UPI reconciliation');

  const safeProd = sanitizePublicProduct({
    productId: 'prod_1',
    name: 'Milk',
    price: 56,
    stockQty: 0,
    rawScanText: 'OCR internal text',
    photoStorageKey: 'store_demo_01/secret.jpg',
    imageUrl: '/api/products/photo/store_demo_01/pack.jpg',
  });
  assert.equal(safeProd.rawScanText, undefined);
  assert.equal(safeProd.photoStorageKey, undefined);
  assert.equal(safeProd.inStock, false);
  assert.equal(safeProd.imageUrl, '/api/products/photo/store_demo_01/pack.jpg');
});

test('repeatPurchaseService excludes CANCELLED orders from sales, attribution, and lapse scoring', () => {
  const sentAtMs = Date.UTC(2026, 11, 10, 10, 0, 0);
  const nudges = [{ nudgeId: 'n1', customerId: 'c1', sentAt: new Date(sentAtMs).toISOString() }];
  const orders = [
    { orderId: 'o_live', customerId: 'c1', totalAmount: 200, orderStatus: 'COMPLETED', orderedAt: new Date(sentAtMs + 3600000).toISOString() },
    { orderId: 'o_cancelled', customerId: 'c1', totalAmount: 900, orderStatus: 'CANCELLED', orderedAt: new Date(sentAtMs + 7200000).toISOString() },
  ];
  const attr = calculateAttribution(orders, nudges, 7);
  assert.equal(attr.attributedRetainedRevenue, 200);
  assert.equal(attr.totalRevenue, 200);
  assert.deepEqual(attr.attributedOrderIds, ['o_live']);

  const [cust] = scoreLapseRisk([{ customerId: 'c1', name: 'Ravi', phone: '9845000002' }], orders, 1.25, new Date(sentAtMs + 2 * DAY_MS));
  assert.equal(cust.orderCount, 1);
  assert.equal(cust.totalSpend, 200);
  assert.equal(cust.isRepeatBuyer, false);

  const summary = buildRetentionSummary({
    customers: [
      { customerId: 'c_zero', name: 'New User', phone: '9845000003' },
      { customerId: 'c_repeat', name: 'Loyal Buyer', phone: '9845000004' },
    ],
    orders: [
      { orderId: 'o1', customerId: 'c_repeat', totalAmount: 100, orderStatus: 'COMPLETED', orderedAt: '2026-12-01T00:00:00Z' },
      { orderId: 'o2', customerId: 'c_repeat', totalAmount: 150, orderStatus: 'COMPLETED', orderedAt: '2026-12-10T00:00:00Z' },
    ],
    referenceDate: new Date('2026-12-20T00:00:00Z'),
  });
  assert.equal(summary.repeatBuyerCount, 1);
  const zeroBuyer = summary.customers.find((c) => c.customerId === 'c_zero');
  assert.equal(zeroBuyer.isRepeatBuyer, false);
  assert.equal(zeroBuyer.isLapseRisk, false);
});

test('database helpers validate MONGO_URI, catch placeholders, and redact credentials', () => {
  assert.match(validateMongoUri(''), /missing/i);
  assert.match(validateMongoUri('https://example.com/db'), /mongodb:\/\//i);
  assert.match(validateMongoUri('mongodb+srv://user:pass@YOUR_CLUSTER/storesnap'), /placeholder/i);
  assert.match(validateMongoUri('mongodb+srv://user:p@ss@cluster0.abcde.mongodb.net/storesnap'), /unencoded/i);
  assert.equal(validateMongoUri('mongodb://127.0.0.1:27017/storesnap'), null);
  assert.equal(validateMongoUri('mongodb+srv://user:encoded%40pass@storesnap.abcde.mongodb.net/storesnap'), null);

  assert.equal(
    redactMongoUri('Failed mongodb+srv://alice:s3cr3t@storesnap.abcde.mongodb.net/storesnap'),
    'Failed mongodb+srv://<REDACTED>@storesnap.abcde.mongodb.net/storesnap'
  );
  assert.match(describeMongoConnectionError(new Error('Server selection timed out after 10000 ms')), /allowlist/i);
  assert.match(describeMongoConnectionError(new Error('bad auth : authentication failed')), /Authentication failed/i);
  assert.match(describeMongoConnectionError(new Error('connect ECONNREFUSED 127.0.0.1:27017')), /refused/i);
});
