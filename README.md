# SlotSync

Create a signup list in seconds and share it with a link.

**🌐 Live demo: <https://slotsync-cc2h.onrender.com>**

> The demo runs on free hosting. If nobody has used it for a while, the
> first visit can take about a minute while the server wakes up.

## Overview

SlotSync is a simple web app for organizing anything with limited spots, such
as a football match, a study group or an event:

1. Create a list with a title, a description and an optional capacity.
2. Share its link.
3. People join with just their name. Once the list is full, newcomers go on a
   waitlist and move up automatically when someone leaves.

Everyone viewing the list sees changes instantly, without refreshing.

## Features

- **Shareable lists:** each list gets its own unique link, with no sign-up or
  login needed.
- **Capacity and waitlist:** shows "3 / 5 spots filled". When the list is
  full, people join a waitlist in order of arrival.
- **Automatic promotion:** when a confirmed person leaves, the first person on
  the waitlist gets their spot.
- **Your own entry:** each browser is remembered, so you can rename or remove
  only your own entry. Double-clicking **Join** never creates duplicates.
- **Safe under pressure:** database transactions make sure many people joining
  at the same moment can never overfill a list.
- **Live updates:** joins, leaves, name changes and promotions appear for
  everyone instantly, with a 🟢 Live / 🟠 Reconnecting indicator and automatic
  reconnection.
- **Exports:**
  - **Copy for WhatsApp:** a neatly numbered text version of the list.
  - **Download CSV:** opens in Excel or Google Sheets.
  - **Download PDF:** works across multiple pages and supports Hindi and
    Tamil names.
- **Mobile-friendly and accessible:** responsive layout, keyboard focus,
  screen-reader messages and readable contrast.

## Technologies used

| Part           | Technology                                                    |
| -------------- | ------------------------------------------------------------- |
| Server         | Node.js (built-in `http` module, no framework)                |
| Database       | PostgreSQL, using the `pg` package (hosted on Neon)           |
| Frontend       | Plain HTML, CSS and JavaScript (no frontend libraries)        |
| Live updates   | Server-Sent Events (the browser's built-in `EventSource`)     |
| PDF export     | `pdfkit` and `fontkit`, with Noto Sans fonts                  |
| Hosting        | Render (web app) and Neon (database), both on free plans      |

## Run it locally

### What you need

- [Node.js](https://nodejs.org) **20.12 or newer**. `package.json` allows
  versions 20.12 up to (but not including) 27. Check your version with
  `node -v`.
- A **PostgreSQL** database. The easiest option is a free
  [Neon](https://neon.com) database (see
  [Step 1 of Free hosting](#step-1-create-the-neon-database)). A local
  PostgreSQL install also works.

### Steps

1. **Download the code** and open a terminal in the `SlotSync` folder.

2. **Install the dependencies** (only needed once):

   ```bash
   npm install
   ```

3. **Create your private `.env` file:**
   - Copy `.env.example` to a new file named `.env` in the same folder.
   - Paste your database connection string after `DATABASE_URL=`, like this:

     ```text
     DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
     ```

4. **Start the app:**

   ```bash
   npm start        # same as: node server.js
   ```

5. **Open <http://localhost:3000>** in your browser. The first time it starts,
   the app creates its database tables (`lists` and `participants`)
   automatically.

> Windows tip: if PowerShell says "running scripts is disabled", use
> `npm.cmd install` and `npm.cmd start` instead.

> 🔒 **Keep `DATABASE_URL` private.** It contains your database password, so
> it belongs **only** in your private `.env` file (or in your hosting
> provider's secret environment settings).
>
> - **Never share it.** Don't commit it to GitHub, paste it into chats,
>   screenshots or issues, or put it in `.env.example`.
> - `.env` is already listed in `.gitignore`, so Git ignores it. Still run
>   `git status` before pushing to make sure it isn't listed.
> - If it ever leaks, reset the database password in Neon right away.

To stop the server, press `Ctrl+C` in the terminal.

If `DATABASE_URL` is missing or wrong, the server stops with a clear message
such as `Could not start SlotSync: DATABASE_URL is not set…`. It never prints
the password.

## Configuration (environment variables)

Set these in `.env` locally, or in your host's settings (e.g. Render →
Environment). Real environment variables win over `.env`.

| Variable       | Default   | What it does                                              |
| -------------- | --------- | --------------------------------------------------------- |
| `DATABASE_URL` | required  | PostgreSQL connection string (`postgresql://…`)            |
| `PORT`         | `3000`    | Port to listen on (Render sets this automatically)        |
| `HOST`         | `0.0.0.0` | Network address to listen on (all interfaces)             |
| `PG_POOL_MAX`  | `5`       | Max database connections the app opens at once            |

Notes on `DATABASE_URL`:

- **Neon** URLs include `sslmode=require`. The connection is then encrypted
  and the server's certificate is checked.
- A local database without SSL looks like
  `postgresql://postgres:yourpassword@localhost:5432/slotsync`.
- The database should use **UTF8** encoding (Neon always does), so names in
  any language and emoji can be saved. The app warns on start if it doesn't.

Because the server listens on `0.0.0.0`, phones on the same Wi-Fi can open
`http://<your-computer-ip>:3000`.

## Project structure

| File                | What it does                                            |
| ------------------- | ------------------------------------------------------- |
| `server.js`         | HTTP server: serves pages, the JSON API and live updates |
| `database.js`       | Connects to PostgreSQL, creates the tables, reads/writes lists |
| `pdf.js`            | Builds the PDF export (uses pdfkit)                     |
| `fonts/`            | Noto Sans fonts (Latin, Hindi, Tamil) used in the PDF   |
| `public/index.html` | The page (home form, list view, not-found view)         |
| `public/style.css`  | All styles: design tokens, responsive layout, print     |
| `public/app.js`     | Browser code: forms, live updates and exports           |
| `.env.example`      | Template for your local `.env` (no secrets in it)       |
| `.gitignore`        | Keeps `node_modules`, `.env` and temp files out of Git  |

## How it works

- The home page (`/`) shows a form with **title**, **description** and an
  optional **capacity**.
- Submitting the form sends `POST /api/lists`. The server saves the list in
  PostgreSQL and gives it a random, unique id (e.g. `aB3xK9_q`).
- Each list gets a shareable link: `http://localhost:3000/list/<id>`.
- Opening that link loads the list via `GET /api/lists/<id>`.

### The interface

- **Home page:** a short intro to SlotSync with its main features, the
  create-list form, and a 3-step "How it works" section. On laptops the intro
  and form sit side by side; on phones they stack, with a **Create a list ↓**
  shortcut.
- **List page:**
  - The header shows the title, description, a **Live** badge and a capacity
    indicator ("3 / 5 spots filled", a progress bar and a chip such as
    "2 spots left" or "Full · waitlist open"), plus a share box.
  - **Confirmed** (green) and **Waitlist** (amber) are separate cards, side by
    side on laptops. Each has numbered positions, your own entry is
    highlighted with a "You" badge, and empty lists show a friendly message.
- **Consistent design:** colors, spacing and button styles are defined once as
  CSS variables at the top of `public/style.css`. Buttons and inputs are at
  least 44px tall for easy tapping.
- **Accessibility:**
  - Every input has a label.
  - There's a "Skip to content" link, and a clear focus outline appears when
    using the keyboard.
  - Messages are announced to screen readers.
  - Text colors meet WCAG AA contrast.
  - Animations are turned off for users who prefer reduced motion.

### Joining a list

- On a list page, enter your name and press **Join List**.
- If there's a free spot you're **confirmed**. If the list is full you go on
  the **waitlist**, in the order people arrived.
- When a confirmed person leaves, the earliest person on the waitlist is
  **promoted automatically**.
- Each browser gets a random id in a cookie (`slotsync_id`). That's how the app
  knows which entry is yours: you can rename or remove only your own entry, and
  joining twice from the same browser doesn't create a duplicate.
- Joining and leaving run inside PostgreSQL transactions. Each one first locks
  the list's row (`SELECT … FOR UPDATE`), so joins and leaves on the same list
  happen one at a time. Even simultaneous joins can never go over the
  capacity, and promotions always pick the earliest person on the waitlist.
  The `UNIQUE (list_id, client_id)` rule in the database is an extra guard
  against duplicates.

### Live updates

- Every list page opens a **Server-Sent Events** connection to
  `/api/lists/<id>/events` (using the browser's built-in `EventSource`).
- Whenever someone joins, leaves or changes their name, the server pushes the
  fresh list to everyone viewing **that list only**. Other lists are not affected.
- Each viewer gets their own copy, so the "You" badge and your own status are
  always right. If you're promoted from the waitlist, you see a message instantly.
- The badge in the top-right corner of the list shows the connection:
  🟢 **Live** or 🟠 **Reconnecting…**. If the connection drops (Wi-Fi blip, server restart),
  the browser reconnects automatically and catches up with the latest state.

> Note: live updates are kept in memory by one server process. Run a single
> `node server.js` so all viewers are connected to the same server.

### Exports

The **Export** card at the bottom of each list page has three buttons:

- **Copy for WhatsApp** copies text like this to the clipboard and shows "Copied!":

  ```text
  *Football Sunday*

  ✅ *Confirmed (2/10)*
  1. Alice
  2. Bob

  ⏳ *Waitlist (0)*
  No one waiting

  Join here: http://localhost:3000/list/aB3xK9_q
  ```

  (`*text*` shows as bold in WhatsApp.)
- **Download CSV** downloads `Name,Status,Position` rows that open in Excel,
  Google Sheets or Numbers. Positions start at 1 for confirmed people and
  again at 1 for the waitlist.
  - Names with commas, quotes or line breaks are quoted the standard way
    (`"Smith, John"`, `"Alice ""Al"""`).
  - Names starting with `=`, `+`, `-` or `@` get a leading `'` so spreadsheet
    apps don't run them as formulas.
  - The file is UTF-8 with a BOM, so Excel shows Hindi, Tamil and other
    scripts correctly.
- **Download PDF** builds an A4 PDF on the server (`pdf.js`). It has the title,
  description, capacity, numbered confirmed list and waitlist. Long lists flow
  onto more pages, with "Page X of Y" at the bottom.
  - Hindi (Devanagari) and Tamil names are drawn with the bundled Noto Sans
    fonts. The fonts are free to share under the SIL Open Font License
    (`fonts/OFL.txt`).
  - If a list contains characters those fonts can't draw (for example emoji),
    the app never prints "?" boxes. It explains which characters are the
    problem and shows a **Print / Save as PDF** button. That uses the
    browser's print dialog (choose "Save as PDF"), which supports every
    language and emoji, with a clean print-only layout.

PDF library: [pdfkit](https://pdfkit.org) (MIT license). `fontkit`, pdfkit's
own font engine, is also listed in `package.json` because `pdf.js` uses it to
check which characters the fonts support.

## API

| Method | Path                   | Body / Result                                                  |
| ------ | ---------------------- | -------------------------------------------------------------- |
| POST   | `/api/lists`           | `{ "title", "description", "capacity" }` → new list            |
| GET    | `/api/lists/:id`       | → list + `confirmed`, `waitlist` and `me` (your own entry)      |
| POST   | `/api/lists/:id/join`  | `{ "name" }` → confirmed or waitlisted                          |
| PATCH  | `/api/lists/:id/me`    | `{ "name" }` → change your name                                 |
| DELETE | `/api/lists/:id/me`    | leave the list (promotes the next waitlisted person if needed)  |
| GET    | `/api/lists/:id/events`| live updates stream (`text/event-stream`, `update` events)      |
| GET    | `/api/lists/:id/pdf`   | PDF file. `422` + `{ unsupported }` if a name can't be drawn     |
| GET    | `/healthz`             | `{ "ok": true }`, used by hosting health checks                 |

## Testing in the browser

Each browser profile counts as one person (one cookie). To act as two people,
use **two separate browser sessions**, for example a normal window plus a
private/incognito window, or two different browsers (Chrome and Edge).

1. Run `node server.js` and open <http://localhost:3000> in **Window A**.
2. Create a list with **Capacity = 1** and copy the share link.
3. Open the link in **Window A** and in **Window B** (the private window).
   Both should show a green **Live** badge. Place the windows side by side.
4. **Join:** in A, join as "Alice". B shows Alice under *Confirmed*, the
   capacity bar turns full ("1 / 1 spot filled", red **Full · waitlist open**)
   right away, with no refresh.
5. **Waitlist:** in B, join as "Bob". B gets a yellow "added to the waitlist (#1)"
   message, and A sees Bob appear under *Waitlist*.
6. **Rename:** in A, change the name to "Alicia" and press **Save**. B updates.
7. **Leave + promotion:** in A, press **Leave list**. B instantly shows
   "Good news! A spot opened up…" and Bob moves to *Confirmed*.
8. **Duplicates:** in a new session, double-click **Join List** quickly;
   you only ever appear once.
9. **Separate lists:** open a different list in another tab; changes on the
   first list don't show up there.
10. **Reconnect:** stop the server (`Ctrl+C`). The badge turns orange,
    "Reconnecting…". Start `node server.js` again. Within a few seconds it's
    back to **Live**, and new changes appear again.

### Testing the exports

1. **Empty list:** create a new list with no participants and try all three buttons.
   - WhatsApp: paste the text anywhere. It shows "No one yet" and "No one waiting".
   - CSV: contains just the `Name,Status,Position` header.
   - PDF: opens and shows the title, capacity and "No one has joined yet".
2. **Tricky names:** with a list of **Capacity = 2**, join from separate
   sessions as `Smith, John`, `Alice "Al" O'Brien`, `प्रिया शर्मा` and `கார்த்திக்`.
   - WhatsApp: two numbered confirmed names, then a separately numbered waitlist.
   - CSV: open it in a spreadsheet. Each name is in one cell, exactly as typed.
   - PDF: the Hindi and Tamil names are shaped correctly (not boxes or "?").
3. **Long list:** add 60+ people (for example with a capacity of 50). The PDF
   spans several pages with page numbers.
4. **Fallback:** join as `Sam 😀`, then press **Download PDF**. You get a yellow
   message and a **Print / Save as PDF** button. Pressing it opens the print
   dialog with only the list content.
5. On a phone (same Wi-Fi, `http://<your-computer-ip>:3000`), **Copy for
   WhatsApp** still works even though the page isn't HTTPS.

To start fresh, delete the data in your database. In the Neon **SQL Editor**,
run `DROP TABLE participants, lists;`, then restart the app (it recreates the
empty tables).

## Free hosting: Render + Neon

The plan:
- **[Neon](https://neon.com)** hosts the PostgreSQL database (free plan).
- **[Render](https://render.com)** runs the Node.js app (free web service).
- The app finds the database through one secret setting, `DATABASE_URL`.

> ⚠️ Treat `DATABASE_URL` like a password, because it contains one. Only put it
> in your local `.env` file and in Render's **Environment** settings. Never
> commit it, never paste it into chats or issues, and never put it in
> `.env.example`.

### Step 1: Create the Neon database

1. Sign up at <https://neon.com> (the Free plan needs no credit card).
2. Create a **project**, for example `slotsync`. Pick the **region** closest to
   your users and remember it. Use the same region for Render later (for
   example AWS Singapore ↔ Render Singapore, or AWS Frankfurt ↔ Render
   Frankfurt). The Postgres version can stay at the default.
3. Neon creates a database called `neondb` on the `main` branch. You don't need
   to create any tables: **SlotSync creates them itself on first start**.
4. Click **Connect** on the project dashboard. Keep **Connection pooling**
   turned **on**. The host name then contains `-pooler`, and the pooled
   connection handles more simultaneous visitors. Copy the connection string.
   It looks like:

   ```text
   postgresql://USER:PASSWORD@ep-xxxx-pooler.REGION.aws.neon.tech/neondb?sslmode=require&channel_binding=require
   ```

### Step 2: Try it locally against Neon (optional, recommended)

1. Copy `.env.example` to a new file named `.env`.
2. Paste the connection string after `DATABASE_URL=`, then save.
3. Run `npm start` (Windows: `npm.cmd start`) and open <http://localhost:3000>.
   The tables appear in Neon under **Tables** after the first start.

### Step 3: Put the code on GitHub (or GitLab / Bitbucket)

```bash
git init
git add .
git commit -m "SlotSync"
# create an empty repository on GitHub, then:
git remote add origin https://github.com/<you>/slotsync.git
git push -u origin main
```

Before pushing, run `git status` and check that **`.env` is not listed**
(`.gitignore` excludes it). Do commit `package-lock.json` and the `fonts/`
folder, because the PDF export needs them.

### Step 4: Create the Render web service

In the [Render Dashboard](https://dashboard.render.com): **New → Web Service**,
then connect your repository and fill in:

| Setting            | Value                                       |
| ------------------ | ------------------------------------------- |
| Language / Runtime | `Node`                                      |
| Region             | Same as (or closest to) your Neon region    |
| Build Command      | `npm install`                               |
| Start Command      | `npm start`                                 |
| Instance Type      | **Free**                                    |

Under **Environment Variables**, add:

| Key            | Value                                   |
| -------------- | --------------------------------------- |
| `DATABASE_URL` | your Neon connection string from Step 1 |

- **Don't set `PORT`.** Render provides it automatically.
- The Node version comes from `engines` in `package.json` (20.12 up to 26.x).
  To pin an exact version, add `NODE_VERSION`, for example `26.15.1`.
- Optional: under **Advanced → Health Check Path**, enter `/healthz`. That
  route doesn't touch the database, so health checks don't keep Neon awake.

No disk is needed, because all data lives in Neon.

### Step 5: Deploy and check

1. Click **Create Web Service**. The logs should end with
   `Listening on 0.0.0.0:10000, database: ep-xxxx-pooler.….neon.tech/neondb`.
   The password is never logged.
2. Open `https://<your-service>.onrender.com`, create a list, join it and check
   that the **Live** badge is green. Test with two browsers as described in
   [Testing in the browser](#testing-in-the-browser).
3. **Persistence test:** in Render choose **Manual Deploy → Deploy latest
   commit**. Your list is still there afterwards.

If the logs say `Could not start SlotSync: …`, the message tells you what's
wrong:

- **`DATABASE_URL is not set`:** the environment variable is missing.
- **`password authentication failed`:** the connection string was copied
  incorrectly. Copy it again from Neon.

### Things to know about the free plans

- **Render Free sleeps** after 15 minutes without visitors. The next visit
  takes about a minute while it wakes up. Open list pages show
  **Reconnecting…** and catch up automatically. Render gives 750 free hours per
  month.
- **Neon Free sleeps** after 5 minutes without queries. The first request
  after that takes a moment longer. Neon includes 1 GB of storage and 100
  compute-hours per project per month, which is plenty for a class project.
- **One Render instance.** Live updates are sent from the server's memory, so
  keep the service at 1 instance. Join and leave safety doesn't depend on this,
  because it's handled by the database.
- Free plans are for demos and projects, not important production data. Check
  the current limits on the Neon and Render pricing pages.
