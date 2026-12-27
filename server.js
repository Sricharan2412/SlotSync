// server.js
// A tiny web server using Node's built-in modules.
// Start it with:  npm start   (or: node server.js)

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Load settings such as DATABASE_URL from a .env file, if there is one.
// Variables that are already set (e.g. on Render) are not overwritten.
try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

const db = require('./database');
const pdf = require('./pdf');

// Hosts like Render tell the app which port to use through PORT.
// Locally we fall back to 3000.
const PORT = Number(process.env.PORT) || 3000;
// 0.0.0.0 means "accept connections on every network interface", which
// hosting platforms need. It also lets phones on your Wi-Fi reach the app.
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const COOKIE_NAME = 'slotsync_id';

// Which "Content-Type" header to send for each file extension.
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

// ---------- Helper functions ----------

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function sendFile(res, filePath) {
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const type = MIME_TYPES[path.extname(filePath)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    res.end(content);
  });
}

// Reads the request body and parses it as JSON (max ~100 KB).
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 100_000) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

// Checks the form data. Returns { error } or { value }.
function validateList(data) {
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  const description = typeof data.description === 'string' ? data.description.trim() : '';
  let capacity = data.capacity;

  if (!title) return { error: 'Title is required.' };
  if (title.length > 100) return { error: 'Title must be 100 characters or less.' };
  if (description.length > 1000) return { error: 'Description must be 1000 characters or less.' };

  if (capacity === '' || capacity === null || capacity === undefined) {
    capacity = null; // capacity is optional
  } else {
    capacity = Number(capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10000) {
      return { error: 'Capacity must be a whole number between 1 and 10000.' };
    }
  }

  return { value: { title, description, capacity } };
}

function validateName(data) {
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name) return { error: 'Please enter your name.' };
  if (name.length > 50) return { error: 'Name must be 50 characters or less.' };
  return { value: name };
}

// Behind a hosting proxy (Render, Heroku, ...) the browser talks HTTPS to the
// proxy, and the proxy tells us so with the X-Forwarded-Proto header.
function isHttps(req) {
  return (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

// Each browser gets a random id stored in a cookie. That's how we know
// which entry belongs to whom. HttpOnly means page scripts can't read it.
function getClientId(req, res) {
  const cookies = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key) cookies[key] = rest.join('=');
  }

  let id = cookies[COOKIE_NAME];
  if (!id || !/^[A-Za-z0-9_-]{20,64}$/.test(id)) {
    id = crypto.randomBytes(18).toString('base64url');
    const oneYear = 60 * 60 * 24 * 365;
    // "Secure" = only send the cookie over HTTPS (added when hosted with HTTPS).
    const secure = isHttps(req) ? '; Secure' : '';
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${id}; Path=/; Max-Age=${oneYear}; HttpOnly; SameSite=Lax${secure}`
    );
  }
  return id;
}

// ---------- Live updates (Server-Sent Events) ----------

// For each list slug, the set of browsers currently watching it:
//   "aB3xK9_q" -> Set { { res, clientId }, ... }
// Keeping one set per list means updates for one list never reach another.
const watchers = new Map();

// Database reads take a moment, so updates for one list are sent one after
// another (a queue per list). That way nobody gets an older version of the
// list after a newer one.
const updateQueues = new Map();
let shuttingDown = false;

function queueUpdate(slug, task) {
  const previous = updateQueues.get(slug) || Promise.resolve();
  const next = previous.then(task).catch((err) => {
    if (!shuttingDown) console.error('Live update failed:', err.message);
  });
  updateQueues.set(slug, next);
  next.then(() => {
    if (updateQueues.get(slug) === next) updateQueues.delete(slug);
  });
}

// Sends the latest list to some watchers. Each watcher gets its own copy
// so that "isMe" and "me" (their own status) are correct for them.
async function sendUpdate(slug, targets) {
  const open = targets.filter((w) => !w.res.writableEnded && !w.res.destroyed);
  if (open.length === 0) return;
  const snapshot = await db.getListSnapshot(slug); // one database read for everyone
  if (!snapshot) return;
  for (const watcher of open) {
    const list = db.pageFromSnapshot(snapshot, watcher.clientId);
    watcher.res.write(`event: update\ndata: ${JSON.stringify(list)}\n\n`);
  }
}

// Tells everyone watching a list that something changed.
function broadcast(slug) {
  queueUpdate(slug, () => sendUpdate(slug, [...(watchers.get(slug) || [])]));
}

function startEventStream(req, res, slug, clientId) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    // Tells proxies not to hold back (buffer) live updates.
    'X-Accel-Buffering': 'no',
  });
  // Ask the browser to wait 3 seconds before reconnecting after a drop.
  res.write('retry: 3000\n\n');

  const watcher = { res, clientId };
  if (!watchers.has(slug)) watchers.set(slug, new Set());
  watchers.get(slug).add(watcher);

  // Send the current state right away (also catches up after a reconnect).
  queueUpdate(slug, () => sendUpdate(slug, [watcher]));

  req.on('close', () => {
    const set = watchers.get(slug);
    if (!set) return;
    set.delete(watcher);
    if (set.size === 0) watchers.delete(slug);
  });
}

// A comment line every 25 seconds keeps idle connections from being closed
// by proxies or the browser.
setInterval(() => {
  for (const set of watchers.values()) {
    for (const watcher of set) {
      if (!watcher.res.writableEnded && !watcher.res.destroyed) watcher.res.write(': ping\n\n');
    }
  }
}, 25_000);

// ---------- Routes ----------

async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const clientId = getClientId(req, res);

  // API: create a new list
  if (req.method === 'POST' && pathname === '/api/lists') {
    let data;
    try {
      data = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const result = validateList(data);
    if (result.error) return sendJson(res, 400, { error: result.error });

    const list = await db.createList(result.value);
    return sendJson(res, 201, list);
  }

  // API routes for one list:
  //   GET    /api/lists/<slug>        -> list + participants
  //   POST   /api/lists/<slug>/join   -> join (or waitlist)
  //   PATCH  /api/lists/<slug>/me     -> change my name
  //   DELETE /api/lists/<slug>/me     -> leave the list
  //   GET    /api/lists/<slug>/events -> live updates (Server-Sent Events)
  //   GET    /api/lists/<slug>/pdf    -> download the list as a PDF
  const apiMatch = pathname.match(/^\/api\/lists\/([A-Za-z0-9_-]+)(?:\/(join|me|events|pdf))?$/);
  if (apiMatch) {
    const slug = apiMatch[1];
    const action = apiMatch[2] || '';
    const notFound = () => sendJson(res, 404, { error: 'List not found.' });

    if (req.method === 'GET' && action === '') {
      const list = await db.getListPage(slug, clientId);
      return list ? sendJson(res, 200, list) : notFound();
    }

    if (req.method === 'GET' && action === 'events') {
      if (!(await db.getListBySlug(slug))) return notFound();
      return startEventStream(req, res, slug, clientId);
    }

    if (req.method === 'GET' && action === 'pdf') {
      const list = await db.getListPage(slug, null);
      if (!list) return notFound();
      if (!pdf.isAvailable()) {
        return sendJson(res, 503, {
          error: 'PDF export is not installed. Run "npm install" and restart the server.',
        });
      }

      // Never draw boxes or "?" instead of names: tell the browser to use print instead.
      const unsupported = pdf.findUnsupportedCharacters(list);
      if (unsupported.length > 0) {
        // Don't list invisible characters (e.g. the variation selector after ❤).
        const visible = unsupported.filter((char) => !/[\p{M}\p{Cf}\uFE00-\uFE0F]/u.test(char));
        const examples = visible.length > 0 ? ` (${visible.slice(0, 10).join(' ')})` : '';
        return sendJson(res, 422, {
          error:
            `The PDF can't show some characters in this list${examples}. ` +
            'Use "Print / Save as PDF" instead, which supports every language and emoji.',
          unsupported,
        });
      }

      const protocol = isHttps(req) ? 'https' : 'http';
      const shareUrl = `${protocol}://${req.headers.host || `localhost:${PORT}`}/list/${slug}`;
      const file = await pdf.createListPdf(list, shareUrl);
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="slotsync-${slug}.pdf"`,
        'Content-Length': file.length,
        'Cache-Control': 'no-store',
      });
      return res.end(file);
    }

    if ((req.method === 'POST' && action === 'join') || (req.method === 'PATCH' && action === 'me')) {
      let data;
      try {
        data = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
      const name = validateName(data);
      if (name.error) return sendJson(res, 400, { error: name.error });

      if (action === 'join') {
        const result = await db.joinList(slug, clientId, name.value);
        if (!result) return notFound();
        if (!result.alreadyJoined) broadcast(slug);
        return sendJson(res, result.alreadyJoined ? 200 : 201, {
          ...result,
          list: await db.getListPage(slug, clientId),
        });
      }

      const result = await db.renameEntry(slug, clientId, name.value);
      if (!result) return notFound();
      if (!result.updated) return sendJson(res, 404, { error: "You haven't joined this list." });
      broadcast(slug);
      return sendJson(res, 200, { list: await db.getListPage(slug, clientId) });
    }

    if (req.method === 'DELETE' && action === 'me') {
      const result = await db.leaveList(slug, clientId);
      if (!result) return notFound();
      if (!result.left) return sendJson(res, 404, { error: "You haven't joined this list." });
      broadcast(slug);
      return sendJson(res, 200, { ...result, list: await db.getListPage(slug, clientId) });
    }

    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  // Health check for hosting platforms (Render's "Health Check Path").
  if (pathname === '/healthz') {
    return sendJson(res, 200, { ok: true });
  }

  // Shareable list page: /list/<slug> uses the same HTML page,
  // and app.js decides what to show based on the URL.
  if (pathname === '/' || /^\/list\/[A-Za-z0-9_-]+\/?$/.test(pathname)) {
    return sendFile(res, path.join(PUBLIC_DIR, 'index.html'));
  }

  // Static files (style.css, app.js, ...). Make sure the path stays inside /public.
  const filePath = path.join(PUBLIC_DIR, path.normalize(pathname));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }
  return sendFile(res, filePath);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Something went wrong.' });
  });
});

// Connect to PostgreSQL and create the tables first, then accept visitors.
async function start() {
  try {
    await db.init();
  } catch (err) {
    console.error(`Could not start SlotSync: ${err.message}`);
    await db.close();
    process.exit(1);
  }
  server.listen(PORT, HOST, () => {
    console.log(`SlotSync is running at http://localhost:${PORT}`);
    console.log(`Listening on ${HOST}:${PORT}, database: ${db.describeDatabase()}`);
  });
}

start();

// Hosts send SIGTERM before a restart or redeploy (Ctrl+C sends SIGINT).
// Close live connections and the database cleanly, then exit.
function shutDown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down...`);
  for (const set of watchers.values()) {
    for (const watcher of set) watcher.res.end();
  }
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
  // Don't wait forever if a request is stuck.
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutDown('SIGTERM'));
process.on('SIGINT', () => shutDown('SIGINT'));
