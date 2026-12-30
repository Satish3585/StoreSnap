import crypto from 'node:crypto';
import Customer from '../models/Customer.js';
import Order from '../models/Order.js';
import Udhaar from '../models/Udhaar.js';
import ApiError from '../utils/ApiError.js';
import { assertValidStoreId } from '../middleware/validateMiddleware.js';
import { computeUdhaarLedger } from '../services/udhaarService.js';
import { normalizeIndianMobile } from '../validators/authValidator.js';
import { env } from '../config/environment.js';

function resolveStoreId(value, req) {
  return value ? assertValidStoreId(value) : req.scopedStoreId || env.defaultStoreId;
}

export const list = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    const query = { storeId, isArchived: { $ne: true } };
    if (req.query.search && String(req.query.search).trim()) {
      const escaped = String(req.query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { name: { $regex: escaped, $options: 'i' } },
        { phone: { $regex: escaped, $options: 'i' } },
      ];
    }

    const cursor = Customer.find(query).sort({ updatedAt: -1 });
    const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
    if (hasPaging) {
      const safeLimit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
      const safePage = Math.max(1, Number(req.query.page || 1));
      cursor.skip((safePage - 1) * safeLimit).limit(safeLimit);
      const [items, total] = await Promise.all([cursor.lean(), Customer.countDocuments(query)]);
      res.setHeader('X-Total-Count', String(total));
      res.setHeader('X-Page', String(safePage));
      res.setHeader('X-Limit', String(safeLimit));
      return res.json(req.query.paginate === 'true' ? { items, total, page: safePage, limit: safeLimit } : items);
    }
    return res.json(await cursor.lean());
  } catch (e) {
    return next(e);
  }
};

export const create = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId, req);
    const name = String(req.body?.name || '').trim();
    const rawPhone = String(req.body?.phone || '').trim();
    const phoneDigits = rawPhone.replace(/\D/g, '');
    const normalizedPhone = normalizeIndianMobile(rawPhone);
    const phone = normalizedPhone || rawPhone;

    if (!name) throw new ApiError(400, 'Customer name is required', 'VALIDATION_ERROR');
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      throw new ApiError(400, 'A valid phone number (10-15 digits) is required', 'VALIDATION_ERROR');
    }

    const customerId = req.body.customerId
      ? String(req.body.customerId).trim()
      : `cust_${crypto.randomBytes(4).toString('hex')}`;

    const existing = await Customer.findOne({ customerId }).lean();
    if (existing && existing.storeId !== storeId) {
      throw new ApiError(409, 'customerId already belongs to another store', 'CROSS_STORE_CONFLICT');
    }

    if (!existing) {
      const duplicatePhone = await Customer.findOne({
        storeId,
        isArchived: { $ne: true },
        phone: { $in: [phone, phoneDigits.slice(-10), `+91${phoneDigits.slice(-10)}`] },
      }).lean();
      if (duplicatePhone) {
        throw new ApiError(
          409,
          `A customer with this phone number already exists (${duplicatePhone.name})`,
          'DUPLICATE_CUSTOMER'
        );
      }
    }

    const doc = await Customer.findOneAndUpdate(
      { storeId, customerId },
      {
        $set: {
          customerId,
          storeId,
          name,
          phone,
          usualItem: String(req.body.usualItem || '').trim(),
          notes: String(req.body.notes || '').trim(),
        },
      },
      { upsert: true, new: true }
    ).lean();
    res.status(201).json(doc);
  } catch (e) {
    next(e);
  }
};

export const update = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.body?.storeId || req.query.storeId, req);
    const customerId = String(req.params.customerId || '').trim();
    const updates = {};

    if (req.body?.name !== undefined) {
      const name = String(req.body.name).trim();
      if (!name) throw new ApiError(400, 'Customer name cannot be empty', 'VALIDATION_ERROR');
      updates.name = name;
    }
    if (req.body?.phone !== undefined) {
      const rawPhone = String(req.body.phone).trim();
      const digits = rawPhone.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) {
        throw new ApiError(400, 'A valid phone number (10-15 digits) is required', 'VALIDATION_ERROR');
      }
      const nextPhone = normalizeIndianMobile(rawPhone) || rawPhone;
      const duplicatePhone = await Customer.findOne({
        storeId,
        customerId: { $ne: customerId },
        isArchived: { $ne: true },
        phone: { $in: [nextPhone, digits.slice(-10), `+91${digits.slice(-10)}`] },
      }).lean();
      if (duplicatePhone) {
        throw new ApiError(
          409,
          `Another customer already uses this phone number (${duplicatePhone.name})`,
          'DUPLICATE_CUSTOMER'
        );
      }
      updates.phone = nextPhone;
    }
    if (req.body?.isArchived !== undefined) updates.isArchived = Boolean(req.body.isArchived);
    if (req.body?.usualItem !== undefined) updates.usualItem = String(req.body.usualItem).trim();
    if (req.body?.notes !== undefined) updates.notes = String(req.body.notes).trim();

    const updated = await Customer.findOneAndUpdate(
      { storeId, customerId },
      { $set: updates },
      { new: true }
    ).lean();
    if (!updated) throw new ApiError(404, 'Customer not found', 'NOT_FOUND');
    res.json(updated);
  } catch (e) {
    next(e);
  }
};

export const history = async (req, res, next) => {
  try {
    const storeId = resolveStoreId(req.query.storeId, req);
    const customerId = String(req.params.customerId || '').trim();
    const customer = await Customer.findOne({ storeId, customerId }).lean();
    if (!customer) throw new ApiError(404, 'Customer not found', 'NOT_FOUND');

    const [orders, rawUdhaar] = await Promise.all([
      Order.find({ storeId, customerId }).sort({ orderedAt: -1 }).lean(),
      Udhaar.find({ storeId, customerId }).sort({ createdAt: -1 }).lean(),
    ]);

    const udhaar = rawUdhaar.map((u) => ({ ...u, ...computeUdhaarLedger(u) }));
    const outstandingBalance = udhaar.reduce((sum, u) => sum + Number(u.balanceAmount || 0), 0);

    res.json({
      customer,
      orders,
      udhaar,
      outstandingBalance: Math.round(outstandingBalance * 100) / 100,
    });
  } catch (e) {
    next(e);
  }
};
