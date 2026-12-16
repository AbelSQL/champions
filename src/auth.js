'use strict';
const crypto = require('node:crypto');
const { getPermissions } = require('./db');

const COOKIE = 'sid';
const SESSION_DAYS = 14;

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createSession(db, res, userId, secure) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    token, userId, expires.toISOString()
  );
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${expires.toUTCString()}${secure ? '; Secure' : ''}`);
}

function destroySession(db, req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

/** Attaches req.user (with .permissions) when a valid session cookie is present. */
function loadUser(db) {
  return (req, _res, next) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) {
      const row = db.prepare(
        `SELECT u.id, u.name, u.email, u.phone, u.position, u.role, u.active, u.must_change_password
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token = ? AND s.expires_at > ?`
      ).get(token, new Date().toISOString());
      if (row && row.active) {
        req.user = { ...row, permissions: getPermissions(db, row) };
      }
    }
    next();
  };
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  next();
}

function requirePermission(...perms) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
    if (!perms.some((p) => req.user.permissions.includes(p))) {
      return res.status(403).json({ error: 'You do not have permission to do that. Ask the owner.' });
    }
    next();
  };
}

function requireOwner(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.role !== 'owner') return res.status(403).json({ error: 'Only the owner can do that.' });
  next();
}

/** Very small in-memory limiter for sign-in attempts. */
function loginLimiter({ max = 10, windowMs = 15 * 60e3 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const key = `${req.ip}|${String(req.body?.email || '').toLowerCase()}`;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now - entry.start > windowMs) {
      hits.set(key, { start: now, count: 1 });
    } else if (++entry.count > max) {
      return res.status(429).json({ error: 'Too many sign-in attempts. Try again in a few minutes.' });
    }
    next();
  };
}

module.exports = {
  createSession, destroySession, loadUser, requireAuth, requirePermission, requireOwner, loginLimiter,
};
