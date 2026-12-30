import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { env } from '../src/config/environment.js';
import User from '../src/models/User.js';
import Store from '../src/models/Store.js';
import Product from '../src/models/Product.js';
import Customer from '../src/models/Customer.js';
import Order from '../src/models/Order.js';
import Udhaar from '../src/models/Udhaar.js';
import SyncOperation from '../src/models/SyncOperation.js';
import { hashPassword } from '../src/services/authService.js';
import { buildWhatsAppUrl } from '../src/services/repeatPurchaseService.js';
import { logger } from '../src/utils/logger.js';

const STORE_ID = 'store_ankali_01';
const DAY_MS = 86400000;

function daysAgoDate(days) {
  return new Date(Date.now() - days * DAY_MS);
}

function daysFromNowIso(days) {
  const d = new Date(Date.now() + days * DAY_MS);
  return d.toISOString().slice(0, 10);
}

async function seed() {
  await connectDatabase(env.mongoUri);
  logger.info(`Seeding StoreSnap fixtures for ${STORE_ID}...`);

  await Promise.all([
    Product.deleteMany({ storeId: STORE_ID }),
    Customer.deleteMany({ storeId: STORE_ID }),
    Order.deleteMany({ storeId: STORE_ID }),
    Udhaar.deleteMany({ storeId: STORE_ID }),
    SyncOperation.deleteMany({ storeId: STORE_ID }),
  ]);

  const ownerEmail = 'owner@storesnap.in';
  let owner = await User.findOne({ email: ownerEmail });
  if (!owner) {
    owner = await User.create({
      name: 'Rajesh Patil',
      email: ownerEmail,
      phone: '9845012345',
      passwordHash: hashPassword('StoreSnap@2026'),
      role: 'owner',
      storeId: STORE_ID,
    });
  } else if (!owner.passwordHash?.startsWith('$2') || owner.storeId !== STORE_ID || owner.role !== 'owner') {
    owner.passwordHash = hashPassword('StoreSnap@2026');
    owner.storeId = STORE_ID;
    owner.role = 'owner';
    await owner.save();
  }

  await Store.findOneAndUpdate(
    { storeId: STORE_ID },
    {
      $set: {
        storeId: STORE_ID,
        name: 'Ankali Super Kirana',
        ownerName: 'Rajesh Patil',
        ownerId: String(owner._id),
        location: 'Main Bazar Road, Ankali, Karnataka',
        whatsappNumber: '9845012345',
        upiId: 'ankalikirana@upi',
        openingHours: '7:00 AM – 9:30 PM',
        tagline: 'Fresh daily essentials, fast delivery, trusted neighbourhood credit',
        defaultAttributionDays: 7,
      },
    },
    { upsert: true, new: true }
  );

  const products = [
    {
      productId: 'prod_amul_milk_1l',
      storeId: STORE_ID,
      name: 'Amul Taaza Milk 1L',
      category: 'Dairy',
      unit: 'pack',
      price: 56,
      stockQty: 14,
      lowStockThreshold: 6,
      expiryDate: daysFromNowIso(2),
      ocrConfidence: 0.94,
      expiryConfirmed: true,
      rawScanText: 'EXP ' + daysFromNowIso(2),
    },
    {
      productId: 'prod_nandini_curd_500',
      storeId: STORE_ID,
      name: 'Nandini Curd 500g',
      category: 'Dairy',
      unit: 'pack',
      price: 30,
      stockQty: 5,
      lowStockThreshold: 6,
      expiryDate: daysFromNowIso(-1),
      ocrConfidence: 0.91,
      expiryConfirmed: true,
      rawScanText: 'USE BY ' + daysFromNowIso(-1),
    },
    {
      productId: 'prod_bread_harvest',
      storeId: STORE_ID,
      name: 'Whole Wheat Bread 400g',
      category: 'Bakery',
      unit: 'loaf',
      price: 45,
      stockQty: 4,
      lowStockThreshold: 5,
      expiryDate: daysFromNowIso(4),
      ocrConfidence: 0.9,
      expiryConfirmed: true,
      rawScanText: 'BB ' + daysFromNowIso(4),
    },
    {
      productId: 'prod_goodday_200',
      storeId: STORE_ID,
      name: 'Britannia Good Day 200g',
      category: 'Snacks',
      unit: 'pack',
      price: 40,
      stockQty: 22,
      lowStockThreshold: 8,
      expiryDate: daysFromNowIso(11),
      ocrConfidence: 0.78,
      expiryConfirmed: true,
      rawScanText: 'BEST BEFORE ' + daysFromNowIso(11),
    },
    {
      productId: 'prod_maggi_4pk',
      storeId: STORE_ID,
      name: 'Maggi 2-Min Noodles 4-Pack',
      category: 'Instant Food',
      unit: 'pack',
      price: 58,
      stockQty: 18,
      lowStockThreshold: 6,
      expiryDate: daysFromNowIso(6),
      ocrConfidence: 0.93,
      expiryConfirmed: true,
      rawScanText: 'EXP ' + daysFromNowIso(6),
    },
    {
      productId: 'prod_aashirvaad_5kg',
      storeId: STORE_ID,
      name: 'Aashirvaad Atta 5kg',
      category: 'Staples',
      unit: 'bag',
      price: 245,
      stockQty: 12,
      lowStockThreshold: 4,
      expiryDate: daysFromNowIso(75),
      ocrConfidence: 0.94,
      expiryConfirmed: true,
      rawScanText: 'BEST BEFORE ' + daysFromNowIso(75),
    },
    {
      productId: 'prod_fortune_oil_1l',
      storeId: STORE_ID,
      name: 'Fortune Sunlite Oil 1L',
      category: 'Oil & Ghee',
      unit: 'pouch',
      price: 155,
      stockQty: 16,
      lowStockThreshold: 5,
      expiryDate: daysFromNowIso(120),
      ocrConfidence: 0.89,
      expiryConfirmed: true,
      rawScanText: 'BB ' + daysFromNowIso(120),
    },
    {
      productId: 'prod_tata_salt_1kg',
      storeId: STORE_ID,
      name: 'Tata Salt 1kg',
      category: 'Staples',
      unit: 'pack',
      price: 28,
      stockQty: 30,
      lowStockThreshold: 10,
      expiryDate: daysFromNowIso(300),
      ocrConfidence: 0.78,
      expiryConfirmed: true,
      rawScanText: 'EXP ' + daysFromNowIso(300),
    },
    {
      productId: 'prod_toor_dal_1kg',
      storeId: STORE_ID,
      name: 'Unpolished Toor Dal 1kg',
      category: 'Staples',
      unit: 'pack',
      price: 165,
      stockQty: 9,
      lowStockThreshold: 4,
      expiryDate: daysFromNowIso(95),
      ocrConfidence: 0.85,
      expiryConfirmed: true,
      rawScanText: 'BB ' + daysFromNowIso(95),
    },
    {
      productId: 'prod_bru_coffee_100g',
      storeId: STORE_ID,
      name: 'Bru Instant Coffee 100g',
      category: 'Beverages',
      unit: 'jar',
      price: 210,
      stockQty: 7,
      lowStockThreshold: 3,
      expiryDate: daysFromNowIso(13),
      ocrConfidence: 0.92,
      expiryConfirmed: true,
      rawScanText: 'EXP ' + daysFromNowIso(13),
    },
    {
      productId: 'prod_parleg_1kg',
      storeId: STORE_ID,
      name: 'Parle-G Gold 1kg',
      category: 'Snacks',
      unit: 'pack',
      price: 110,
      stockQty: 15,
      lowStockThreshold: 5,
      expiryDate: daysFromNowIso(45),
      ocrConfidence: 0.94,
      expiryConfirmed: true,
      rawScanText: 'BEST BEFORE ' + daysFromNowIso(45),
    },
    {
      productId: 'prod_surf_excel_1kg',
      storeId: STORE_ID,
      name: 'Surf Excel Quick Wash 1kg',
      category: 'Household',
      unit: 'pack',
      price: 148,
      stockQty: 11,
      lowStockThreshold: 4,
      expiryDate: daysFromNowIso(240),
      ocrConfidence: 0.78,
      expiryConfirmed: true,
      rawScanText: 'BB ' + daysFromNowIso(240),
    },
  ];
  await Product.insertMany(products);

  const nudgeMsgSunita = 'Namaste Sunita Patil! We missed you at Ankali Super Kirana. Restock Aashirvaad Atta 5kg today and enjoy ₹25 off.';
  const nudgeMsgKavita = 'Namaste Kavita Desai! Ready for your Fortune Sunlite Oil 1L & Toor Dal refill? Enjoy ₹20 off today.';
  const nudgeMsgMahesh = 'Namaste Mahesh Joshi! Your usual Amul Taaza Milk & bread combo is fresh in stock. Save ₹15 on reorder.';

  const customers = [
    {
      customerId: 'cust_sunita',
      storeId: STORE_ID,
      name: 'Sunita Patil',
      phone: '9845111001',
      usualItem: 'Aashirvaad Atta 5kg',
      notes: 'Weekly Saturday buyer',
      nudges: [
        {
          nudgeId: 'ndg_sunita_01',
          storeId: STORE_ID,
          customerId: 'cust_sunita',
          channel: 'WHATSAPP',
          offerAmount: 25,
          message: nudgeMsgSunita,
          waUrl: buildWhatsAppUrl('9845111001', nudgeMsgSunita),
          sentAt: daysAgoDate(4),
        },
      ],
    },
    {
      customerId: 'cust_ramesh',
      storeId: STORE_ID,
      name: 'Ramesh Kulkarni',
      phone: '9845111002',
      usualItem: 'Fortune Sunlite Oil 1L',
      notes: 'Prefers UPI assisted settlement',
      nudges: [],
    },
    {
      customerId: 'cust_kavita',
      storeId: STORE_ID,
      name: 'Kavita Desai',
      phone: '9845111003',
      usualItem: 'Unpolished Toor Dal 1kg',
      notes: 'Monthly staples bundle',
      nudges: [
        {
          nudgeId: 'ndg_kavita_01',
          storeId: STORE_ID,
          customerId: 'cust_kavita',
          channel: 'WHATSAPP',
          offerAmount: 20,
          message: nudgeMsgKavita,
          waUrl: buildWhatsAppUrl('9845111003', nudgeMsgKavita),
          sentAt: daysAgoDate(5),
        },
      ],
    },
    {
      customerId: 'cust_mahesh',
      storeId: STORE_ID,
      name: 'Mahesh Joshi',
      phone: '9845111004',
      usualItem: 'Amul Taaza Milk 1L',
      notes: 'Frequent dairy & snacks shopper',
      nudges: [
        {
          nudgeId: 'ndg_mahesh_old',
          storeId: STORE_ID,
          customerId: 'cust_mahesh',
          channel: 'WHATSAPP',
          offerAmount: 15,
          message: nudgeMsgMahesh,
          waUrl: buildWhatsAppUrl('9845111004', nudgeMsgMahesh),
          sentAt: daysAgoDate(12), // Older than 7-day window relative to order 2d ago -> Baseline
        },
      ],
    },
    {
      customerId: 'cust_rekha',
      storeId: STORE_ID,
      name: 'Rekha Chavan',
      phone: '9845111005',
      usualItem: 'Bru Instant Coffee 100g',
      notes: 'Regular udhaar customer',
      nudges: [],
    },
    {
      customerId: 'cust_vijay',
      storeId: STORE_ID,
      name: 'Vijay Pawar',
      phone: '9845111006',
      usualItem: 'Surf Excel Quick Wash 1kg',
      notes: 'Buys household supplies fortnightly',
      nudges: [],
    },
  ];
  await Customer.insertMany(customers);

  const orders = [
    // Sunita: 7-day cadence, nudged 4d ago, reordered 2d ago -> ATTRIBUTED
    {
      orderId: 'ord_1001',
      storeId: STORE_ID,
      customerId: 'cust_sunita',
      items: [{ productId: 'prod_aashirvaad_5kg', name: 'Aashirvaad Atta 5kg', qty: 1, price: 245 }],
      totalAmount: 245,
      paymentMode: 'UPI_ASSISTED',
      reconciliationStatus: 'CONFIRMED',
      upiRef: 'UTR4261901122',
      orderedAt: daysAgoDate(23),
    },
    {
      orderId: 'ord_1002',
      storeId: STORE_ID,
      customerId: 'cust_sunita',
      items: [
        { productId: 'prod_aashirvaad_5kg', name: 'Aashirvaad Atta 5kg', qty: 1, price: 245 },
        { productId: 'prod_tata_salt_1kg', name: 'Tata Salt 1kg', qty: 2, price: 28 },
      ],
      totalAmount: 301,
      paymentMode: 'CASH',
      reconciliationStatus: 'CONFIRMED',
      orderedAt: daysAgoDate(16),
    },
    {
      orderId: 'ord_1003',
      storeId: STORE_ID,
      customerId: 'cust_sunita',
      items: [
        { productId: 'prod_aashirvaad_5kg', name: 'Aashirvaad Atta 5kg', qty: 1, price: 245 },
        { productId: 'prod_fortune_oil_1l', name: 'Fortune Sunlite Oil 1L', qty: 1, price: 155 },
      ],
      totalAmount: 400,
      paymentMode: 'UPI_ASSISTED',
      reconciliationStatus: 'CONFIRMED',
      upiRef: 'UTR4262908841',
      orderedAt: daysAgoDate(2), // Inside 7d window after ndg_sunita_01 (4d ago)
    },

    // Ramesh: ~7-day cadence, last order 14d ago -> LAPSE RISK
    {
      orderId: 'ord_1004',
      storeId: STORE_ID,
      customerId: 'cust_ramesh',
      items: [{ productId: 'prod_fortune_oil_1l', name: 'Fortune Sunlite Oil 1L', qty: 2, price: 155 }],
      totalAmount: 310,
      paymentMode: 'UPI_ASSISTED',
      reconciliationStatus: 'CONFIRMED',
      upiRef: 'UTR4261442290',
      orderedAt: daysAgoDate(28),
    },
    {
      orderId: 'ord_1005',
      storeId: STORE_ID,
      customerId: 'cust_ramesh',
      items: [
        { productId: 'prod_fortune_oil_1l', name: 'Fortune Sunlite Oil 1L', qty: 1, price: 155 },
        { productId: 'prod_parleg_1kg', name: 'Parle-G Gold 1kg', qty: 1, price: 110 },
      ],
      totalAmount: 265,
      paymentMode: 'UDHAAR',
      reconciliationStatus: 'NOT_APPLICABLE',
      orderedAt: daysAgoDate(21),
    },
    {
      orderId: 'ord_1006',
      storeId: STORE_ID,
      customerId: 'cust_ramesh',
      items: [{ productId: 'prod_toor_dal_1kg', name: 'Unpolished Toor Dal 1kg', qty: 2, price: 165 }],
      totalAmount: 330,
      paymentMode: 'UPI_ASSISTED',
      reconciliationStatus: 'PENDING_MANUAL',
      orderedAt: daysAgoDate(14),
    },

    // Kavita: nudged 5d ago, reordered 1d ago -> ATTRIBUTED
    {
      orderId: 'ord_1007',
      storeId: STORE_ID,
      customerId: 'cust_kavita',
      items: [{ productId: 'prod_toor_dal_1kg', name: 'Unpolished Toor Dal 1kg', qty: 2, price: 165 }],
      totalAmount: 330,
      paymentMode: 'CASH',
      reconciliationStatus: 'CONFIRMED',
      orderedAt: daysAgoDate(24),
    },
    {
      orderId: 'ord_1008',
      storeId: STORE_ID,
      customerId: 'cust_kavita',
      items: [
        { productId: 'prod_toor_dal_1kg', name: 'Unpolished Toor Dal 1kg', qty: 1, price: 165 },
        { productId: 'prod_surf_excel_1kg', name: 'Surf Excel Quick Wash 1kg', qty: 1, price: 148 },
      ],
      totalAmount: 313,
      paymentMode: 'UPI_ASSISTED',
      reconciliationStatus: 'CONFIRMED',
      upiRef: 'UTR4261775512',
      orderedAt: daysAgoDate(12),
    },
    {
      orderId: 'ord_1009',
      storeId: STORE_ID,
      customerId: 'cust_kavita',
      items: [
        { productId: 'prod_toor_dal_1kg', name: 'Unpolished Toor Dal 1kg', qty: 1, price: 165 },
        { productId: 'prod_fortune_oil_1l', name: 'Fortune Sunlite Oil 1L', qty: 1, price: 155 },
      ],
      totalAmount: 320,
      paymentMode: 'UPI_ASSISTED',
      reconciliationStatus: 'CONFIRMED',
      upiRef: 'UTR4263009911',
      orderedAt: daysAgoDate(1), // Inside 7d window after ndg_kavita_01 (5d ago)
    },

    // Mahesh: ordered 2d ago, nudge was 12d ago (10 days delta > 7d window) -> BASELINE
    {
      orderId: 'ord_1010',
      storeId: STORE_ID,
      customerId: 'cust_mahesh',
      items: [
        { productId: 'prod_amul_milk_1l', name: 'Amul Taaza Milk 1L', qty: 2, price: 56 },
        { productId: 'prod_bread_harvest', name: 'Whole Wheat Bread 400g', qty: 1, price: 45 },
      ],
      totalAmount: 157,
      paymentMode: 'CASH',
      reconciliationStatus: 'CONFIRMED',
      orderedAt: daysAgoDate(20),
    },
    {
      orderId: 'ord_1011',
      storeId: STORE_ID,
      customerId: 'cust_mahesh',
      items: [
        { productId: 'prod_amul_milk_1l', name: 'Amul Taaza Milk 1L', qty: 3, price: 56 },
        { productId: 'prod_maggi_4pk', name: 'Maggi 2-Min Noodles 4-Pack', qty: 1, price: 58 },
      ],
      totalAmount: 226,
      paymentMode: 'UPI_ASSISTED',
      reconciliationStatus: 'CONFIRMED',
      upiRef: 'UTR4262811400',
      orderedAt: daysAgoDate(2),
    },

    // Rekha: ~8-day cadence, last order 15d ago -> LAPSE RISK
    {
      orderId: 'ord_1012',
      storeId: STORE_ID,
      customerId: 'cust_rekha',
      items: [{ productId: 'prod_bru_coffee_100g', name: 'Bru Instant Coffee 100g', qty: 1, price: 210 }],
      totalAmount: 210,
      paymentMode: 'UDHAAR',
      reconciliationStatus: 'NOT_APPLICABLE',
      orderedAt: daysAgoDate(31),
    },
    {
      orderId: 'ord_1013',
      storeId: STORE_ID,
      customerId: 'cust_rekha',
      items: [
        { productId: 'prod_bru_coffee_100g', name: 'Bru Instant Coffee 100g', qty: 1, price: 210 },
        { productId: 'prod_goodday_200', name: 'Britannia Good Day 200g', qty: 2, price: 40 },
      ],
      totalAmount: 290,
      paymentMode: 'UDHAAR',
      reconciliationStatus: 'NOT_APPLICABLE',
      orderedAt: daysAgoDate(23),
    },
    {
      orderId: 'ord_1014',
      storeId: STORE_ID,
      customerId: 'cust_rekha',
      items: [{ productId: 'prod_parleg_1kg', name: 'Parle-G Gold 1kg', qty: 2, price: 110 }],
      totalAmount: 220,
      paymentMode: 'CASH',
      reconciliationStatus: 'CONFIRMED',
      orderedAt: daysAgoDate(15),
    },

    // Vijay: ~10-day cadence, last order 18d ago -> LAPSE RISK
    {
      orderId: 'ord_1015',
      storeId: STORE_ID,
      customerId: 'cust_vijay',
      items: [{ productId: 'prod_surf_excel_1kg', name: 'Surf Excel Quick Wash 1kg', qty: 2, price: 148 }],
      totalAmount: 296,
      paymentMode: 'CASH',
      reconciliationStatus: 'CONFIRMED',
      orderedAt: daysAgoDate(38),
    },
    {
      orderId: 'ord_1016',
      storeId: STORE_ID,
      customerId: 'cust_vijay',
      items: [
        { productId: 'prod_surf_excel_1kg', name: 'Surf Excel Quick Wash 1kg', qty: 1, price: 148 },
        { productId: 'prod_tata_salt_1kg', name: 'Tata Salt 1kg', qty: 2, price: 28 },
      ],
      totalAmount: 204,
      paymentMode: 'UPI_ASSISTED',
      reconciliationStatus: 'CONFIRMED',
      upiRef: 'UTR4261113301',
      orderedAt: daysAgoDate(28),
    },
    {
      orderId: 'ord_1017',
      storeId: STORE_ID,
      customerId: 'cust_vijay',
      items: [
        { productId: 'prod_aashirvaad_5kg', name: 'Aashirvaad Atta 5kg', qty: 1, price: 245 },
        { productId: 'prod_surf_excel_1kg', name: 'Surf Excel Quick Wash 1kg', qty: 1, price: 148 },
      ],
      totalAmount: 393,
      paymentMode: 'UDHAAR',
      reconciliationStatus: 'NOT_APPLICABLE',
      orderedAt: daysAgoDate(18),
    },
  ];
  await Order.insertMany(orders);

  const udhaarEntries = [
    {
      udhaarId: 'udh_2001',
      storeId: STORE_ID,
      customerId: 'cust_rekha',
      amount: 290,
      daysOverdue: 9,
      dueDate: daysAgoDate(9),
      note: 'Bru Coffee + Good Day pack',
      status: 'PENDING',
    },
    {
      udhaarId: 'udh_2002',
      storeId: STORE_ID,
      customerId: 'cust_vijay',
      amount: 393,
      daysOverdue: 6,
      dueDate: daysAgoDate(6),
      note: 'Monthly atta & detergent credit',
      status: 'PENDING',
    },
    {
      udhaarId: 'udh_2003',
      storeId: STORE_ID,
      customerId: 'cust_ramesh',
      amount: 265,
      daysOverdue: 12,
      dueDate: daysAgoDate(12),
      note: 'Fortune Oil + Parle-G credit',
      status: 'PENDING',
    },
    {
      udhaarId: 'udh_2004',
      storeId: STORE_ID,
      customerId: 'cust_sunita',
      amount: 245,
      daysOverdue: 0,
      dueDate: daysAgoDate(16),
      note: 'Aashirvaad Atta weekly tab',
      status: 'SETTLED_ASSISTED_UPI',
      upiRef: 'UTR4261909920',
      settledAt: daysAgoDate(14),
    },
    {
      udhaarId: 'udh_2005',
      storeId: STORE_ID,
      customerId: 'cust_kavita',
      amount: 313,
      daysOverdue: 0,
      dueDate: daysAgoDate(12),
      note: 'Dal & Surf Excel refill',
      status: 'SETTLED_ASSISTED_UPI',
      upiRef: 'UTR4261775512',
      settledAt: daysAgoDate(10),
    },
  ];
  await Udhaar.insertMany(udhaarEntries);

  await SyncOperation.insertMany([
    {
      client_op_id: 'seed-op-0001-product-milk',
      storeId: STORE_ID,
      entity: 'product',
      action: 'UPSERT',
      payload: { productId: 'prod_amul_milk_1l', stockQty: 14 },
      clientTs: daysAgoDate(2),
      status: 'APPLIED',
    },
    {
      client_op_id: 'seed-op-0002-udhaar-settle',
      storeId: STORE_ID,
      entity: 'udhaar',
      action: 'SETTLE',
      payload: { udhaarId: 'udh_2005', upiRef: 'UTR4261775512' },
      clientTs: daysAgoDate(10),
      status: 'APPLIED',
    },
  ]);

  logger.info(
    `Seed complete: ${products.length} products, ${customers.length} customers, ${orders.length} orders, ${udhaarEntries.length} udhaar entries.`
  );
  logger.info('Demo login -> email: owner@storesnap.in | password: StoreSnap@2026');
}

seed()
  .catch((err) => {
    logger.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase().catch(() => {});
  });
