import { mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.RD4_DATA_DIR || join(ROOT, 'data');
export const dashboardPath = (dir = DATA_DIR) => join(dir, 'dashboard.json');
export const coursePath = (dir = DATA_DIR) => join(dir, 'opengolf.json');

export async function readJson(path) {
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
}

export async function readDashboard(dir = DATA_DIR) {
  return readJson(dashboardPath(dir));
}

export async function readCourses(dir = DATA_DIR) {
  return readJson(coursePath(dir));
}

export async function writeJsonAtomic(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const staging = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(staging, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    await rename(staging, path);
  } finally {
    await unlink(staging).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

// The lock protects updates made concurrently by the server, the CLI and the import watcher.
// A crash leaves the lock in place so a second writer cannot silently overwrite a pending update.
export async function withDataLock(work, dir = DATA_DIR) {
  await mkdir(dir, { recursive: true });
  const path = join(dir, 'dashboard.lock');
  let handle;
  try {
    handle = await open(path, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another dashboard update is running. Retry when it completes.');
    throw error;
  }
  try {
    await handle.writeFile(`${process.pid}\n`);
    return await work();
  } finally {
    await handle.close();
    await unlink(path);
  }
}

export function localDate(timestamp = new Date(), timezone = 'America/Chicago') {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(timestamp));
  const get = name => parts.find(part => part.type === name)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function parseDate(input) {
  const text = String(input ?? '').trim();
  let date = text;
  const usDate = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(text);
  if (usDate) {
    const [, month, day, year] = usDate;
    date = `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Unrecognized date: ${text || '(empty)'}. Use YYYY-MM-DD.`);
  const instant = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(instant.valueOf()) || instant.toISOString().slice(0, 10) !== date) throw new Error(`Invalid date: ${text}.`);
  return date;
}

function numeric(input, label, { minimum = -Infinity, maximum = Infinity, integer = false, optional = false } = {}) {
  if (input === '' || input === null || input === undefined) {
    if (optional) return null;
    throw new Error(`${label} is required.`);
  }
  const value = Number(input);
  if (!Number.isFinite(value) || value < minimum || value > maximum || (integer && !Number.isInteger(value))) throw new Error(`Invalid ${label}: ${input}.`);
  return value;
}

function cleanName(value, label) {
  const text = String(value ?? '').trim();
  if (!text || text.length > 200) throw new Error(`${label} is required and must be under 200 characters.`);
  return text;
}

function handicapValue(input) {
  // GHIN displays a better-than-scratch index as +N.N. Use a signed numeric value internally.
  const text = String(input ?? '').trim();
  return numeric(text.startsWith('+') ? -Number(text.slice(1)) : input, 'handicap index', { minimum: -20, maximum: 54 });
}

export function courseKey(name) {
  return String(name).toLowerCase().replace(/^the\s+/, '').replace(/\bcountry club\b|\bcc\b/g, 'country club').replace(/\bgolf course\b|\bgolf club\b|\bgc\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function roundKey(round) {
  return round.arccosId ? `arccos:${round.arccosId}` : `${round.date}|${courseKey(round.course)}|${round.holes}|${round.score}`;
}

function normalizeRound(row, defaultSource) {
  return {
    date: parseDate(row.date), course: cleanName(row.course, 'course'),
    holes: numeric(row.holes, 'holes', { minimum: 1, maximum: 27, integer: true }),
    score: numeric(row.score, 'score', { minimum: 1, maximum: 500, integer: true }),
    vsPar: numeric(row.vsPar, 'score versus par', { optional: true }),
    sg: numeric(row.sg, 'strokes gained', { optional: true }),
    ...(row.arccosId !== undefined && row.arccosId !== null && row.arccosId !== '' ? { arccosId: String(row.arccosId) } : {}),
    ...(row.tee ? { tee: cleanName(row.tee, 'tee') } : {}),
    ...(row.sourceCourseId ? { sourceCourseId: String(row.sourceCourseId) } : {}),
    ...(row.sourceFingerprint ? { sourceFingerprint: String(row.sourceFingerprint) } : {}),
    source: defaultSource
  };
}

function normalizeHandicap(row, defaultSource) {
  return { date: parseDate(row.date), index: handicapValue(row.index), source: row.source ? cleanName(row.source, 'handicap source') : defaultSource, kind: row.kind === 'observed' ? 'observed' : 'revision' };
}

function normalizeGhinScore(row) {
  return {
    date: parseDate(row.date), course: cleanName(row.course, 'course'),
    holes: numeric(row.holes, 'holes', { minimum: 1, maximum: 27, integer: true, optional: true }),
    adjustedScore: numeric(row.adjustedScore, 'adjusted gross score', { minimum: 1, maximum: 500, integer: true, optional: true }),
    differential: numeric(row.differential, 'score differential', { optional: true }),
    rating: numeric(row.rating, 'course rating', { optional: true }),
    slope: numeric(row.slope, 'slope rating', { minimum: 55, maximum: 155, integer: true, optional: true }),
    ...(row.recordId ? { recordId: String(row.recordId) } : {}),
    ...(row.tee ? { tee: cleanName(row.tee, 'tee') } : {}),
    ...(row.scoreType ? { scoreType: cleanName(row.scoreType, 'score type') } : {}),
    ...(row.counted === true || row.counted === false ? { counted: row.counted } : {})
  };
}

function sameRound(a, b) {
  return a.date === b.date && courseKey(a.course) === courseKey(b.course) && a.holes === b.holes && a.score === b.score;
}

export function mergeRounds(previous, incoming, source = 'manual_import') {
  const rounds = previous.map(round => ({ ...round }));
  let added = 0;
  let revised = 0;
  for (const candidate of incoming) {
    const row = normalizeRound(candidate, source);
    let index = row.arccosId ? rounds.findIndex(round => round.arccosId === row.arccosId) : -1;
    if (index < 0) {
      const identical = rounds.map((round, position) => ({ round, position })).filter(({ round }) => sameRound(round, row) && (!round.arccosId || !row.arccosId || round.arccosId === row.arccosId));
      if (identical.length === 1) index = identical[0].position;
    }
    if (index < 0) {
      rounds.push(row);
      added++;
      continue;
    }
    const old = rounds[index];
    // Preserve a verified scorecard value when a second source omits it. An edited score
    // must not inherit stale strokes-gained data from the previous scorecard.
    if (row.vsPar === null && old.vsPar !== null && old.vsPar !== undefined && old.holes === row.holes) row.vsPar = row.score - (old.score - old.vsPar);
    if (row.sg === null && old.score === row.score && !candidate.clearSG) row.sg = old.sg ?? null;
    const merged = { ...old, ...row, ...(old.arccosId || row.arccosId ? { arccosId: row.arccosId || old.arccosId } : {}) };
    if (JSON.stringify(old) !== JSON.stringify(merged)) {
      rounds[index] = merged;
      revised++;
    }
  }
  rounds.sort((a, b) => b.date.localeCompare(a.date));
  return { rounds, added, revised };
}

function ghinKey(row) {
  return row.recordId ? `ghin:${row.recordId}` : [row.date, courseKey(row.course), row.holes, row.adjustedScore, row.differential].join('|');
}

export function newestHandicap(history) {
  return [...history].sort((a, b) => b.date.localeCompare(a.date) || Number(b.kind === 'revision') - Number(a.kind === 'revision'))[0] ?? null;
}

export function mergeImport(state, incoming, { source = 'manual_import', now = new Date() } = {}) {
  const next = structuredClone(state);
  const date = localDate(now, next.profile.timezone);
  let added = 0;
  let revised = 0;
  const summary = {};
  if (Array.isArray(incoming.rounds) && incoming.rounds.length) {
    const result = mergeRounds(next.rounds, incoming.rounds, source);
    next.rounds = result.rounds;
    added += result.added;
    revised += result.revised;
    summary.rounds = { added: result.added, revised: result.revised };
    next.sources.arccos.mode = source === 'arccos_api' ? 'official_api' : 'manual_import';
    next.sources.arccos.asOf = date;
  }
  if (Array.isArray(incoming.handicapHistory) && incoming.handicapHistory.length) {
    const history = next.handicapHistory || [];
    for (const candidate of incoming.handicapHistory) {
      const record = normalizeHandicap(candidate, 'GHIN import');
      const index = history.findIndex(existing => existing.date === record.date && existing.kind === record.kind);
      if (index < 0) { history.push(record); added++; }
      else if (JSON.stringify(history[index]) !== JSON.stringify(record)) { history[index] = record; revised++; }
    }
    next.handicapHistory = history.sort((a, b) => a.date.localeCompare(b.date));
    next.sources.ghin.mode = 'direct_import';
    next.sources.ghin.asOf = date;
    next.sources.ghin.note = 'Official handicap history supplied by the member. Latest revision and linked observations are dated separately.';
    summary.handicapHistory = incoming.handicapHistory.length;
  }
  if (Array.isArray(incoming.ghinScores) && incoming.ghinScores.length) {
    const records = new Map((next.ghinScores || []).map(row => [ghinKey(row), row]));
    for (const candidate of incoming.ghinScores) {
      const row = normalizeGhinScore(candidate);
      const key = ghinKey(row);
      if (!records.has(key)) added++;
      else if (JSON.stringify(records.get(key)) !== JSON.stringify(row)) revised++;
      records.set(key, row);
    }
    next.ghinScores = [...records.values()].sort((a, b) => b.date.localeCompare(a.date));
    next.sources.ghin.mode = 'direct_import';
    next.sources.ghin.asOf = date;
    next.sources.ghin.note = 'Member-supplied GHIN score history and linked USGA index.';
    summary.ghinScores = incoming.ghinScores.length;
  }
  if (incoming.roundDetails && typeof incoming.roundDetails === 'object') {
    next.roundDetails ||= {};
    for (const [id, detail] of Object.entries(incoming.roundDetails)) {
      if (!detail || typeof detail !== 'object' || Array.isArray(detail)) throw new Error('Round details must be objects keyed by round ID.');
      next.roundDetails[id] = { ...(next.roundDetails[id] || {}), ...detail };
    }
  }
  if (Array.isArray(incoming.clubs) && incoming.clubs.length) {
    next.clubs = incoming.clubs.map(row => ({
      type: cleanName(row.type, 'club type'), short: cleanName(row.short || row.type, 'club label'), model: row.model ? cleanName(row.model, 'club model') : '',
      ...(row.make ? { make: cleanName(row.make, 'club make') } : {}),
      yards: numeric(row.yards, 'club distance', { minimum: 0, maximum: 600, optional: true }),
      shots: numeric(row.shots, 'shot count', { minimum: 0, integer: true, optional: true }),
      ...(row.estimated ? { estimated: true } : {}), ...(row.bias ? { bias: cleanName(row.bias, 'club bias') } : {}),
      ...(Array.isArray(row.range) && row.range.length === 2 ? { range: row.range.map(value => numeric(value, 'club range', { minimum: 0, maximum: 600 })) } : {})
    }));
    next.clubsAsOf = date;
    next.clubDistanceKind = source === 'arccos_api' ? 'api_normalized' : 'member_import';
    summary.clubs = incoming.clubs.length;
  }
  if (Array.isArray(incoming.trackmanShots) && incoming.trackmanShots.length) {
    next.trackman ||= { activities: [], combines: [], shotReports: [], importedShots: [] };
    const records = new Map((next.trackman.importedShots || []).map(shot => [shot.id, shot]));
    for (const candidate of incoming.trackmanShots) {
      const shot = {
        id: cleanName(candidate.id, 'TrackMan shot ID'), sessionId: cleanName(candidate.sessionId, 'TrackMan session ID'),
        date: parseDate(candidate.date), club: cleanName(candidate.club, 'club'),
        carryYards: numeric(candidate.carryYards, 'carry yards', { minimum: 0, maximum: 600 }),
        totalYards: numeric(candidate.totalYards, 'total yards', { minimum: 0, maximum: 700, optional: true }),
        clubSpeedMph: numeric(candidate.clubSpeedMph, 'club speed mph', { minimum: 0, maximum: 200, optional: true }),
        ballSpeedMph: numeric(candidate.ballSpeedMph, 'ball speed mph', { minimum: 0, maximum: 300, optional: true }),
        spinRpm: numeric(candidate.spinRpm, 'spin rpm', { minimum: 0, maximum: 20000, optional: true }),
        sideYards: numeric(candidate.sideYards, 'lateral yards', { optional: true })
      };
      if (!records.has(shot.id)) added++;
      else if (JSON.stringify(records.get(shot.id)) !== JSON.stringify(shot)) revised++;
      records.set(shot.id, shot);
    }
    next.trackman.importedShots = [...records.values()].sort((a, b) => b.date.localeCompare(a.date));
    next.trackman.asOf = date;
    next.sources.trackman ||= { url: 'https://portal.trackmangolf.com/player/activities' };
    next.sources.trackman.mode = 'report_and_csv';
    next.sources.trackman.asOf = date;
    summary.trackmanShots = incoming.trackmanShots.length;
  }
  if (!Object.keys(summary).length && !incoming.roundDetails) throw new Error('The import contains no recognized round, handicap, score or club records.');
  if (source !== 'arccos_api') next.sync.lastImport = now.toISOString();
  return { state: next, added, revised, summary };
}

// Support ordinary spreadsheet CSV, including quoted course names and embedded commas.
export function parseCSV(text) {
  const rows = [];
  let row = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (char === ',' && !quoted) {
      row.push(value); value = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(value); value = '';
      if (row.some(part => part.trim())) rows.push(row);
      row = [];
    } else value += char;
  }
  if (quoted) throw new Error('CSV contains an unfinished quoted field.');
  row.push(value);
  if (row.some(part => part.trim())) rows.push(row);
  if (rows.length < 2) throw new Error('CSV needs a header and at least one data row.');
  const headers = rows.shift().map(value => value.replace(/^\uFEFF/, '').toLowerCase().replace(/[^a-z0-9]/g, ''));
  return rows.map((values, index) => {
    if (values.length !== headers.length) throw new Error(`CSV row ${index + 2} does not match the header.`);
    return Object.fromEntries(headers.map((header, column) => [header, values[column].trim()]));
  });
}

const pick = (record, ...keys) => keys.map(key => record[key]).find(value => value !== undefined && value !== '');

function trackmanFileOptions(filename) {
  // The date and units in a named export are provided explicitly by the owner.
  // Example: trackman-2026-12-19-yards-mph.csv
  const name=String(filename).split(/[\\/]/).at(-1).replace(/\.csv$/i,'').toLowerCase();
  if(!/^trackman[-_ ]/.test(name)) return {};
  const date=name.match(/(?:^|[-_ ])(\d{4}-\d{2}-\d{2})(?=$|[-_ ])/);
  const distance=name.match(/(?:^|[-_ ])(yards|meters|metres)(?=$|[-_ ])/);
  const speed=name.match(/(?:^|[-_ ])(mph|mps)(?=$|[-_ ])/);
  return {
    ...(date ? { date:date[1] } : {}),
    ...(distance ? { distance:distance[1]==='yards'?'yards':'meters' } : {}),
    ...(speed ? { speed:speed[1] } : {})
  };
}

export function parseImport(text, filename = 'import.json', options = {}) {
  if (!/\.csv$/i.test(filename)) {
    const object = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (Array.isArray(object)) return { rounds: object };
    if (!object || typeof object !== 'object') throw new Error('JSON must contain a round list or an object of import records.');
    return object;
  }
  const rows = parseCSV(text);
  const sample = rows[0];
  if (['carryyards', 'carryyds', 'carryyd', 'carrymeters', 'carrymetres', 'carrym', 'carry'].some(key => key in sample) && ['club', 'clubname', 'clubtype'].some(key => key in sample)) {
    const fingerprint = createHash('sha256').update(text).digest('hex').slice(0, 20);
    const named=trackmanFileOptions(filename);
    const fallbackDate=options.trackmanDate || named.date;
    const dates=new Set(rows.map(row=>pick(row,'date','sessiondate','shotdate') || fallbackDate).filter(Boolean));
    return { trackmanShots: rows.map((row, index) => {
      const date = pick(row, 'date', 'sessiondate', 'shotdate') || fallbackDate;
      const club = pick(row, 'club', 'clubname', 'clubtype');
      const sessionId = pick(row,'sessionid','activityid','reportid') || options.trackmanSessionId || `trackman-${fingerprint}${dates.size>1?':'+date:''}`;
      const shotId=pick(row,'shotid','shotnumber','shotindex') || String(index+1);
      const explicitYards = pick(row, 'carryyards', 'carryyds', 'carryyd');
      const explicitMeters = pick(row, 'carrymeters', 'carrymetres', 'carrym');
      const unit = explicitYards !== undefined ? 'yards' : explicitMeters !== undefined ? 'meters' : options.trackmanDistanceUnit || named.distance;
      if (!['yards', 'meters'].includes(unit)) throw new Error('TrackMan carry distance units are unclear. Select yards or meters, or use explicit Carry (yd) / Carry (m) headers.');
      if (!date) throw new Error('TrackMan shot imports require a session date or a Date column.');
      const factor = unit === 'meters' ? 1.0936133 : 1;
      const total = pick(row, 'totalyards', 'totalyds', 'totalyd', 'totalmeters', 'totalmetres', 'totalm', 'total');
      const totalFactor = ['totalyards', 'totalyds', 'totalyd'].some(key => key in row) ? 1 : ['totalmeters', 'totalmetres', 'totalm'].some(key => key in row) ? 1.0936133 : factor;
      const speed = (base) => {
        const mph = pick(row, `${base}mph`), mps = pick(row, `${base}ms`, `${base}mps`), bare = pick(row, base);
        const unit = options.trackmanSpeedUnit || named.speed;
        if (mph !== undefined) return Number(mph);
        if (mps !== undefined) return Number(mps) * 2.236936;
        if (bare !== undefined && ['mph','mps'].includes(unit)) return Number(bare) * (unit === 'mps' ? 2.236936 : 1);
        return null;
      };
      const lateral = pick(row, 'sideyards', 'sideyds', 'sideyd', 'sidemeters', 'sidem', 'carrysideyards', 'carrysideyds', 'carrysidemeters', 'carrysidem','side','carryside');
      const lateralFactor = ['sidemeters', 'sidem', 'carrysidemeters', 'carrysidem'].some(key => key in row) ? 1.0936133 : ['sideyards','sideyds','sideyd','carrysideyards','carrysideyds'].some(key=>key in row)?1:factor;
      const round = value => value === null ? null : Math.round(value * 100) / 100;
      return { id: `${sessionId}:${shotId}`, sessionId, date, club,
        carryYards: round(Number(explicitYards ?? explicitMeters ?? row.carry) * factor), totalYards: total === undefined ? null : round(Number(total) * totalFactor),
        clubSpeedMph: round(speed('clubspeed')), ballSpeedMph: round(speed('ballspeed')), spinRpm: pick(row, 'spinrate', 'spinraterpm', 'spinrpm') ?? null,
        sideYards: lateral === undefined ? null : round(Number(lateral) * lateralFactor) };
    }) };
  }
  if ('scoredifferential' in sample || 'differential' in sample || 'adjustedgrossscore' in sample) {
    const payload = { ghinScores: rows.map(row => ({
      date: pick(row, 'date', 'dateplayed', 'playeddate', 'scoredate'), course: pick(row, 'course', 'coursename'), holes: pick(row, 'holes', 'holesplayed', 'numberofholes'),
      adjustedScore: pick(row, 'adjustedgrossscore', 'adjustedscore', 'score'), differential: pick(row, 'scoredifferential', 'differential'), rating: pick(row, 'courserating', 'rating'), slope: pick(row, 'sloperating', 'slope'),
      recordId: pick(row, 'recordid', 'scoreid'), tee: pick(row, 'tee', 'teename'), scoreType: pick(row, 'scoretype', 'type'),
      ...(['yes', 'true', '1'].includes(String(row.counted).toLowerCase()) ? { counted: true } : ['no', 'false', '0'].includes(String(row.counted).toLowerCase()) ? { counted: false } : {})
    })) };
    return payload;
  }
  if ('handicapindex' in sample || ('index' in sample && !('course' in sample))) {
    return { handicapHistory: rows.map(row => ({ date: pick(row, 'date', 'revisiondate', 'effectivedate'), index: pick(row, 'handicapindex', 'index'), source: 'GHIN import', kind: 'revision' })) };
  }
  return { rounds: rows.map(row => ({ date: pick(row, 'date', 'dateplayed'), course: pick(row, 'course', 'coursename'), holes: pick(row, 'holes', 'holesplayed'), score: pick(row, 'score', 'totalscore'), vsPar: pick(row, 'vspar', 'overpar'), sg: pick(row, 'sg', 'strokesgained'), arccosId: pick(row, 'arccosid', 'roundid'), tee: pick(row, 'tee', 'teename') })) };
}

export async function importFileContents(text, filename, dir = DATA_DIR, options = {}) {
  const payload = parseImport(text, filename, options);
  return withDataLock(async () => {
    const state = await readDashboard(dir);
    const result = mergeImport(state, payload);
    await writeJsonAtomic(dashboardPath(dir), result.state);
    return result;
  }, dir);
}
