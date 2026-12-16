'use strict';

class ValidationError extends Error {}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function date(value, field, { optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return null;
  const s = String(value ?? '');
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) {
    throw new ValidationError(`${field} must be a date (YYYY-MM-DD).`);
  }
  return s;
}

function money(value, field, { optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) {
    throw new ValidationError(`${field} must be an amount of 0 or more.`);
  }
  return Math.round(n * 100) / 100;
}

function text(value, field, { optional = false, max = 500 } = {}) {
  const s = String(value ?? '').trim();
  if (!s) {
    if (optional) return null;
    throw new ValidationError(`${field} is required.`);
  }
  if (s.length > max) throw new ValidationError(`${field} is too long (max ${max} characters).`);
  return s;
}

function oneOf(value, field, options) {
  if (!options.includes(value)) throw new ValidationError(`${field} must be one of: ${options.join(', ')}.`);
  return value;
}

function email(value, field = 'Email') {
  const s = text(value, field, { max: 200 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new ValidationError(`${field} is not a valid email address.`);
  return s;
}

function password(value) {
  const s = String(value ?? '');
  if (s.length < 8) throw new ValidationError('Password must be at least 8 characters.');
  if (s.length > 200) throw new ValidationError('Password is too long.');
  return s;
}

/** Wraps a route handler: turns ValidationError into a 400 and other errors into a 500. */
function handle(fn) {
  return (req, res) => {
    try {
      const out = fn(req, res);
      if (out !== undefined && !res.headersSent) res.json(out);
    } catch (err) {
      if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
      if (String(err.message).includes('UNIQUE constraint failed: users.email')) {
        return res.status(400).json({ error: 'That email is already used by another account.' });
      }
      console.error(err);
      res.status(500).json({ error: 'Something went wrong.' });
    }
  };
}

module.exports = { ValidationError, date, money, text, oneOf, email, password, handle };
