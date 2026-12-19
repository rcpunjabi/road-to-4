import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { DATA_DIR, ROOT, dashboardPath, importFileContents, readDashboard, withDataLock, writeJsonAtomic } from './src/store.mjs';
import { acceptWebhook, arccosStatus, authorizationUrl, completeAuthorization, processNextEvent, syncArccos } from './src/arccos.mjs';
import { discoverNewCourses, saveCourseMatch, searchCourses } from './src/opengolf.mjs';
import { buildDashboard, dashboardData } from './src/build.mjs';

const port = Number(process.env.RD4_PORT || 4174);
const origin = `http://127.0.0.1:${port}`;
const hostNames = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
const inbox = join(DATA_DIR, 'inbox');
const imported = join(DATA_DIR, 'imported');
const oauthStates = new Map();
let operations = Promise.resolve();

// All state-changing actions run serially, and the store also protects against a CLI writer.
function serial(work) {
  const next = operations.catch(() => {}).then(work);
  operations = next.catch(() => {});
  return next;
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}

async function bodyJson(req, limit = 8 * 1024 * 1024) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new Error('A JSON request is required.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('The import exceeds the 8 MiB limit. Split larger files into sessions.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function localOrigin(req) {
  return !req.headers.origin || req.headers.origin === origin || req.headers.origin === `http://localhost:${port}`;
}

function webhookSecretMatches(path) {
  const secret = process.env.RD4_WEBHOOK_SECRET;
  if (typeof secret !== 'string' || secret.length < 32) return false;
  const left = Buffer.from(path), right = Buffer.from(`/webhooks/arccos/${secret}`);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function runSync() {
  const result = await syncArccos();
  await discoverNewCourses();
  await buildDashboard();
  return result.state.sync.message;
}

async function recordFailure(error) {
  try {
    await withDataLock(async () => {
      const state = await readDashboard();
      state.sync.lastAttempt = new Date().toISOString();
      state.sync.status = 'error';
      state.sync.message = error.message;
      await writeJsonAtomic(dashboardPath(), state);
    });
    await buildDashboard();
  } catch { /* A concurrent operation may own the lock. Its completed state remains authoritative. */ }
}

const seenInbox = new Map();
async function scanInbox() {
  const files = await readdir(inbox, { withFileTypes: true });
  for (const entry of files) {
    if (!entry.isFile() || !/\.(csv|json)$/i.test(entry.name)) continue;
    const path = join(inbox, entry.name);
    const signature = await stat(path).then(s => `${s.size}:${s.mtimeMs}`);
    const previous = seenInbox.get(entry.name);
    if (previous?.signature !== signature) { seenInbox.set(entry.name, { signature }); continue; }
    if (previous?.failed) continue;
    try {
      const result = await importFileContents(await readFile(path, 'utf8'), entry.name);
      const archived = join(imported, `${Date.now()}-${entry.name}`);
      await rename(path, archived);
      seenInbox.delete(entry.name);
      if (result.summary.rounds) await discoverNewCourses();
      await buildDashboard();
      console.log(`Imported ${entry.name}`);
    } catch (error) {
      seenInbox.set(entry.name, { signature, failed: true });
      console.warn(`Import ${entry.name} needs attention: ${error.message}`);
    }
  }
}

await mkdir(inbox, { recursive: true });
await mkdir(imported, { recursive: true });
await buildDashboard();

const server = createServer(async (req, res) => {
  if (!hostNames.has(req.headers.host)) { json(res, 403, { error: 'Road to 4 is a private loopback service.' }); return; }
  const url = new URL(req.url, origin);
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      const page = await readFile(join(ROOT, 'road-to-4.html'));
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'"
      });
      res.end(page);
    } else if (req.method === 'GET' && url.pathname === '/api/data') {
      const [data, connection] = await Promise.all([dashboardData(), arccosStatus()]);
      json(res, 200, { ...data, connection });
    } else if (req.method === 'POST' && url.pathname === '/api/import' && localOrigin(req)) {
      const { filename, text, options } = await bodyJson(req);
      if (typeof filename !== 'string' || typeof text !== 'string' || !/\.(csv|json)$/i.test(filename)) throw new Error('Choose a CSV or JSON file.');
      const result = await serial(async () => {
        const importedData = await importFileContents(text, basename(filename), DATA_DIR, options || {});
        if (importedData.summary.rounds) await discoverNewCourses();
        await buildDashboard();
        return importedData;
      });
      json(res, 200, { added: result.added, revised: result.revised, summary: result.summary });
    } else if (req.method === 'POST' && url.pathname === '/api/sync' && localOrigin(req)) {
      const status = await arccosStatus();
      if (!status.configured) { json(res, 409, { error: 'Arccos has not issued and authorized API credentials yet. The existing snapshot is available.' }); return; }
      try { json(res, 200, { message: await serial(runSync) }); }
      catch (error) { await recordFailure(error); json(res, 502, { error: error.message }); }
    } else if (req.method === 'POST' && url.pathname === '/api/courses/search' && localOrigin(req)) {
      const { query, state, city } = await bodyJson(req);
      if (typeof query !== 'string' || query.length > 200) throw new Error('Enter a public course name.');
      json(res, 200, { courses: await searchCourses(query, { state, city }) });
    } else if (req.method === 'POST' && url.pathname === '/api/courses/match' && localOrigin(req)) {
      const { course, id } = await bodyJson(req);
      const state = await readDashboard();
      if (!state.rounds.some(round => round.course === course)) throw new Error('Choose a course from your round history.');
      const result = await serial(async () => { const card = await saveCourseMatch(course, id); await buildDashboard(); return card; });
      json(res, 200, { course: result });
    } else if (req.method === 'GET' && url.pathname === '/oauth/arccos/start') {
      const state = randomBytes(32).toString('base64url');
      oauthStates.set(state, Date.now() + 10 * 60 * 1000);
      const target = authorizationUrl(state);
      res.writeHead(302, { Location: target, 'Cache-Control': 'no-store' }); res.end();
    } else if (req.method === 'GET' && url.pathname === '/oauth/arccos/callback') {
      const state = url.searchParams.get('state');
      const expiry = oauthStates.get(state);
      oauthStates.delete(state);
      if (!expiry || expiry < Date.now() || url.searchParams.has('error')) { json(res, 400, { error: 'The OAuth authorization did not complete. Return to Road to 4 and start a new connection.' }); return; }
      await serial(async () => { await completeAuthorization(url.searchParams.get('code')); await buildDashboard(); });
      res.writeHead(302, { Location: '/#sync', 'Cache-Control': 'no-store' }); res.end();
      void serial(runSync).catch(recordFailure);
    } else if (req.method === 'POST' && webhookSecretMatches(url.pathname)) {
      const raw = await bodyJson(req, 64 * 1024);
      // Acknowledge only after the event is stored durably. The API is re-read outside the inbound request.
      const accepted = await serial(() => acceptWebhook(raw));
      json(res, 202, accepted);
      void serial(async () => { if (await processNextEvent()) { await discoverNewCourses(); await buildDashboard(); } }).catch(recordFailure);
    } else json(res, 404, { error: 'Page or action not found.' });
  } catch (error) {
    if (!res.headersSent) json(res, 400, { error: error.message });
    else res.end();
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Road to 4 is running privately at ${origin}`));

let watchBusy = false;
setInterval(async () => {
  if (watchBusy) return;
  watchBusy = true;
  try { await serial(async () => { await scanInbox(); if (await processNextEvent()) { await discoverNewCourses(); await buildDashboard(); } }); }
  catch (error) { console.warn(error.message); }
  finally { watchBusy = false; }
}, 15000).unref();

let pollBusy = false;
const interval = Math.max(5, Number(process.env.RD4_SYNC_MINUTES || 15) || 15) * 60000;
async function poll() {
  if (pollBusy) return;
  const status = await arccosStatus();
  if (!status.auto) return;
  pollBusy = true;
  try { await serial(runSync); } catch (error) { await recordFailure(error); }
  finally { pollBusy = false; }
}
setInterval(poll, interval).unref();
void poll();
