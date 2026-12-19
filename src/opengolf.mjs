import { courseKey, coursePath, DATA_DIR, localDate, readCourses, readDashboard, withDataLock, writeJsonAtomic } from './store.mjs';

const HOST = 'https://api.opengolfapi.org';

async function publicJson(path, fetcher = fetch) {
  const response = await fetcher(`${HOST}${path}`, { signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`OpenGolf returned HTTP ${response.status}. The existing scorecard is preserved.`);
  return response.json();
}

export async function searchCourses(query, location = {}, fetcher = fetch) {
  if (!String(query).trim()) throw new Error('Enter a public course name.');
  const data = await publicJson(`/v1/courses/search?q=${encodeURIComponent(query.trim())}`, fetcher);
  if (!Array.isArray(data.courses)) throw new Error('OpenGolf returned an unexpected course-search response.');
  return data.courses.filter(course => !location.state || course.state?.toUpperCase() === location.state.toUpperCase()).map(course => ({
    id: course.id, name: course.name || course.course_name, city: course.city, state: course.state, par: course.par
  }));
}

export function normalizeCourse(raw, asOf = localDate()) {
  if (!raw?.id || !raw.course_name) throw new Error('OpenGolf course response is missing its identity.');
  let holes = Array.isArray(raw.holes_data) ? raw.holes_data : [];
  let qualityNote;
  if (holes.length !== raw.holes || new Set(holes.map(hole => hole.number)).size !== holes.length) {
    qualityNote = `OpenGolf returned ${holes.length} hole records for a listed ${raw.holes}-hole course. Hole-level planning requires a verified scorecard.`;
    holes = [];
  }
  const yardageKeys = new Set(holes.flatMap(hole => Object.keys(hole.yardages || {})));
  return {
    id: raw.id, name: raw.course_name, city: raw.city, state: raw.state, par: raw.par, holes: raw.holes,
    sourceUrl: `${HOST}/api/v1/courses/${encodeURIComponent(raw.id)}`, asOf,
    hasGeometry: holes.some(hole => hole.green?.center || hole.tee_coords || hole.hazards?.length),
    tees: (Array.isArray(raw.tees) ? raw.tees : []).map(tee => {
      const name = (tee.tee_name || '').toLowerCase();
      const key = [tee.tee_key?.replace(/-(male|female)$/i, ''), name, name.replace(/ /g, '_'), tee.tee_color].find(value => yardageKeys.has(value)) || null;
      return { key: tee.tee_key, name: tee.tee_name, color: tee.tee_color, gender: tee.gender, rating: tee.course_rating, slope: tee.slope, par: tee.par, yards: tee.yardage, yardageKey: key };
    }),
    scorecard: holes.map(hole => ({ number: hole.number, par: hole.par, strokeIndex: hole.handicap_index, yardages: hole.yardages || {} })),
    ...(qualityNote ? { qualityNote } : {})
  };
}

export async function fetchCourse(id, fetcher = fetch) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid OpenGolf course ID.');
  return normalizeCourse(await publicJson(`/api/v1/courses/${encodeURIComponent(id)}`, fetcher));
}

// A user-selected public course match can be refreshed by ID without sending performance data.
export async function saveCourseMatch(arccosLabel, id, dir = DATA_DIR, fetcher = fetch) {
  if (!arccosLabel || typeof arccosLabel !== 'string') throw new Error('A course label is required.');
  const card = await fetchCourse(id, fetcher);
  return withDataLock(async () => {
    const existing = await readCourses(dir);
    existing.matches[arccosLabel] = card.id;
    existing.courses[card.id] = card;
    if (existing.review) delete existing.review[arccosLabel];
    existing.asOf = localDate();
    await writeJsonAtomic(coursePath(dir), existing);
    return card;
  }, dir);
}

export async function discoverNewCourses(dir = DATA_DIR, fetcher = fetch) {
  const [dashboard, cache] = await Promise.all([readDashboard(dir), readCourses(dir)]);
  if (!cache.lookupConsent?.approved) return { matched: 0, review: 0 };
  const names = [...new Set(dashboard.rounds.filter(round => !round.removedAt).map(round => round.course))];
  const pending = names.filter(name => !cache.matches?.[name] && !cache.review?.[name]);
  const updates = [];
  for (const name of pending) {
    const location = dashboard.courseLocations?.[name] || {};
    let candidates;
    try { candidates = await searchCourses(name, location, fetcher); }
    catch { continue; } // No record is changed on a temporary lookup failure; the next sync retries.
    const confident = candidates.filter(candidate => location.state && location.city && candidate.state === location.state && candidate.city?.toLowerCase() === location.city.toLowerCase() && courseKey(candidate.name) === courseKey(name));
    if (confident.length === 1) {
      try { updates.push({ name, card: await fetchCourse(confident[0].id, fetcher) }); }
      catch { continue; }
    } else {
      updates.push({ name, review: { note: candidates.length ? 'Course identity or layout requires confirmation before linking its scorecard.' : 'No match returned by OpenGolf.', candidates: candidates.slice(0, 10) } });
    }
  }
  if (!updates.length) return { matched: 0, review: 0 };
  return withDataLock(async () => {
    const fresh = await readCourses(dir);
    fresh.review ||= {};
    let matched = 0, review = 0;
    for (const update of updates) {
      if (fresh.matches[update.name]) continue;
      if (update.card) { fresh.matches[update.name] = update.card.id; fresh.courses[update.card.id] = update.card; matched++; }
      else { fresh.review[update.name] = update.review; review++; }
    }
    fresh.asOf = localDate();
    await writeJsonAtomic(coursePath(dir), fresh);
    return { matched, review };
  }, dir);
}
