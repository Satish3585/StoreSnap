import * as authService from '../services/authService.js';
import { env } from '../config/environment.js';

const REFRESH_COOKIE_NAME = 'storesnap_rt';

function setRefreshCookie(res, token, expiresAt) {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    path: '/api/auth',
    expires: expiresAt,
  });
}

function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    path: '/api/auth',
  });
}

export const register = async (req, res, next) => {
  try {
    const session = await authService.register(req.body, {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    });
    setRefreshCookie(res, session.refreshToken, session.refreshExpiresAt);
    res.status(201).json({
      user: session.user,
      token: session.accessToken,
      accessToken: session.accessToken,
    });
  } catch (e) {
    next(e);
  }
};

export const login = async (req, res, next) => {
  try {
    const session = await authService.login(req.body, {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    });
    setRefreshCookie(res, session.refreshToken, session.refreshExpiresAt);
    res.json({
      user: session.user,
      token: session.accessToken,
      accessToken: session.accessToken,
    });
  } catch (e) {
    next(e);
  }
};

export const refresh = async (req, res, next) => {
  try {
    const rawRt = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken || '';
    const session = await authService.rotateRefreshToken(rawRt, {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    });
    setRefreshCookie(res, session.refreshToken, session.refreshExpiresAt);
    res.json({
      user: session.user,
      token: session.accessToken,
      accessToken: session.accessToken,
    });
  } catch (e) {
    clearRefreshCookie(res);
    next(e);
  }
};

export const logout = async (req, res, next) => {
  try {
    const rawRt = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken || '';
    await authService.revokeRefreshToken(rawRt);
    clearRefreshCookie(res);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
};

export const me = async (req, res, next) => {
  try {
    res.json(await authService.getProfile(req.user.id));
  } catch (e) {
    next(e);
  }
};

export const createStaff = async (req, res, next) => {
  try {
    const staff = await authService.createStaffAccount(req.user.storeId, req.body);
    res.status(201).json(staff);
  } catch (e) {
    next(e);
  }
};

export const forgotPassword = async (req, res, next) => {
  try {
    res.json(await authService.requestPasswordReset(req.body));
  } catch (e) {
    next(e);
  }
};

export const resetPassword = async (req, res, next) => {
  try {
    res.json(await authService.resetPassword(req.body));
  } catch (e) {
    next(e);
  }
};
