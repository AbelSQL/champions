'use strict';
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const { openDatabase, seed } = require('./src/db');
const { loadUser } = require('./src/auth');
const { createApi } = require('./src/api');
const { createMailer, startReminderSchedule, checkLicenses } = require('./src/reminders');

// Minimal .env loader so no extra package is needed.
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

function createApp(options = {}) {
  const env = options.env || process.env;
  const db = options.db || openDatabase(env.DB_FILE || path.join(__dirname, 'data', 'champions.db'));
  const mailer = options.mailer || createMailer(env);
  const reminderOptions = {
    reminderDays: Number(env.LICENSE_REMINDER_DAYS || 7),
    extraEmails: String(env.NOTIFY_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean),
  };

  const created = seed(db, {
    ownerEmail: (env.OWNER_EMAIL || 'owner@champions.local').toLowerCase(),
    ownerPassword: env.OWNER_PASSWORD,
    ownerName: env.OWNER_NAME,
  });
  if (created && !options.quiet) {
    console.log('\n  Owner account created');
    console.log(`  Email:    ${created.email}`);
    if (created.generated) console.log(`  Password: ${created.password}   (you will be asked to change it)`);
    console.log('');
  }

  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  // State-changing API calls must be JSON: blocks simple cross-site form posts.
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.headers['content-length'] !== '0'
        && req.headers['content-type'] && !req.is('application/json')) {
      return res.status(415).json({ error: 'Send JSON.' });
    }
    next();
  });
  app.use(loadUser(db));
  app.use('/api', createApi(db, {
    reminderDays: reminderOptions.reminderDays,
    secureCookies: String(env.SECURE_COOKIES || '').toLowerCase() === 'true',
    onLicensesChanged: () => checkLicenses(db, mailer, reminderOptions).catch((e) => console.error(e)),
    emailOwner: (subject, text) => {
      const owners = db.prepare("SELECT email FROM users WHERE role = 'owner' AND active = 1").all().map((u) => u.email);
      const to = [...new Set([...owners, ...reminderOptions.extraEmails])];
      if (to.length) mailer.send({ to, subject, text }).catch((e) => console.error('Could not send email:', e.message));
    },
  }));
  app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
  app.get('/staff', (_req, res) => res.redirect('/login'));

  return { app, db, mailer, reminderOptions };
}

if (require.main === module) {
  loadEnvFile(path.join(__dirname, '.env'));
  const { app, db, mailer, reminderOptions } = createApp();
  startReminderSchedule(db, mailer, reminderOptions);
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => {
    console.log(`Website:      http://localhost:${port}/`);
    console.log(`Staff portal: http://localhost:${port}/login`);
    if (!mailer.enabled) console.log('Email is not set up (SMTP_HOST is empty): license reminders show in the portal only.');
  });
}

module.exports = { createApp };
