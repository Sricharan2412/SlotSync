// database.js
// All the PostgreSQL code lives here, so server.js stays simple.
// The app connects to the database given in the DATABASE_URL environment
// variable, for example a free Neon database.

const { Pool } = require('pg');
const crypto = require('node:crypto');

let pool = null;

// Turns DATABASE_URL into options for the "pg" connection pool.
function connectionOptions(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    // Never print the URL itself: it contains the database password.
    throw new Error('DATABASE_URL is not a valid postgres:// or postgresql:// URL.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must start with postgres:// or postgresql://');
  }

  // Neon's URLs say sslmode=require. The pg library already treats that as
  // "verify-full" (encrypted + certificate checked), so say so explicitly to
  // avoid a warning on every start.
  const sslmode = url.searchParams.get('sslmode');
  if (sslmode === 'prefer' || sslmode === 'require' || sslmode === 'verify-ca') {
    url.searchParams.set('sslmode', 'verify-full');
  }

  // Neon's URLs may also say channel_binding=require (extra login protection).
  const channelBinding = url.searchParams.get('channel_binding') === 'require';
  url.searchParams.delete('channel_binding');

  return {
    connectionString: url.toString(),
    enableChannelBinding: channelBinding,
    // Free databases allow a limited number of connections, so keep it small.
    max: Number(process.env.PG_POOL_MAX) || 5,
    // A sleeping Neon database can take a few seconds to wake up.
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 30_000,
  };
}

// A safe description for logs: host and database name, never the password.
function describeDatabase() {
  try {
    const url = new URL(process.env.DATABASE_URL);
    return `${url.hostname}${url.pathname}`;
  } catch {
    return '(unknown)';
  }
}

// Runs fn(client) inside a transaction on one connection.
async function transaction(fn) {
  const client = await pool.connect();
  let broken = null;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      broken = rollbackErr; // don't reuse a broken connection
    }
    throw err;
  } finally {
    client.release(broken || undefined);
  }
}

// Connects to the database and creates the tables the first time the app runs.
async function init() {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      'DATABASE_URL is not set. Put your PostgreSQL connection string in a .env file ' +
        '(see .env.example) or set it as an environment variable.'
    );
  }

  pool = new Pool(connectionOptions(process.env.DATABASE_URL));

  // An idle connection can be closed by the server (e.g. when Neon goes to
  // sleep). Log it instead of crashing; the pool simply opens a new one.
  pool.on('error', (err) => {
    console.error('Idle database connection closed:', err.message);
  });

  await transaction(async (client) => {
    // Names can use any language or emoji, which needs a UTF8 database
    // (Neon always uses UTF8; some local installs don't).
    const { rows } = await client.query('SHOW server_encoding');
    if (rows[0].server_encoding !== 'UTF8') {
      console.warn(
        `Warning: the database uses ${rows[0].server_encoding} encoding. ` +
          'Names with emoji or some languages may fail to save. Use a UTF8 database.'
      );
    }

    // If two copies of the app start at once (e.g. during a deploy),
    // this lock makes them create the tables one after the other.
    await client.query('SELECT pg_advisory_xact_lock(4215001)');

    await client.query(`
      CREATE TABLE IF NOT EXISTS lists (
        id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        slug        TEXT        NOT NULL UNIQUE,
        title       TEXT        NOT NULL,
        description TEXT        NOT NULL DEFAULT '',
        capacity    INTEGER,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    // One row per person on a list. "id" grows with every insert,
    // so ordering by id gives us arrival order.
    // UNIQUE (list_id, client_id) means one browser can only join a list once.
    await client.query(`
      CREATE TABLE IF NOT EXISTS participants (
        id         BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        list_id    BIGINT      NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
        client_id  TEXT        NOT NULL,
        name       TEXT        NOT NULL,
        status     TEXT        NOT NULL CHECK (status IN ('confirmed', 'waitlisted')),
        joined_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (list_id, client_id)
      )
    `);
  });
}

// Makes a short, random, URL-safe id such as "aB3xK9_q".
function makeSlug() {
  return crypto.randomBytes(6).toString('base64url');
}

// The columns the browser gets for a list. created_at keeps the same
// "YYYY-MM-DD HH:MM:SS" (UTC) format the app has always used.
const LIST_COLUMNS = `slug, title, description, capacity,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') AS created_at`;

async function createList({ title, description, capacity }) {
  // A collision is extremely unlikely, but retry a few times just in case.
  for (let attempt = 0; attempt < 5; attempt++) {
    const { rows } = await pool.query(
      `INSERT INTO lists (slug, title, description, capacity) VALUES ($1, $2, $3, $4)
       ON CONFLICT (slug) DO NOTHING
       RETURNING ${LIST_COLUMNS}`,
      [makeSlug(), title, description, capacity]
    );
    if (rows.length > 0) return rows[0];
  }
  throw new Error('Could not generate a unique link. Please try again.');
}

async function getListBySlug(slug) {
  const { rows } = await pool.query(`SELECT ${LIST_COLUMNS} FROM lists WHERE slug = $1`, [slug]);
  return rows[0];
}

// ---------- Participants ----------

// Finds a list and LOCKS its row until the transaction ends. Every join and
// leave on the same list must wait for this lock, so two people can never
// count the free spots at the same time (no overbooking).
async function lockList(client, slug) {
  const { rows } = await client.query(
    'SELECT id, capacity FROM lists WHERE slug = $1 FOR UPDATE',
    [slug]
  );
  return rows[0];
}

async function findEntry(client, listId, clientId) {
  const { rows } = await client.query(
    'SELECT id, name, status FROM participants WHERE list_id = $1 AND client_id = $2',
    [listId, clientId]
  );
  return rows[0];
}

async function hasFreeSpot(client, list) {
  if (list.capacity === null) return true; // no capacity = unlimited
  const { rows } = await client.query(
    "SELECT COUNT(*)::int AS count FROM participants WHERE list_id = $1 AND status = 'confirmed'",
    [list.id]
  );
  return rows[0].count < list.capacity;
}

// Info about the current browser's own entry (or null if not joined).
async function describeEntry(client, listId, entry) {
  if (!entry) return null;
  const me = { name: entry.name, status: entry.status };
  if (entry.status === 'waitlisted') {
    const { rows } = await client.query(
      `SELECT COUNT(*)::int AS position FROM participants
       WHERE list_id = $1 AND status = 'waitlisted' AND id <= $2`,
      [listId, entry.id]
    );
    me.position = rows[0].position;
  }
  return me;
}

// Loads a list and everyone on it with two queries. Live updates use this
// once per change and then build a personal page for each viewer.
async function getListSnapshot(slug) {
  const { rows: lists } = await pool.query(
    `SELECT id, ${LIST_COLUMNS} FROM lists WHERE slug = $1`,
    [slug]
  );
  if (lists.length === 0) return null;
  const { id, ...list } = lists[0];

  const { rows: entries } = await pool.query(
    'SELECT name, status, client_id FROM participants WHERE list_id = $1 ORDER BY id',
    [id]
  );
  return { list, entries };
}

// Everything the list page needs for one viewer. client_id is never sent to the browser.
function pageFromSnapshot(snapshot, clientId) {
  if (!snapshot) return null;
  const confirmed = [];
  const waitlist = [];
  let me = null;

  for (const row of snapshot.entries) {
    const isMe = clientId !== null && row.client_id === clientId;
    const group = row.status === 'confirmed' ? confirmed : waitlist;
    group.push({ name: row.name, isMe });
    if (isMe) {
      me = { name: row.name, status: row.status };
      if (row.status === 'waitlisted') me.position = waitlist.length;
    }
  }
  return { ...snapshot.list, confirmed, waitlist, me };
}

async function getListPage(slug, clientId) {
  return pageFromSnapshot(await getListSnapshot(slug), clientId);
}

// Returns null if the list doesn't exist.
async function joinList(slug, clientId, name) {
  return transaction(async (client) => {
    const list = await lockList(client, slug);
    if (!list) return null;

    // Same browser submitting again: don't add a second entry.
    const existing = await findEntry(client, list.id, clientId);
    if (existing) {
      return { alreadyJoined: true, me: await describeEntry(client, list.id, existing) };
    }

    const status = (await hasFreeSpot(client, list)) ? 'confirmed' : 'waitlisted';
    await client.query(
      'INSERT INTO participants (list_id, client_id, name, status) VALUES ($1, $2, $3, $4)',
      [list.id, clientId, name, status]
    );
    const entry = await findEntry(client, list.id, clientId);
    return { alreadyJoined: false, me: await describeEntry(client, list.id, entry) };
  });
}

// Returns null if the list doesn't exist, otherwise { updated: true/false }.
async function renameEntry(slug, clientId, name) {
  const { rows } = await pool.query('SELECT id FROM lists WHERE slug = $1', [slug]);
  if (rows.length === 0) return null;
  const result = await pool.query(
    'UPDATE participants SET name = $1 WHERE list_id = $2 AND client_id = $3',
    [name, rows[0].id, clientId]
  );
  return { updated: result.rowCount > 0 };
}

// Returns null if the list doesn't exist, otherwise { left, promoted }.
// "promoted" is the name of the person moved off the waitlist, if any.
async function leaveList(slug, clientId) {
  return transaction(async (client) => {
    const list = await lockList(client, slug);
    if (!list) return null;

    const entry = await findEntry(client, list.id, clientId);
    if (!entry) return { left: false, promoted: null };

    await client.query('DELETE FROM participants WHERE id = $1', [entry.id]);

    let promoted = null;
    if (entry.status === 'confirmed' && (await hasFreeSpot(client, list))) {
      const { rows } = await client.query(
        `SELECT id, name FROM participants
         WHERE list_id = $1 AND status = 'waitlisted' ORDER BY id LIMIT 1`,
        [list.id]
      );
      if (rows.length > 0) {
        await client.query("UPDATE participants SET status = 'confirmed' WHERE id = $1", [rows[0].id]);
        promoted = rows[0].name;
      }
    }
    return { left: true, promoted };
  });
}

// Closes all database connections (used when the server shuts down).
async function close() {
  if (!pool || pool.ended) return;
  try {
    await pool.end();
  } catch {
    // already closed
  }
}

module.exports = {
  init,
  describeDatabase,
  createList,
  getListBySlug,
  getListSnapshot,
  pageFromSnapshot,
  getListPage,
  joinList,
  renameEntry,
  leaveList,
  close,
};
