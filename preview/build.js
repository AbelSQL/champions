'use strict';
// Builds preview/dist: the real public/ files plus preview-api.js, which answers
// the /api calls in the browser so the site can be tried without a server.
const fs = require('node:fs');
const path = require('node:path');
const src = path.join(__dirname, '..', 'public');
const out = path.join(__dirname, 'dist');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'preview-api.js'), path.join(out, 'js', 'preview-api.js'));
const search = '<meta name="claude:search" content="Interactive preview of a sports bar and restaurant website (with hookah) and its staff portal. Staff sign in to log their tips and work spendings; the owner sees a dashboard of tips per day and per employee, approves spendings, sets each person\'s permissions and tracks business licenses with expiry reminders. Clean white styling with gold accents, running on sample data.">';
for (const f of fs.readdirSync(out).filter((n) => n.endsWith('.html'))) {
  const p = path.join(out, f);
  let html = fs.readFileSync(p, 'utf8');
  html = html.replace(/(<\/title>)/, `$1\n  ${f === 'index.html' ? search + '\n  ' : ''}<script src="js/preview-api.js"></script>`);
  fs.writeFileSync(p, html);
}
console.log('Preview built in', out);
