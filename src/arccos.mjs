import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR, dashboardPath, localDate, mergeImport, readDashboard, withDataLock, writeJsonAtomic } from './store.mjs';

const API = 'https://api.arccosgolf.com';
const SIGN_IN = 'https://signin.arccosgolf.com/login';
const SCOPES = 'openid arccos/read:rounds arccos/read:clubs arccos/read:users';
const authFile = dir => join(dir, '.private', 'arccos-auth.json');

function tokenKey(env) {
  const value = env.RD4_TOKEN_KEY;
  if (!value) return null;
  const key = /^[a-f0-9]{64}$/i.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('RD4_TOKEN_KEY must contain a 32-byte encryption key.');
  return key;
}

async function saveAuth(credentials, env, dir) {
  const key = tokenKey(env);
  if (!key) throw new Error('Configure RD4_TOKEN_KEY before storing an OAuth connection.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
  await mkdir(join(dir, '.private'), { recursive: true });
  await writeJsonAtomic(authFile(dir), { version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), encrypted: body.toString('base64') });
}

async function loadAuth(env = process.env, dir = DATA_DIR) {
  const key = tokenKey(env);
  if (key) {
    try {
      const envelope = JSON.parse(await readFile(authFile(dir), 'utf8'));
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
      const contents = Buffer.concat([decipher.update(Buffer.from(envelope.encrypted, 'base64')), decipher.final()]);
      return { ...JSON.parse(contents.toString('utf8')), stored: true };
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('The encrypted Arccos connection could not be opened. Check the local encryption key.');
    }
  }
  if (env.ARCCOS_USER_ID && (env.ARCCOS_ACCESS_TOKEN || env.ARCCOS_REFRESH_TOKEN)) {
    return { userId: env.ARCCOS_USER_ID, accessToken: env.ARCCOS_ACCESS_TOKEN, refreshToken: env.ARCCOS_REFRESH_TOKEN, stored: false };
  }
  return null;
}

export async function arccosStatus(env = process.env, dir = DATA_DIR) {
  const dashboard = await readDashboard(dir);
  try {
    const auth = await loadAuth(env, dir);
    const canConnect = Boolean(env.ARCCOS_CLIENT_ID && env.ARCCOS_REDIRECT_URI && tokenKey(env));
    return {
      configured: Boolean(auth && !dashboard.sync.disconnected), canConnect,
      refreshable: Boolean(auth?.refreshToken && env.ARCCOS_CLIENT_ID),
      auto: Boolean(auth?.refreshToken && env.ARCCOS_CLIENT_ID && !dashboard.sync.disconnected && env.RD4_AUTO_SYNC !== '0'),
      webhookReady: Boolean(auth && !dashboard.sync.disconnected && typeof env.RD4_WEBHOOK_SECRET === 'string' && env.RD4_WEBHOOK_SECRET.length >= 32),
      disconnected: Boolean(dashboard.sync.disconnected), lastSuccessful: dashboard.sync.lastSuccessful
    };
  } catch (error) {
    return { configured: false, canConnect: false, auto: false, webhookReady: false, error: error.message };
  }
}

export function authorizationUrl(state, env = process.env) {
  if (!env.ARCCOS_CLIENT_ID || !env.ARCCOS_REDIRECT_URI || !tokenKey(env)) throw new Error('Approved client ID, registered redirect URI and a local encryption key are required.');
  const url = new URL(SIGN_IN);
  url.search = new URLSearchParams({ response_type: 'code', client_id: env.ARCCOS_CLIENT_ID, redirect_uri: env.ARCCOS_REDIRECT_URI, scope: SCOPES, state }).toString();
  return url.toString();
}

async function requestToken(parameters, env, fetcher) {
  if (!env.ARCCOS_CLIENT_ID) throw new Error('Arccos developer client ID is missing.');
  const body = new URLSearchParams({ ...parameters, client_id: env.ARCCOS_CLIENT_ID });
  if (env.ARCCOS_CLIENT_SECRET) body.set('client_secret', env.ARCCOS_CLIENT_SECRET);
  const response = await fetcher(`${API}/oauth2/token`, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Arccos authorization returned HTTP ${response.status}. Reconnect if the token has expired.`);
  const token = await response.json();
  if (!token.access_token) throw new Error('Arccos did not return an access token.');
  return token;
}

export async function completeAuthorization(code, env = process.env, dir = DATA_DIR, fetcher = fetch) {
  if (!code || !env.ARCCOS_REDIRECT_URI) throw new Error('The OAuth callback is missing its authorization code.');
  const token = await requestToken({ grant_type: 'authorization_code', code, redirect_uri: env.ARCCOS_REDIRECT_URI }, env, fetcher);
  // This ID token is received directly from the trusted HTTPS token endpoint and is used
  // only to discover the user ID, never as an API bearer credential.
  const payload = token.id_token?.split('.')[1];
  const userId = payload ? JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))['custom:arccosUserId'] : null;
  if (!userId) throw new Error('The Arccos response did not include the expected user ID.');
  const credentials = { userId, accessToken: token.access_token, refreshToken: token.refresh_token, expiresAt: Date.now() + (Number(token.expires_in) || 3600) * 1000 };
  await saveAuth(credentials, env, dir);
  await withDataLock(async () => {
    const state = await readDashboard(dir);
    state.sync.disconnected = false;
    state.sync.status = 'connected';
    state.sync.message = 'Approved OAuth connection saved locally. Ready to synchronize completed rounds.';
    await writeJsonAtomic(dashboardPath(dir), state);
  }, dir);
}

async function authorizeForSync(env, dir, fetcher) {
  const auth = await loadAuth(env, dir);
  if (!auth) return null;
  if (auth.accessToken && (auth.expiresAt > Date.now() + 60000 || (!auth.expiresAt && !auth.refreshToken))) return auth;
  if (!auth.refreshToken) return null;
  const token = await requestToken({ grant_type: 'refresh_token', refresh_token: auth.refreshToken }, env, fetcher);
  const updated = { ...auth, accessToken: token.access_token, refreshToken: token.refresh_token || auth.refreshToken, expiresAt: Date.now() + (Number(token.expires_in) || 3600) * 1000 };
  if (auth.stored || tokenKey(env)) {
    await saveAuth(updated, env, dir);
  } else if (token.refresh_token && token.refresh_token !== auth.refreshToken) {
    throw new Error('Arccos rotated its refresh credential. Configure encrypted token storage and reconnect before automatic synchronization.');
  }
  return updated;
}

async function apiGet(path, accessToken, fetcher) {
  const response = await fetcher(`${API}${path}`, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Arccos data API returned HTTP ${response.status}. Existing dashboard data is preserved.`);
  return response.json();
}

async function getPages(path, accessToken, fetcher, query = {}) {
  const results = [];
  let offset = 0;
  for (;;) {
    const params = new URLSearchParams({ ...query, limit: '100', offset: String(offset) });
    const page = await apiGet(`${path}?${params}`, accessToken, fetcher);
    if (!Array.isArray(page.results)) throw new Error('Arccos returned an unexpected paginated response.');
    results.push(...page.results);
    if (!page.paging?.next || page.results.length === 0) return results;
    const nextOffset = offset + page.results.length;
    if (nextOffset <= offset || nextOffset > 100000) throw new Error('Arccos pagination did not terminate as expected.');
    offset = nextOffset;
  }
}

const finite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
function comparison(value) {
  return finite(value) ?? finite(value?.actual);
}

export function normalizeArccosRound(round, detail, statsResponse, current, profile) {
  const id = String(round.roundId);
  const existing = current.rounds.find(row => row.arccosId === id);
  const played = Number(round.numberOfHoles);
  const holeDetails = Array.isArray(detail?.holes) ? detail.holes : [];
  const pars = holeDetails.map(hole => hole.mensPar === hole.womensPar ? finite(hole.mensPar) : null);
  const par = pars.length === played && pars.every(value => value !== null) ? pars.reduce((sum, value) => sum + value, 0) : null;
  const exactGoal = Number(statsResponse?.goalHandicap) === -Number(profile.goalHandicap);
  const stats = statsResponse?.stats;
  const facets = exactGoal ? {
    driving: comparison(stats?.driving?.strokesGained), approach: comparison(stats?.approach?.strokesGained),
    shortGame: comparison(stats?.short?.strokesGained), putting: comparison(stats?.putt?.strokesGained)
  } : {};
  const sg = exactGoal ? comparison(stats?.overall?.strokesGained) : null;
  const sourceFingerprint = JSON.stringify([round.endTime, round.totalScore, round.numberOfHoles, round.courseId, round.courseVersion, round.tee?.teeId]);
  const date = existing?.date || localDate(round.startTime, profile.timezone);
  const row = { date, course: existing?.course || round.courseName, holes: played, score: Number(round.totalScore), vsPar: par === null ? null : Number(round.totalScore) - par, sg, arccosId: id, tee: round.tee?.teeName, sourceCourseId: round.courseId, sourceFingerprint };
  if (existing?.sourceFingerprint && existing.sourceFingerprint !== sourceFingerprint && sg === null) row.clearSG = true;
  const roundDetail = {};
  if (stats) {
    roundDetail.score = row.score;
    roundDetail.putts = finite(stats.putt?.numberOfShots);
    roundDetail.shots = finite(stats.overall?.numberOfShots);
    for (const [key, item] of [['fairways', stats.driving?.hitFairways], ['gir', stats.approach?.greensInRegulation], ['upAndDown', stats.short?.upAndDown]]) {
      if (finite(item?.successes) !== null && finite(item?.chances) !== null) roundDetail[key] = { made: item.successes, chances: item.chances };
    }
    if (Object.values(facets).length && Object.values(facets).every(value => value !== null)) roundDetail.facets = facets;
  }
  // The API supplies shot records and penalty counts. Only display reconstructed
  // hole scores when the complete reconstruction agrees with the reported total.
  if (holeDetails.length === played && holeDetails.every(hole => Array.isArray(hole.shots) && hole.shots.every(shot => finite(shot.numberOfPenalties) !== null))) {
    const holeScores = holeDetails.map(hole => hole.shots.length + hole.shots.reduce((penalties, shot) => penalties + shot.numberOfPenalties, 0));
    if (holeScores.reduce((total, score) => total + score, 0) === row.score) {
      roundDetail.holeScores = holeScores;
      if (par !== null) roundDetail.holePars = pars;
      roundDetail.penalties = holeDetails.reduce((total, hole) => total + hole.shots.reduce((sum, shot) => sum + shot.numberOfPenalties, 0), 0);
      const holePutts = holeDetails.map(hole => hole.shots.filter(shot => shot.startTerrain === 'green').length);
      if (roundDetail.putts === holePutts.reduce((total, count) => total + count, 0)) roundDetail.holePutts = holePutts;
    }
  }
  return { row, detail: roundDetail };
}

function normalizeApiClubs(clubs, unit) {
  // The published club schema describes normalized distances but does not specify the unit.
  // Keep the verified dashboard distances until the approved connection establishes the unit.
  if (!['yards', 'meters'].includes(unit)) return null;
  const conversion = unit === 'meters' ? 1.0936133 : 1;
  const types = { driver: ['Driver', 'DR'], putter: ['Putter', 'PT'], pitchingwedge: ['Pitching Wedge', 'PW'], pw: ['Pitching Wedge', 'PW'] };
  return clubs.filter(club => club.status === 'paired').map(club => {
    const type = String(club.clubType).replace(/[_-]/g, ' ').trim();
    const key = type.toLowerCase().replace(/\s+/g, '');
    const numbered = /^(\d{1,2})(wood|hybrid|iron|w|h|i)$/.exec(key);
    const loft = /^(\d{2})(?:°|degree|wedge|degrees)?$/.exec(key);
    const category = numbered ? { w: 'Wood', h: 'Hybrid', i: 'Iron' }[numbered[2][0]] : null;
    const label = types[key] || (numbered ? [`${numbered[1]} ${category}`, `${numbered[1]}${category[0]}`] : loft ? [`${loft[1]}° Wedge`, `${loft[1]}°`] : [type, type.toUpperCase()]);
    const metric = finite(club.stats?.normalizedDistances?.average);
    return { type: label[0], short: label[1], make: club.make?.name || '', model: club.model?.name || '', yards: label[1] === 'PT' || metric === null ? null : Math.round(metric * conversion), shots: finite(club.stats?.numberOfShots) };
  });
}

export async function syncArccos({ env = process.env, dir = DATA_DIR, fetcher = fetch, forceRoundId = null, deletedRoundId = null, eventId = null } = {}) {
  return withDataLock(async () => {
    const before = await readDashboard(dir);
    if (before.sync.disconnected) throw new Error('The Arccos authorization was disconnected. Reconnect before synchronizing.');
    const auth = await authorizeForSync(env, dir, fetcher);
    if (!auth?.accessToken) throw new Error('Approved Arccos OAuth access is still required.');
    const prefix = `/v5/users/${encodeURIComponent(auth.userId)}`;
    const list = await getPages(`${prefix}/rounds`, auth.accessToken, fetcher);
    const completed = list.filter(round => round.endTime && Number.isFinite(round.totalScore) && Number.isFinite(round.numberOfHoles) && round.numberOfHoles > 0);
    const incoming = { rounds: [], roundDetails: {} };
    for (const round of completed) {
      const id = String(round.roundId);
      const old = before.rounds.find(value => value.arccosId === id);
      const fingerprint = JSON.stringify([round.endTime, round.totalScore, round.numberOfHoles, round.courseId, round.courseVersion, round.tee?.teeId]);
      if (old?.sourceFingerprint === fingerprint && id !== String(forceRoundId)) continue;
      const detail = await apiGet(`${prefix}/rounds/${encodeURIComponent(id)}`, auth.accessToken, fetcher);
      const stats = await apiGet(`${prefix}/rounds/${encodeURIComponent(id)}/stats?goalHandicap=${encodeURIComponent(-before.profile.goalHandicap)}`, auth.accessToken, fetcher);
      const normalized = normalizeArccosRound(round, detail, stats, before, before.profile);
      if (id === String(forceRoundId) && normalized.row.sg === null && old?.sourceFingerprint) normalized.row.clearSG = true;
      incoming.rounds.push(normalized.row);
      const prior = before.roundDetails[id] || {};
      const changed = old && (old.score !== normalized.row.score || old.holes !== normalized.row.holes || (old.sourceFingerprint && old.sourceFingerprint !== fingerprint));
      if (changed || (id === String(forceRoundId) && old?.sourceFingerprint)) {
        for (const key of ['holeScores','holePars','holePutts','facets','approachBuckets','girHoles']) {
          if (Object.hasOwn(prior,key) && !Object.hasOwn(normalized.detail,key)) normalized.detail[key] = null;
        }
      }
      incoming.roundDetails[id] = normalized.detail;
    }
    // The approved clubs scope may be absent. A round refresh still succeeds without it.
    let clubNote = '';
    try {
      const clubs = await getPages(`${prefix}/clubs`, auth.accessToken, fetcher, { status: 'paired', numberOfShots: '100' });
      const normalized = normalizeApiClubs(clubs, env.ARCCOS_DISTANCE_UNIT);
      if (normalized?.length) incoming.clubs = normalized;
      else clubNote = ' Club distances retain their verified snapshot until API units are confirmed.';
    } catch (error) {
      clubNote = ' Club refresh unavailable; previous club distances retained.';
    }
    const now = new Date();
    const result = mergeImport(before, incoming, { source: 'arccos_api', now });
    const present = new Set(completed.map(round => String(round.roundId)));
    if (deletedRoundId && !present.has(String(deletedRoundId))) {
      const deleted = result.state.rounds.find(row => row.arccosId === String(deletedRoundId));
      if (deleted) deleted.removedAt = now.toISOString();
    }
    for (const row of result.state.rounds) {
      if (row.arccosId && present.has(String(row.arccosId))) delete row.removedAt;
    }
    result.state.sources.arccos.mode = 'official_api';
    result.state.sources.arccos.asOf = localDate(now, before.profile.timezone);
    result.state.sources.arccos.note = 'Completed rounds synchronized through the approved read-only Arccos API. Dashboard-only metrics retain their last verified date.';
    result.state.sync.lastAttempt = now.toISOString();
    result.state.sync.lastSuccessful = now.toISOString();
    result.state.sync.status = 'current';
    result.state.sync.message = `Arccos checked ${completed.length} completed rounds. ${result.added} added, ${result.revised} revised.${clubNote}`;
    if (eventId) result.state.sync.processedEvents = [...new Set([...(result.state.sync.processedEvents || []), eventId])].slice(-1000);
    await writeJsonAtomic(dashboardPath(dir), result.state);
    return result;
  }, dir);
}

export function normalizeWebhook(event) {
  if ((event?.eventVersion ?? 1) !== 1) return null;
  const type = event?.eventType;
  if (!['postRound', 'patchRound', 'deleteRound', 'accountDisconnected'].includes(type)) return null;
  const body = event.eventBody || event;
  if (!body.userId) return null;
  if (['postRound', 'patchRound'].includes(type) && body.isEnded !== true) return null;
  if (type !== 'accountDisconnected' && !body.roundId) return null;
  return { eventId: event.eventId ? String(event.eventId) : null, type, userId: String(body.userId), roundId: body.roundId ? String(body.roundId) : null };
}

export async function acceptWebhook(raw, { env = process.env, dir = DATA_DIR } = {}) {
  const event = normalizeWebhook(raw);
  if (!event) return { ignored: true };
  const auth = await loadAuth(env, dir);
  if (!auth || auth.userId !== event.userId) return { ignored: true };
  return withDataLock(async () => {
    const state = await readDashboard(dir);
    if (event.eventId && (state.sync.processedEvents || []).includes(event.eventId)) return { duplicate: true };
    if (event.type === 'accountDisconnected') {
      state.sync.disconnected = true;
      state.sync.status = 'disconnected';
      state.sync.message = 'Arccos disconnected this OAuth connection. The existing dashboard snapshot remains available.';
      if (event.eventId) state.sync.processedEvents = [...(state.sync.processedEvents || []), event.eventId].slice(-1000);
    } else {
      const pending = state.sync.pendingEvents || [];
      if (event.eventId && pending.some(item => item.eventId === event.eventId)) return { duplicate: true };
      pending.push({ eventId: event.eventId || randomBytes(16).toString('hex'), type: event.type, roundId: event.roundId });
      state.sync.pendingEvents = pending;
    }
    await writeJsonAtomic(dashboardPath(dir), state);
    return { accepted: true };
  }, dir);
}

export async function processNextEvent(options = {}) {
  const dir = options.dir || DATA_DIR;
  const state = await readDashboard(dir);
  const event = state.sync.pendingEvents?.[0];
  if (!event || state.sync.disconnected) return false;
  if (!(state.sync.processedEvents || []).includes(event.eventId)) {
    await syncArccos({ ...options, dir, eventId: event.eventId, forceRoundId: event.roundId, deletedRoundId: event.type === 'deleteRound' ? event.roundId : null });
  }
  await withDataLock(async () => {
    const current = await readDashboard(dir);
    current.sync.pendingEvents = (current.sync.pendingEvents || []).filter(item => item.eventId !== event.eventId);
    await writeJsonAtomic(dashboardPath(dir), current);
  }, dir);
  return true;
}
