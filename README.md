# Champion — Sports Bar & Restaurant

A public website plus a staff portal for Champion Sports Bar & Restaurant (phone (703) 379-2535).

| Who | What they can do |
|---|---|
| **Visitors** | See the website: about, hookah/food/drinks menu, hours, address, phone. |
| **Staff** | Sign in and enter **their own tips** (cash + card, per shift), **their own spendings** (money spent for work), and **report shortages** (a hookah flavor, ice, drinks or supplies running low or out — or that they bought it themselves). |
| **Owner** | Sees everything on the **dashboard**, approves spendings, adds staff, **chooses what each person is allowed to do**, keeps the list of **licenses** and gets reminded **one week before** each one expires. |

## What's inside

- **Website** (`/`) — text and menus are edited from the portal, no coding needed.
- **Staff sign in** (`/login`) → **portal** (`/portal`)
  - **My tips** — date, shift, cash tips, card tips, hours, notes.
  - **My spendings** — date, category, amount, what it was for. Starts as *pending*.
  - **Dashboard** — totals for any dates (this week / month / last month…), tips per day chart,
    a table per employee (shifts, hours, cash, card, tips per hour, spendings), latest entries,
    license warnings, and **CSV download** of tips and spendings (for payroll / Excel).
  - **Shortages** — staff report when something runs **low** or **out of stock** (hookah flavors, coal, ice,
    drinks, food, cups/foil/hoses…), with the quantity and details. Flavor and drink names are suggested from the menu.
    If a waiter **bought it themselves**, they choose *I bought it myself* and enter what they paid: that becomes a
    spending waiting for approval, so the owner can pay them back. The owner is **notified right away** (bell + email),
    sees what's out or low at the top of the dashboard, and marks items *Restocked* with a note the employee sees.
  - **Approve spendings** — approve or reject; the employee is notified.
  - **Staff & permissions** — add staff with a temporary password (they pick their own at first sign in),
    edit details, reset passwords, turn off access for people who leave (their history is kept).
  - **Licenses** — name, number, issued by, issue and expiry date, notes. Colour-coded status.
  - **Website** — edit business name, tagline, about, hours, contact and the three menus.
  - **Notifications** bell — shortage reports, license reminders and spending decisions.

### Permissions the owner can give

Each staff member has their own checklist (only the owner can change it):

| Permission | Lets them… |
|---|---|
| Enter their own tips | add/edit their tips |
| Enter their own spendings | add/edit their spendings while pending |
| See the dashboard | see everyone's tips & spendings, download CSVs |
| Approve or reject spendings | review other people's spendings |
| Report shortages | report things running low / out, or that they bought them |
| See and resolve shortage reports | see everyone's reports, resolve them, and get notified like the owner |
| Add staff… | add staff, edit details, reset passwords |
| Add and edit business licenses | manage licenses and get the reminders too |
| Edit the public website | change hours, menu, contact |

New staff get *Enter tips*, *Enter spendings* and *Report shortages* by default. The owner always has everything.

### License reminders

The app checks every hour. For each license it sends a reminder:

1. **7 days before** the expiry date (change with `LICENSE_REMINDER_DAYS`),
2. **1 day before**,
3. **once it has expired**.

Each reminder goes out **once**: to the notification bell of the owner (and anyone with the
*licenses* permission), and **by email** to the owner and to `NOTIFY_EMAILS` when email is set up.
When you renew a license, edit it and put the new expiry date: the reminders start again for that date.

## Run it

Needs **Node.js 22.13 or newer** (it uses Node's built-in SQLite, so there is no database server to install).

```bash
npm install
```

```bash
cp .env.example .env
```

Edit `.env` (at least `OWNER_EMAIL` and `OWNER_PASSWORD`), then:

```bash
npm start
```

Open http://localhost:3000 for the website and http://localhost:3000/login for staff.

### Try it with sample data

```bash
npm run demo
```

This adds 4 sample staff, a month of tips, some spendings and 4 licenses (one expiring in 6 days).
Sample staff sign in with `layla@champions.local`, `omar@…`, `maria@…`, `jake@…` and the password `demo-pass-1`.
If the demo created the owner, the owner's password is `owner-pass-1`. Delete `data/champions.db` to start clean.

### Tests

```bash
npm test
```

## Putting it online

Any host that runs Node.js works (a small VPS, Render, Railway, Fly.io, Hostinger Node.js hosting…):

- Run `npm install --omit=dev` and `npm start`, and set the `.env` values as environment variables.
- Keep `data/` on a **persistent disk** and back up `data/champions.db` regularly.
- Serve it over **HTTPS** and set `SECURE_COOKIES=true` (and `TRUST_PROXY=1` behind a proxy).
- Set `TZ` to your local time zone so "today" and reminders match your clock.
- For email reminders, fill in the `SMTP_*` settings (a Gmail account with an *app password* works).

## Project layout

```
server.js            app setup, static files, starts the hourly license check
src/db.js            database tables, first owner account, default website text
src/api.js           all /api routes (tips, spendings, dashboard, staff, licenses, site)
src/auth.js          sessions (http-only cookie), permission checks, sign-in limiter
src/permissions.js   the list of permissions the owner can grant
src/reminders.js     license reminder logic + email
public/              website (index.html), sign in, portal (portal.html + js/portal.js)
scripts/demo-data.js sample data
test/api.test.js     end-to-end API tests
```
