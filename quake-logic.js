// Shaken: pure logic, no DOM. The page and the suite both import this file.
//
// The feed is USGS's "M2.5+ earthquakes, past month" GeoJSON, fetched live. Shape (probed
// 2026-10-26): {metadata: {generated, count, ...}, features: [{id, properties: {mag,
// place, time, url, felt, tsunami, alert, type, ...}, geometry: {coordinates: [lon, lat,
// depth_km]}}]}. `type` is not always "earthquake" (a landslide was in the first probe)
// and `mag` can be null.

export const PERIODS = { day: 1, week: 7, month: 30 };
export const DEFAULT_PERIOD = 'week';
export const RADII = [100, 250, 500, 1000, 2500];
export const DEFAULT_KM = 500;
// 'near' (closest first) only means something with a place; without one it reads as 'big'.
export const SORTS = ['big', 'new', 'near'];
export const SORT_WORD = { big: 'Biggest', new: 'Latest', near: 'Closest' };
const DAY = 86400e3;

// ---- since 1900 ------------------------------------------------------------------------
// The month feed leaves "near me" empty for most people: on the live feed of 2026-10-27,
// 57% of the world's population had nothing M2.5+ within the default 500 km, 93% within
// 100 km. The USGS catalogue's query service (fdsnws/event/1, CORS *) answers from 1900
// on. Its query returns the same GeoJSON as the feed; count returns {count}. A list is the
// 200 biggest (or latest) in range; the counts are separate calls because the catalogue
// refuses a list of more than 20,000 and Palo Alto alone has 67,347 M2.5+ within 500 km.
export const HISTORY = 'ever';
export const SINCE = '1900-01-01';
export const HIST_LIMIT = 200;
export const FDSN = 'https://earthquake.usgs.gov/fdsnws/event/1/';
// Near a place: everything M2.5+. The whole world since 1900 is ~14,000 M6+ quakes, so the
// world view starts its list and counts higher.
export const HIST_MAGS = { near: [2.5, 5, 6], world: [6, 7, 8] };

export function historyURLs({ at, r, sort }) {
  const base = new URLSearchParams({ format: 'geojson', eventtype: 'earthquake', starttime: SINCE });
  if (at) {
    base.set('latitude', at.lat.toFixed(2)); base.set('longitude', at.lon.toFixed(2));
    base.set('maxradiuskm', String(r));
  }
  const mags = HIST_MAGS[at ? 'near' : 'world'];
  const list = new URLSearchParams(base);
  list.set('minmagnitude', String(at ? mags[0] : mags[1]));
  list.set('orderby', sort === 'new' ? 'time' : 'magnitude');
  list.set('limit', String(HIST_LIMIT));
  const counts = mags.map((m) => {
    const q = new URLSearchParams(base); q.set('minmagnitude', String(m));
    return { min: m, url: `${FDSN}count?${q}` };
  });
  const plan = (at ? HIST_PLAN_MAGS : []).map((m) => {
    const q = new URLSearchParams(base); q.set('minmagnitude', String(m));
    return { min: m, url: `${FDSN}count?${q}` };
  });
  return { list: `${FDSN}query?${list}`, counts, plan };
}

// The catalogue's orderby=magnitude is its slow path: measured 2026-12-02 on uncached points
// near Palo Alto at 500 km, 10-20 s whatever the floor (11 s for M6+, which is 83 quakes),
// while orderby=time gave the same set in 0.5-2 s. So once the counts say some floor m holds
// at least HIST_LIMIT quakes (and few enough to download whole), the page asks for every
// quake from m up by time and takes the biggest itself. That is exact: every quake above m
// is in the answer. Only ties AT the 200th magnitude can differ, and the catalogue orders
// those arbitrarily anyway (mixed old-first and new-first within one magnitude, measured).
// M4 is counted only for this plan: near Palo Alto within 100 km, M2.5 is 6,078 and M5 is 40,
// but M4 is 272. ~800 bytes a quake, so FAST_MAX is ~1.2 MB.
export const HIST_PLAN_MAGS = [4];
export const FAST_MAX = 1500;
export function fastListURL(listURL, counts) { // counts: { [minMagnitude]: count }
  const u = new URL(listURL), q = u.searchParams;
  if (q.get('orderby') !== 'magnitude') return null;
  const floor = Number(q.get('minmagnitude')), limit = Number(q.get('limit'));
  let best = null;
  for (const [k, n] of Object.entries(counts)) {
    const m = Number(k);
    if (typeof n !== 'number' || m < floor || n > FAST_MAX) continue;
    if (n < limit && m !== floor) continue; // too few above m: the 200 biggest reach below it
    if (!best || n < best.n) best = { m, n };
  }
  if (!best) return null;
  q.set('minmagnitude', String(best.m)); q.set('orderby', 'time'); q.delete('limit');
  return u.toString();
}
export const biggest = (events, n = HIST_LIMIT) => sortEvents(events, 'big').slice(0, n);

// USGS fills a depth it could not solve with a network default (origin depth-type "operator
// assigned"). Measured 2026-12-05 on the month feed by fetching every event's origin: 641 of
// 2,140 (30%; 59% of M5+), all but 7 caught by this table, 6 false hits. 33 is the NEIC default
// before ~2000 (8 of 8 sampled in the 1973- M6 catalogue). Such a depth is not a measurement.
export const DEFAULT_DEPTHS = { us: [5, 10, 33, 35], ak: [5, 10, 20] };
export const assumedDepth = (net, depth) => (DEFAULT_DEPTHS[net] || []).includes(depth);
export const depthLabel = (e) => `${Math.round(e.depth)} km deep${e.depthAssumed ? ' (assumed)' : ''}`;

export function parseFeed(doc) {
  const events = [];
  for (const f of (doc && doc.features) || []) {
    const p = f.properties || {}, c = (f.geometry && f.geometry.coordinates) || [];
    if (p.type !== 'earthquake' || typeof p.mag !== 'number') continue;
    const [lon, lat, depth] = c;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(p.time)) continue;
    events.push({
      id: f.id, mag: p.mag, place: p.place || 'Unnamed location', time: p.time,
      lat, lon, depth: Number.isFinite(depth) ? depth : null,
      depthAssumed: Number.isFinite(depth) && assumedDepth(p.net, depth),
      url: p.url || '', felt: p.felt || 0, tsunami: !!p.tsunami, alert: p.alert || null,
      // USGS issues an aftershock forecast (product 'oaf') for US M4+ and the world's big ones.
      oaf: typeof p.types === 'string' && p.types.includes(',oaf,'),
    });
  }
  events.sort((a, b) => b.time - a.time || b.mag - a.mag);
  return { generated: (doc && doc.metadata && doc.metadata.generated) || null, events };
}

// Aftershocks: the Gardner & Knopoff (1974) windows, the declustering rule USGS and most
// catalogues still start from. A quake falls in a mainshock's sequence when it comes
// after it, within gkKm(M) of it and within gkDays(M) days. Only M5+ quakes are treated
// as mainshocks: a sequence named after an M3.1 tells a reader nothing.
export const MAIN_MIN = 5;
export const gkKm = (m) => 10 ** (0.1238 * m + 0.983);
export const gkDays = (m) => (m >= 6.5 ? 10 ** (0.032 * m + 2.7389) : 10 ** (0.5409 * m - 0.547));
// -> Map(id -> { main, n }) where `main` is the biggest earlier quake whose window holds
// the event (so an M5.4 in an M7.4's sequence names the 7.4, not the M6.0 aftershock
// beside it) and `n` counts, on each mainshock's own id, the aftershocks it has here.
export function sequences(events) {
  const mains = events.filter((e) => e.mag >= MAIN_MIN).sort((a, b) => b.mag - a.mag || a.time - b.time);
  const out = new Map(), count = new Map();
  for (const e of events) {
    for (const m of mains) {
      if (m.mag <= e.mag) break;
      if (e.time <= m.time || e.time - m.time > gkDays(m.mag) * DAY) continue;
      if (km(m.lat, m.lon, e.lat, e.lon) > gkKm(m.mag)) continue;
      out.set(e.id, { main: m, time: e.time });
      count.set(m.id, (count.get(m.id) || 0) + 1);
      break;
    }
  }
  for (const [id, n] of count) out.set(id, { ...(out.get(id) || {}), n });
  return out;
}

// The list with every aftershock left out: one row per sequence, its mainshock's row
// carrying the count. A mainshock that is itself someone's aftershock goes too.
export const mainsOnly = (list, seq) => list.filter((e) => !seq.get(e.id)?.main);

// Which dots the map draws faded: the ones the list below it is NOT carrying, so the two
// agree at a glance. Two reasons share one look because to a reader they are one fact --
// "that one is not in the list": the quake is outside the circle (`inside` is the set of
// ids within it, null when there is no circle), or 'Hide aftershocks' is ticked and it is
// one. `aft` counts the second reason ALONE -- it is what the map says out loud, beside
// the list's own "(N of M)", and the two must be able to disagree: a faded dot outside
// the circle is not an aftershock.
export function fadedDots(list, inside, seq, hideAft) {
  const ids = new Set();
  let aft = 0;
  for (const e of list) {
    const isAft = !!(hideAft && seq?.get(e.id)?.main);
    if (isAft) aft++;
    if (isAft || (inside && !inside.has(e.id))) ids.add(e.id);
  }
  return { ids, aft };
}

// The words a list row carries for its sequence: '' for a quake in none.
export function seqLabel(info) {
  if (!info) return '';
  const bits = [];
  if (info.main) {
    const gap = ago(info.main.time, info.time);
    bits.push(`aftershock of the M${fmtMag(info.main.mag)}, ${gap === 'just now' ? 'a minute' : gap.replace(/ ago$/, '')} after it`);
  }
  if (info.n) bits.push(`${info.n.toLocaleString('en-US')} aftershock${info.n === 1 ? '' : 's'} of M2.5+ so far`);
  return bits.join(' · ');
}

export function inPeriod(events, now, period) {
  const from = now - (PERIODS[period] || PERIODS[DEFAULT_PERIOD]) * DAY;
  return events.filter((e) => e.time >= from && e.time <= now);
}

// Great-circle distance in km (mean Earth radius).
export function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Biggest first; among equals, the most recent. 'near' orders by the distance `d` that
// nearEvents adds -- closest, then biggest, then latest. A list with no distances (the world
// view) comes out biggest first: undefined - undefined is NaN, and NaN || x is x.
export function sortEvents(list, sort) {
  const out = list.slice();
  if (sort === 'near') out.sort((a, b) => a.d - b.d || b.mag - a.mag || b.time - a.time);
  else if (sort === 'new') out.sort((a, b) => b.time - a.time || b.mag - a.mag);
  else out.sort((a, b) => b.mag - a.mag || b.time - a.time);
  return out;
}

// Every event within `radius` km of `at` ({lat, lon}), each with its distance `d`.
export function nearEvents(events, at, radius) {
  const out = [];
  for (const e of events) {
    const d = km(at.lat, at.lon, e.lat, e.lon);
    if (d <= radius) out.push({ ...e, d });
  }
  return out;
}

// When the circle is empty, the one-tap ways out, each naming what it would show.
// `count(period, r)` is how many rows the list would hold there. First a longer live period
// at the same radius ("has anything shaken here lately?"), else Since 1900, which the month
// feed cannot rule out; then the smallest wider circle that holds something this period.
export function widenings(count, period, r) {
  const out = [];
  const p = Object.keys(PERIODS).find((q) => PERIODS[q] > PERIODS[period] && count(q, r) > 0);
  out.push(p ? { period: p, r, n: count(p, r) } : { period: HISTORY, r, n: null });
  const R = RADII.find((x) => x > r && count(period, x) > 0);
  if (R) out.push({ period, r: R, n: count(period, R) });
  return out;
}
const PAST = { day: 'Past day', week: 'Past week', month: 'Past month' };
const IN_PAST = { day: 'in the past day', week: 'in the past week', month: 'in the past month' };
export function widenLabel(w, period, r) {
  const n = (x) => x.toLocaleString('en-US'), k = `${n(w.r)} km`;
  if (w.period === HISTORY) return `Since 1900 within ${k}`;
  if (w.period !== period) return `${PAST[w.period]}: ${n(w.n)} within ${k}`;
  return `Within ${k}: ${n(w.n)} ${IN_PAST[period]}`;
}

// What the "Hide aftershocks" box would hide, said in full: a bare "(9 of 22)" read as
// a score, not as "9 of the 22 quakes in this list are aftershocks".
export function aftLabel(nAft, nAll) {
  const n = (x) => x.toLocaleString('en-US');
  if (nAft >= nAll) return nAll === 1 ? '(the one quake here)' : `(all ${n(nAll)} quakes here)`;
  return `(${n(nAft)} of these ${n(nAll)} quakes)`;
}

// Since 1900 near a place, the tiles count the CIRCLE, not the world (historyURLs), while
// every live period's tiles are the world's. With the same labels, "M7.9 · 1906 San
// Francisco · the biggest since 1900" read as the world's biggest; it is 1960 Chile, M9.5.
// So near a place the headline tile and the biggest say whose they are.
export function histLabels({ at, r, sort, n, year }) {
  const f = (x) => x.toLocaleString('en-US'), mags = HIST_MAGS[at ? 'near' : 'world'];
  const where = at ? ` within ${f(r)} km` : '';
  return {
    nl: at ? `M${mags[0]}+${where}` : `earthquakes M${mags[0]}+`,
    sub: sort === 'new' ? `the biggest of the latest ${f(n)}${where}, in ${year}` : `the biggest${where} since 1900, in ${year}`,
  };
}

// The closest event of all, for "nothing within 500 km; the nearest was 1,240 km away".
export function nearest(events, at) {
  let best = null;
  for (const e of events) {
    const d = km(at.lat, at.lon, e.lat, e.lon);
    if (!best || d < best.d) best = { ...e, d };
  }
  return best;
}

// ---- felt here? -------------------------------------------------------------------------
// "Near me" lists everything within the circle, and most of it nobody there could feel: an
// M2.6 at 400 km is a line on the list and nothing at all on the ground. The intensity a
// quake reaches at a distance comes from AWW2014 (Atkinson, Worden & Wald), the equation
// USGS "Did You Feel It?" plots against its reports. The coefficients were recovered by
// least squares from those plotted curves for 90 events of the 2026-10-28 month feed
// (epicentral distance with the depth folded in; West to 0.06 intensity units at the 95th
// percentile, East to 0.22). West predicts weaker shaking than reports show and East
// stronger, so each claim is made with the model that errs against it, and the gap between
// them is "maybe". Against 1,777 DYFI 10 km cells: "too far" (East < 1.5) was said of 0.4%
// of cells where 2+ people felt it; "likely" (West >= 3) of 0.7% of cells reporting not felt.
export const IPE = {
  west: [11.4772, 1.85571, -0.00254, -1.62698, -0.00219, 1.75741, -0.38088],
  east: [12.23709, 1.95484, 0.01544, -1.46683, -0.00137, 2.2475, -0.41455],
};
export const FELT_LIKELY = 3, FELT_NONE = 1.5;
export function intensity(c, mag, depth, d) {
  const h = Math.max(0, depth || 0);
  const R = Math.sqrt(d * d + h * h + 196), lR = Math.log10(R), B = Math.max(0, Math.log10(R / 50));
  return c[0] + c[1] * (mag - 6) + c[2] * (mag - 6) ** 2 + c[3] * lR + c[4] * R + c[5] * B + c[6] * mag * lR;
}
// 'likely' | 'maybe' | 'no', for a quake `d` km from the visitor.
export function feltHere(e, d) {
  if (intensity(IPE.east, e.mag, e.depth, d) < FELT_NONE) return 'no';
  if (intensity(IPE.west, e.mag, e.depth, d) >= FELT_LIKELY) return 'likely';
  return 'maybe';
}
export const FELT_WORDS = { likely: 'likely felt here', maybe: 'maybe felt by a few here', no: 'too far to feel here' };

export function summary(events) {
  let max = null, m5 = 0, m6 = 0, m7 = 0, tsunami = 0;
  for (const e of events) {
    if (!max || e.mag > max.mag || (e.mag === max.mag && e.time > max.time)) max = e;
    if (e.mag >= 5) m5++;
    if (e.mag >= 6) m6++;
    if (e.mag >= 7) m7++;
    if (e.tsunami) tsunami++;
  }
  return { n: events.length, max, m5, m6, m7, tsunami };
}

// Five bands for the legend and the dot colour: under 4, 4s, 5s, 6s, 7 and over.
export function band(mag) {
  return mag >= 7 ? 4 : mag >= 6 ? 3 : mag >= 5 ? 2 : mag >= 4 ? 1 : 0;
}

// Dot radius in map degrees. Each magnitude step is ~32x the energy; the dot grows by a
// fixed step instead, or an M7 would cover a continent and an M3 would vanish.
export function dotR(mag) {
  return 0.6 + Math.max(0, mag - 2.5) * 0.55;
}

// ---- the map's view -------------------------------------------------------------------
// Map units are degrees: x = lon, y = -lat. The world view stops at 85°N and 75°S, where
// nothing much shakes; every view keeps its 9:4 shape so the card never changes height.
export const WORLD_VIEW = [-180, -85, 360, 160];
const ASPECT = WORLD_VIEW[2] / WORLD_VIEW[3];
export const MIN_VIEW_W = 14; // a 100 km circle still shows its coast and its neighbours
const PAD = 1.3;

// A true circle of `r` km around a point, as [x, y] map points (destination-point
// formula), unwrapped so it never jumps across the map at the antimeridian.
export function ringPoints(lat, lon, r, steps = 96) {
  const d = r / 6371.0088, p1 = (lat * Math.PI) / 180, l1 = (lon * Math.PI) / 180;
  const pts = [];
  let prev = null;
  for (let i = 0; i <= steps; i++) {
    const b = (i / steps) * 2 * Math.PI;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
    let x = ((l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2))) * 180) / Math.PI;
    // As the bearing turns, atan2 only ever wraps from +180° to -180° (on a ring round a pole).
    if (prev != null) while (prev - x > 180) x += 360;
    prev = x;
    pts.push([x, -(p2 * 180) / Math.PI]);
  }
  return pts;
}

// The viewBox for a circle of `r` km around `at`: the circle plus a margin, and `also`
// (the nearest quake, when nothing is inside) if given. Null `at`, or a box as wide as the
// world (as every circle over a pole is), gives the world. x may run past ±180: the page draws the
// map again beside itself there, so Fiji is not cut in half.
export function mapView(at, r, also = null) {
  if (!at) return WORLD_VIEW.slice();
  const pts = ringPoints(at.lat, at.lon, r, 48);
  if (also) {
    let x = also.lon;
    while (x - at.lon > 180) x -= 360;
    while (at.lon - x > 180) x += 360;
    pts.push([x, -also.lat]);
  }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let w = Math.max((x1 - x0) * PAD, (y1 - y0) * PAD * ASPECT, MIN_VIEW_W);
  if (w >= WORLD_VIEW[2]) return WORLD_VIEW.slice();
  const h = w / ASPECT;
  const cy = (y0 + y1) / 2;
  const top = Math.min(Math.max(cy - h / 2, WORLD_VIEW[1]), WORLD_VIEW[1] + WORLD_VIEW[3] - h);
  return [(x0 + x1) / 2 - w / 2, top, w, h];
}

// Dots are sized in degrees for the world view. Zoomed in, they grow on screen, but by the
// square root of the zoom, not all of it, or an M5 would fill a 100 km circle; and less if
// the dots in view (their world radii, `rs`) would then cover more than DOT_COVER of it,
// as the 200 biggest since 1900 round Palo Alto did. Never smaller than the world view's.
export const DOT_COVER = 0.12;
export function dotScale(view, rs = []) {
  const k = view[2] / WORLD_VIEW[2];
  const area = rs.reduce((a, r) => a + Math.PI * r * r, 0);
  const fit = area ? Math.sqrt((DOT_COVER * view[2] * view[3]) / area) : Infinity;
  return Math.max(k, Math.min(Math.sqrt(k), fit));
}

// A row's "show on map" marker: the copy of the quake that lies inside the view (a view
// across the antimeridian draws the world again beside itself, so lon -175 sits at x 185),
// or null when none does. The ring is a fixed share of the view's width, so it reads as the
// same size on screen at any zoom, and never smaller than the dot it rings.
export const PIN_SHARE = 1 / 36;
export function pinAt(e, view, dotr = 0) {
  const [x0, y0, w, h] = view, y = -e.lat;
  if (y < y0 || y > y0 + h) return null;
  const x = [e.lon, e.lon - 360, e.lon + 360].find((v) => v >= x0 && v <= x0 + w);
  if (x == null) return null;
  return { cx: x, cy: y, r: Math.max(w * PIN_SHARE, dotr * 1.6) };
}

// ---- which dot a tap landed on ------------------------------------------------------------
// A dot's name lived only in its <title>, which no phone shows, and on the 325 px world map a
// dot is a pixel or two across. A tap within TAP_PX screen pixels of a dot's edge (or on it)
// names the BIGGEST quake in reach, the closer edge on a tie: on the live feed (2026-12-01) a
// finger 5 px beside the week's M7.4 was nearest a one-pixel M2.5, which nobody aims at. The
// tap zooms in, and zoomed a finger is a few km, so the small ones are picked on a second tap.
// `upp` is map units per screen pixel, `k` the dots' drawn scale, `p` the tap in map units.
// Copies a world away count, as they are drawn.
export const TAP_PX = 12;
export function dotAt(list, p, k, upp, tolPx = TAP_PX) {
  const tol = tolPx * upp;
  let best = null, bd = Infinity;
  for (const e of list) {
    const dx = Math.min(...[0, -360, 360].map((s) => Math.abs(e.lon + s - p.x)));
    const edge = Math.hypot(dx, -e.lat - p.y) - dotR(e.mag) * k;
    if (edge > tol) continue;
    if (!best || e.mag > best.mag || (e.mag === best.mag && edge < bd)) { bd = edge; best = e; }
  }
  return best;
}

// Where a tap puts the circle: where the finger went, unless that leaves the tapped quake
// outside a circle of `r` km -- then on the quake. 8 px off a dot on the world map is several
// hundred km, and the circle at the finger zoomed to a view the marked quake was not in;
// zoomed in, a finger is a few km, so a careful tap is not moved.
export function tapPoint(p, hit, r) {
  const lat = Math.max(-89.9, Math.min(89.9, -p.y)), lon = ((((p.x + 180) % 360) + 360) % 360) - 180;
  return hit && km(lat, lon, hit.lat, hit.lon) > r ? { lat: hit.lat, lon: hit.lon } : { lat, lon };
}

export function fmtMag(m) { return m.toFixed(1); }

// ---- staying live -----------------------------------------------------------------------
// USGS regenerates the feed every minute, but the page fetched it once: a tab left open, or
// one a phone restores the next morning, went on showing that one copy, "31 min ago" and all.
// The month feed is 173 KB gzipped (2026-11-16), so it is fetched again whole, which also
// picks up revised and deleted quakes, every REFRESH_MS while the tab is in view, and at once
// when a hidden tab comes back after that long. A clock that went backwards counts as due.
export const REFRESH_MS = 5 * 60e3;
export function refreshDue(fetchedAt, now, hidden) {
  if (hidden) return false;
  return fetchedAt == null || now < fetchedAt || now - fetchedAt >= REFRESH_MS;
}

export function ago(t, now) {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 90) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 60) return `${d} day${d === 1 ? '' : 's'} ago`;
  const mo = Math.round(d / 30.44);
  if (mo < 24) return `${mo} months ago`;
  const y = Math.floor(d / 365.25);
  return `${y.toLocaleString('en-US')} years ago`;
}

// A row's clock time names its zone. It is the reader's own clock, which for a quake near a
// town on the other side of the world is not the clock there, and without the zone
// "Sat, Nov 21, 01:42 AM" read as either. `tz` and `locale` exist for the tests; the page
// passes neither and gets the browser's.
const WHEN = new Map();
export function whenLabel(t, tz, locale) {
  const k = `${tz}|${locale}`;
  if (!WHEN.has(k)) WHEN.set(k, new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short', timeZone: tz }));
  return WHEN.get(k).format(new Date(t));
}

export function kmLabel(d) {
  return d < 10 ? `${d.toFixed(1)} km` : `${Math.round(d).toLocaleString('en-US')} km`;
}

export function latLonLabel(lat, lon) {
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
}

// The clock at the quake. A row's time is the reader's (whenLabel); read from California, a
// Tokyo quake's "Sat, 01:42 AM PST" says nothing about whether it struck at night there.
// The zone is the nearest town of 15,000+ within ZONE_KM; beyond that (a mid-ocean ridge)
// there is no "there" to name and the answer is null. The latitude test skips the haversine
// for nearly every town, so a list's worth of rows costs a few ms.
export const ZONE_KM = 300;
export function zoneAt(places, zones, lat, lon, maxKm = ZONE_KM) {
  let best = null, bd = maxKm;
  for (const p of places) {
    if (Math.abs(p[P.LAT] - lat) * 111.2 > bd) continue;
    const d = km(lat, lon, p[P.LAT], p[P.LON]);
    if (d <= bd) { bd = d; best = p; }
  }
  return best ? zones[best[P.TZ]] : null;
}

// "Sun 06:42 AM there", or null when the clock there reads what the reader's does -- then the
// row's own time already says it, and repeating it is noise. `readerTz` exists for the tests.
const THERE = new Map();
function thereFmt(tz, locale) {
  const k = `${tz}|${locale}`;
  if (!THERE.has(k)) THERE.set(k, new Intl.DateTimeFormat(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz }));
  return THERE.get(k);
}
export function thereLabel(t, tz, readerTz, locale) {
  if (!tz) return null;
  const there = thereFmt(tz, locale).format(new Date(t));
  return there === thereFmt(readerTz, locale).format(new Date(t)) ? null : `${there} there`;
}

// ---- places: [name, admin1, country, lat, lon, pop, tz, near?], most populous first ----

// TZ indexes the places file's `zones`; NEAR is optional, so it stays last.
export const P = { NAME: 0, A1: 1, CC: 2, LAT: 3, LON: 4, POP: 5, TZ: 6, NEAR: 7 };

// Letters NFD does not take apart: "tromso" has to find the slashed o of Tromso, "lodz" the barred l of Lodz.
const LETTERS = { '\u00f8': 'o', '\u00e6': 'ae', '\u0153': 'oe', '\u00df': 'ss', '\u0142': 'l', '\u0111': 'd', '\u00f0': 'd', '\u00fe': 'th', '\u0131': 'i', '\u0127': 'h' };
// Memoised on the coerced string: matchPlaces folds every name in the places file on every
// call, so the live search re-folded thousands of names per keystroke. node --cpu-prof put
// fold at 59.8% of this module's equivalence sweep (2026-11-11). The key is the coerced
// string, never the argument, so a non-string cannot hold a reference.
const foldCache = new Map();
export function fold(s) {
  const k = String(s);
  if (foldCache.has(k)) return foldCache.get(k);
  const v = k.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[\u00f8\u00e6\u0153\u00df\u0142\u0111\u00f0\u00fe\u0131\u0127]/g, (c) => LETTERS[c]).replace(/[^a-z0-9]+/g, ' ').trim();
  foldCache.set(k, v);
  return v;
}

// Two towns can carry one name in one region (two Hayes in England). build.py gives the
// smaller of a colliding pair a NEAR field -- a bigger neighbour's name -- so each town is
// its own line and its own ?at= link. The biggest namesake keeps the bare label, so links
// made before this still open the town they opened then.
export function placeLabel(p) {
  const parts = [p[P.NEAR] ? `${p[P.NAME]} (near ${p[P.NEAR]})` : p[P.NAME]];
  if (p[P.A1] && p[P.A1] !== p[P.NAME]) parts.push(p[P.A1]);
  parts.push(p[P.CC]);
  return parts.join(', ');
}

// "palo alto" or "springfield, illinois" or "paris, fr…". The part before the first
// comma has to start the place's name; each later part has to start its region's or its
// country's name. A whole-name match ranks above a prefix; then the list's own order,
// which is biggest first.
export function matchPlaces(places, q, limit = 8) {
  const [head, ...rest] = String(q).split(',').map(fold);
  if (!head) return [];
  const exact = [], prefix = [];
  for (const p of places) {
    const n = fold(p[P.NAME]);
    if (!n.startsWith(head)) continue;
    if (rest.some((r) => r && !(fold(p[P.A1]).startsWith(r) || fold(p[P.CC]).startsWith(r)))) continue;
    (n === head ? exact : prefix).push(p);
    if (exact.length >= limit) break;
  }
  return exact.concat(prefix).slice(0, limit);
}

export function placeByLabel(places, label) {
  const f = fold(label);
  return places.find((p) => fold(placeLabel(p)) === f) || null;
}

// A ?near= the page did not write itself: a hand-typed shaken/?near=Tokyo, or a label that
// names the region the page leaves out ("Tokyo, Tokyo, Japan"). The page's own labels match
// whole; otherwise the box's top suggestion stands in, but only when its NAME is the whole
// first part, so ?near=Paris is Paris, France (the most populous) and ?near=Tok stays a
// question for the suggestions. The box shows the full label, so the pick is never silent.
export function placeFromLink(places, label) {
  const exact = placeByLabel(places, label);
  if (exact) return exact;
  const top = matchPlaces(places, label, 1)[0];
  return top && fold(top[P.NAME]) === fold(String(label).split(',')[0]) ? top : null;
}

// The browser's own position is the user's home to within metres. A shared link names the
// nearest town of 15,000+ instead, if one is within NEAR_TOWN_KM; otherwise it carries the
// point rounded to 0.1° (~11 km), which no 100 km+ circle can tell from the real one.
export const NEAR_TOWN_KM = 50;
export function nearestPlace(places, lat, lon) {
  let best = null, bd = Infinity;
  for (const p of places) { const d = km(lat, lon, p[P.LAT], p[P.LON]); if (d < bd) { bd = d; best = p; } }
  return best && bd <= NEAR_TOWN_KM ? { place: best, km: bd } : null;
}
export const coarse = (at) => ({ lat: Math.round(at.lat * 10) / 10, lon: Math.round(at.lon * 10) / 10 });

// ---- URL state ------------------------------------------------------------------
// ?p=month&near=Palo Alto, California, United States&r=250&sort=new  (p=ever: since 1900)
// ?at=37.44,-122.14 for a point picked on the map or from the browser's location.
// ?q=nc75455061 for the marked quake, so a link points at ONE quake, not just a view.
// Unknown values fall back to the defaults rather than throw.

// A USGS event id is a network prefix plus a code. MEASURED 2026-11-17 over 2,460 real
// ids -- the live 2.5_week feed (308), the frozen feed fixture (1,952) and 300 from the
// 1900-1980 archive: the character set is exactly [0-9a-z_] and the longest is 28
// ('official19060418131226300_12', the 1906 San Francisco quake). 40 characters and a
// class that also allows capitals and '-' is headroom, not a guess. Anything else is
// dropped rather than put in the address bar or matched against the feed.
export const QID = /^[A-Za-z0-9_-]{1,40}$/;

export function encodeState({ period, near, at, r, sort, q: pin, hideAft }) {
  const q = new URLSearchParams();
  if (period && period !== DEFAULT_PERIOD) q.set('p', period);
  if (near) q.set('near', near);
  else if (at) q.set('at', `${at.lat.toFixed(2)},${at.lon.toFixed(2)}`);
  if ((near || at) && r && r !== DEFAULT_KM) q.set('r', String(r));
  if (sort && sort !== 'big' && (sort !== 'near' || near || at)) q.set('sort', sort);
  if (pin && QID.test(pin)) q.set('q', pin);
  if (hideAft) q.set('aft', 'hide');
  const s = q.toString();
  return s ? `?${s}` : '';
}

export function decodeState(search) {
  const q = new URLSearchParams(search || '');
  const period = Object.hasOwn(PERIODS, q.get('p')) || q.get('p') === HISTORY ? q.get('p') : DEFAULT_PERIOD;
  const near = (q.get('near') || '').slice(0, 120).trim() || null;
  let at = null;
  const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(q.get('at') || '');
  if (!near && m) {
    const lat = +m[1], lon = +m[2];
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) at = { lat, lon };
  }
  const r = RADII.includes(+q.get('r')) ? +q.get('r') : DEFAULT_KM;
  const sort = SORTS.includes(q.get('sort')) ? q.get('sort') : 'big';
  const pin = QID.test(q.get('q') || '') ? q.get('q') : null;
  return { period, near, at, r, sort, q: pin, hideAft: q.get('aft') === 'hide' };
}

// ---- aftershock forecast: USGS's 'oaf' product -------------------------------------------

export const DETAIL = (id) => `https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail/${encodeURIComponent(id)}.geojson`;
export const AFTER_MAGS = [5, 6, 7];

// The forecast.json of the event's preferred oaf product, or null if it has none.
export function forecastURL(detail) {
  const o = detail && detail.properties && detail.properties.products && detail.properties.products.oaf;
  const c = o && o[0] && o[0].contents && o[0].contents['forecast.json'];
  return (c && c.url) || null;
}

// What the forecast says about the shortest window that has not yet ended: chances of an
// aftershock of M5+, M6+, M7+ (only those below the mainshock: one at or above it is the
// 'bigger' line), the usual count of M3+, and the chance of one bigger than the mainshock.
// Every window starts when the forecast was issued, so a 1-week window may be half spent.
export function aftershockOutlook(fc, now) {
  if (!fc || !Array.isArray(fc.forecast) || (fc.expireTime && fc.expireTime <= now)) return null;
  const ws = fc.forecast.filter((w) => w && w.timeEnd > now && Array.isArray(w.bins)).sort((a, b) => a.timeEnd - b.timeEnd);
  const w = ws[0];
  if (!w) return null;
  const main = fc.model && fc.model.parameters && fc.model.parameters.magMain;
  const bin = (m) => w.bins.find((b) => b.magnitude === m);
  const rows = AFTER_MAGS.filter((m) => !(main <= m) && bin(m)).map((m) => ({ mag: m, p: bin(m).probability }));
  const m3 = bin(3);
  const bigger = w.aboveMainshockMag && Number.isFinite(w.aboveMainshockMag.probability) ? w.aboveMainshockMag.probability : null;
  return {
    label: String(w.label || '').toLowerCase(), from: w.timeStart, to: w.timeEnd, issued: fc.creationTime || w.timeStart,
    rows, count: m3 ? { median: m3.median, lo: m3.p95minimum, hi: m3.p95maximum } : null,
    main: Number.isFinite(main) ? main : null, bigger,
  };
}

// A probability as people read one: never '0%' for something possible, nor '100%'.
export function pct(p) {
  if (!(p > 0)) return '0%';
  if (p < 0.01) return '<1%';
  if (p > 0.99) return '>99%';
  return `${Math.round(p * 100)}%`;
}
