'use strict';

/**
 * License expiry reminders.
 *
 * Reminders go out at REMINDER_DAYS before expiry (default 7 = one week),
 * again 1 day before, and once the license has expired. Each reminder is
 * recorded so it is sent only once per expiry date: renewing a license
 * (changing its expiry date) starts the reminders again.
 */

function todayLocal(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function daysBetween(fromYmd, toYmd) {
  return Math.round((Date.parse(toYmd + 'T00:00:00Z') - Date.parse(fromYmd + 'T00:00:00Z')) / 864e5);
}

function licenseStatus(daysLeft, reminderDays) {
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= reminderDays) return 'expiring';
  return 'ok';
}

/** Ordered from least to most urgent. */
function thresholds(reminderDays) {
  const list = [{ kind: `before_${reminderDays}d`, days: reminderDays }];
  if (reminderDays > 1) list.push({ kind: 'before_1d', days: 1 });
  list.push({ kind: 'expired', days: -1 });
  return list;
}

function describe(license, daysLeft) {
  if (daysLeft < 0) return `${license.name} EXPIRED on ${license.expires_on}`;
  if (daysLeft === 0) return `${license.name} expires TODAY (${license.expires_on})`;
  if (daysLeft === 1) return `${license.name} expires TOMORROW (${license.expires_on})`;
  return `${license.name} expires in ${daysLeft} days (${license.expires_on})`;
}

function createMailer(env = process.env) {
  if (!env.SMTP_HOST) {
    return {
      enabled: false,
      async send({ to, subject }) {
        console.log(`[email not configured] would send to ${to.join(', ')}: ${subject}`);
      },
    };
  }
  const nodemailer = require('nodemailer');
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || 587),
    secure: String(env.SMTP_SECURE || '').toLowerCase() === 'true',
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  return {
    enabled: true,
    async send({ to, subject, text }) {
      await transport.sendMail({ from: env.SMTP_FROM || env.SMTP_USER, to: to.join(', '), subject, text });
    },
  };
}

/**
 * Checks every license and sends whatever reminders are due.
 * Returns the reminders it sent (useful for tests and logs).
 */
async function checkLicenses(db, mailer, { reminderDays = 7, extraEmails = [], today = todayLocal() } = {}) {
  const licenses = db.prepare('SELECT * FROM licenses ORDER BY expires_on').all();
  const already = db.prepare('SELECT 1 FROM license_reminders WHERE license_id = ? AND expires_on = ? AND kind = ?');
  const record = db.prepare('INSERT OR IGNORE INTO license_reminders (license_id, expires_on, kind) VALUES (?, ?, ?)');
  const recipients = db.prepare(
    `SELECT DISTINCT u.id, u.email FROM users u
       LEFT JOIN user_permissions p ON p.user_id = u.id AND p.permission = 'manage_licenses'
      WHERE u.active = 1 AND (u.role = 'owner' OR p.user_id IS NOT NULL)`
  ).all();
  const ownerEmails = db.prepare("SELECT email FROM users WHERE role = 'owner' AND active = 1").all().map((r) => r.email);
  const notify = db.prepare('INSERT INTO notifications (user_id, title, body, link) VALUES (?, ?, ?, ?)');

  const sent = [];
  for (const lic of licenses) {
    const daysLeft = daysBetween(today, lic.expires_on);
    // Most urgent threshold that applies today.
    const due = thresholds(reminderDays).filter((t) => (t.kind === 'expired' ? daysLeft < 0 : daysLeft <= t.days));
    if (!due.length) continue;
    const current = due[due.length - 1];
    if (already.get(lic.id, lic.expires_on, current.kind)) continue;

    // Mark this and every less urgent reminder as done, so a license added
    // 3 days before expiry gets one reminder, not two.
    for (const t of due) record.run(lic.id, lic.expires_on, t.kind);

    const title = describe(lic, daysLeft);
    const body = [
      `License: ${lic.name}`,
      lic.license_number ? `Number: ${lic.license_number}` : null,
      lic.issuer ? `Issued by: ${lic.issuer}` : null,
      `Expiry date: ${lic.expires_on}`,
      daysLeft < 0 ? 'This license has expired. Renew it as soon as possible.' : 'Please renew it before it expires.',
    ].filter(Boolean).join('\n');

    for (const r of recipients) notify.run(r.id, title, body, '#licenses');

    const to = [...new Set([...ownerEmails, ...extraEmails])];
    if (to.length) {
      try {
        await mailer.send({ to, subject: `License reminder: ${title}`, text: body });
      } catch (err) {
        console.error('Could not send license reminder email:', err.message);
      }
    }
    sent.push({ license_id: lic.id, kind: current.kind, title });
  }
  return sent;
}

function startReminderSchedule(db, mailer, options, everyMs = 60 * 60e3) {
  const run = () => checkLicenses(db, mailer, { ...options, today: todayLocal() })
    .then((sent) => sent.length && console.log(`Sent ${sent.length} license reminder(s).`))
    .catch((err) => console.error('License check failed:', err));
  run();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return timer;
}

module.exports = {
  todayLocal, daysBetween, licenseStatus, checkLicenses, createMailer, startReminderSchedule,
};
