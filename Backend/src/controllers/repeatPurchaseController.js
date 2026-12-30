import crypto from 'node:crypto';
import Customer from '../models/Customer.js';
import Order from '../models/Order.js';
import ApiError from '../utils/ApiError.js';
import { assertValidStoreId } from '../middleware/validateMiddleware.js';
import { env } from '../config/environment.js';
import {
  buildRetentionSummary,
  buildWhatsAppUrl,
  computeSuggestedOfferAmount,
  scoreLapseRisk,
} from '../services/repeatPurchaseService.js';

const ALLOWED_CHANNELS = new Set(['WHATSAPP', 'SMS', 'IN_PERSON']);

export const summary = async (req, res, next) => {
  try {
    const storeId = req.query.storeId
      ? assertValidStoreId(req.query.storeId)
      : req.scopedStoreId || env.defaultStoreId;

    let windowDays = 7;
    if (req.query.windowDays !== undefined && req.query.windowDays !== '') {
      windowDays = Number(req.query.windowDays);
      if (!Number.isFinite(windowDays) || windowDays <= 0 || windowDays > 90) {
        throw new ApiError(400, 'windowDays must be a number between 1 and 90', 'VALIDATION_ERROR');
      }
    }

    let riskMultiplier = 1.25;
    if (req.query.riskMultiplier !== undefined && req.query.riskMultiplier !== '') {
      riskMultiplier = Number(req.query.riskMultiplier);
      if (!Number.isFinite(riskMultiplier) || riskMultiplier <= 0 || riskMultiplier > 10) {
        throw new ApiError(400, 'riskMultiplier must be a positive number <= 10', 'VALIDATION_ERROR');
      }
    }

    const [customers, orders] = await Promise.all([
      Customer.find({ storeId }).lean(),
      Order.find({ storeId }).lean(),
    ]);

    res.json({
      storeId,
      ...buildRetentionSummary({ customers, orders, riskMultiplier, windowDays }),
    });
  } catch (e) {
    next(e);
  }
};

export const listNudges = async (req, res, next) => {
  try {
    const storeId = req.query.storeId
      ? assertValidStoreId(req.query.storeId)
      : req.scopedStoreId || env.defaultStoreId;
    const customers = await Customer.find({ storeId }).lean();
    const nudges = customers
      .flatMap((c) => (c.nudges || []).map((n) => ({ ...n, customerName: c.name, phone: c.phone })))
      .sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());
    res.json(nudges);
  } catch (e) {
    next(e);
  }
};

export const logNudge = async (req, res, next) => {
  try {
    const storeId = req.body.storeId
      ? assertValidStoreId(req.body.storeId)
      : req.scopedStoreId || env.defaultStoreId;
    const { customerId, channel = 'WHATSAPP', sentAt } = req.body || {};
    if (!customerId || !String(customerId).trim()) {
      throw new ApiError(400, 'customerId is required', 'VALIDATION_ERROR');
    }
    if (!ALLOWED_CHANNELS.has(channel)) {
      throw new ApiError(400, 'channel must be WHATSAPP, SMS, or IN_PERSON', 'VALIDATION_ERROR');
    }

    let sentAtDate = new Date();
    if (sentAt !== undefined && sentAt !== '') {
      const parsed = new Date(sentAt);
      if (!Number.isFinite(parsed.getTime())) {
        throw new ApiError(400, 'sentAt must be a valid ISO timestamp', 'VALIDATION_ERROR');
      }
      sentAtDate = parsed;
    }

    const customer = await Customer.findOne({ storeId, customerId: String(customerId).trim() });
    if (!customer) throw new ApiError(404, 'Customer not found', 'NOT_FOUND');

    const orders = await Order.find({ storeId, customerId: customer.customerId }).lean();
    const [scored] = scoreLapseRisk([customer.toObject()], orders);

    let offerAmount;
    if (req.body.offerAmount !== undefined && req.body.offerAmount !== '') {
      offerAmount = Number(req.body.offerAmount);
      if (!Number.isFinite(offerAmount) || offerAmount < 0) {
        throw new ApiError(400, 'offerAmount cannot be negative', 'VALIDATION_ERROR');
      }
    } else {
      offerAmount = computeSuggestedOfferAmount(scored?.avgOrderValue || 0, true);
    }

    const message =
      (req.body.message && String(req.body.message).trim()) ||
      `Namaste ${customer.name}! Restock ${customer.usualItem || 'your daily essentials'} today and save ₹${offerAmount}.`;

    const waUrl = buildWhatsAppUrl(customer.phone, message);
    const nudge = {
      nudgeId: req.body.nudgeId ? String(req.body.nudgeId).trim() : `ndg_${crypto.randomBytes(4).toString('hex')}`,
      storeId,
      customerId: customer.customerId,
      channel,
      offerAmount,
      message,
      waUrl,
      sentAt: sentAtDate,
    };

    customer.nudges.push(nudge);
    await customer.save();

    res.status(201).json({
      nudge,
      waUrl,
      customerId: customer.customerId,
      storeId,
    });
  } catch (e) {
    next(e);
  }
};
