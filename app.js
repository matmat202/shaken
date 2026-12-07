// Shaken: the page. Logic lives in quake-logic.js; this file only reads and draws.
import {
  PERIODS, RADII, DEFAULT_KM, parseFeed, depthLabel, inPeriod, sortEvents, nearEvents, nearest, summary,
  band, dotR, fmtMag, ago, whenLabel, kmLabel, latLonLabel, matchPlaces, placeLabel, placeFromLink, P,
  encodeState, decodeState, HISTORY, HIST_LIMIT, HIST_MAGS, historyURLs, fastListURL, biggest, feltHere, FELT_WORDS, widenings, widenLabel,
  DETAIL, forecastURL, aftershockOutlook, pct, ringPoints, mapView, dotScale, WORLD_VIEW,
  nearestPlace, coarse, refreshDue, pinAt, dotAt, tapPoint, SORT_WORD, zoneAt, thereLabel, sequences, seqLabel, mainsOnly, fadedDots,
} from './quake-logic.js';

const FEED = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_month.geojson';
const NS = 'http://www.w3.org/2000/svg';
const PAGE = 25;
const WORDS = { day: 'today', week: 'this week', month: 'this month', ever: 'since 1900' };
const DAMAGE = { yellow: 'some damage likely', orange: 'significant damage likely', red: 'extensive damage likely' };
const SPAN = { day: 'the past day', week: 'the past week', month: 'the past month', ever: 'the USGS catalogue since 1900' };
const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('en-US');

const state = { period: 'week', near: null, at: null, r: DEFAULT_KM, sort: 'big', shown: PAGE, hideAft: false };
// The map zooms to the circle once there is one; this shows the whole world instead.
let worldView = false;
// The quake a row's badge asked to see on the map (its id), or null. Dropped once it leaves the list.
let pin = null;
// A ?q= link can outlive the quake it marks: the feed is a rolling window, so one
// shared from the month view is gone thirty days later. pinGone says so once,
// instead of opening a page that quietly ignores half the link.
let pinGone = false;
let copyTimer = null;
let FEEDDOC = null, ALL = [], SEQ = new Map(), WORLD = null, PLACES = null, ZONES = null, placesP = null;
// Since 1900 is asked of the catalogue per place, radius and sort: {key, status, events, counts}.
let HIST = { key: null, status: 'idle', events: [], counts: [] };

function el(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.append(e);
  return e;
}

const now = () => (FEEDDOC && FEEDDOC.generated) || Date.now();
const ever = () => state.period === HISTORY;
const events = () => (ever() ? HIST.events : inPeriod(ALL, now(), state.period));
// The point the list is about, or null for the whole world.
const here = () => state.at;
// Closest first needs a place; without one the list is biggest first and the menu says so.
const sortBy = () => (state.sort === 'near' && !here() ? 'big' : state.sort);
const hereLabel = () => state.near || (state.at && state.at.label) || '';

function sync() {
  let at = state.near ? null : state.at, near = state.near;
  // The browser's own position never goes into the address bar, which is what gets shared:
  // the nearest town does, or the point to 0.1°.
  if (at && at.mine) { near = at.town; at = at.town ? null : coarse(at); }
  history.replaceState(null, '', location.pathname + encodeState({ ...state, near, at, q: pin }));
}

// ---- map --------------------------------------------------------------------------

const circle = (lat, lon, r) => 'M' + ringPoints(lat, lon, r).map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join('L') + 'Z';

function drawMap() {
  const list = events(), at = here();
  const near = at ? nearEvents(list, at, state.r) : null;
  const inside = near ? new Set(near.map((e) => e.id)) : null;
  // The map follows the list's 'Hide aftershocks' box so the two show the same set. Only
  // on the live periods: drawList hides the box on 'ever', and SEQ is built from the month
  // feed, which means nothing to the 1900 catalogue (whose ids it could still collide with).
  const faded = fadedDots(list, inside, SEQ, state.hideAft && !ever());
  // Zoomed to the circle, and to the nearest quake when the circle is empty.
  const V = at && !worldView ? mapView(at, state.r, near.length ? null : nearest(list, at)) : WORLD_VIEW;
  const wraps = V[0] < -180 || V[0] + V[2] > 180;
  const inView = (e) => e.lat >= -V[1] - V[3] && e.lat <= -V[1] && [-360, 0, 360].some((dx) => e.lon + dx >= V[0] && e.lon + dx <= V[0] + V[2]);
  const k = dotScale(V, V[2] < WORLD_VIEW[2] ? list.filter(inView).map((e) => dotR(e.mag)) : []);
  const svg = el('svg', { viewBox: V.map((v) => +v.toFixed(3)).join(' '), role: 'img' });
  el('rect', { class: 'sea', x: V[0], y: V[1], width: V[2], height: V[3] }, svg);
  if (WORLD) el('path', { class: 'land', d: WORLD.land }, svg);
  const g = el('g', { id: 'qs' }, svg);
  const pinned = pin && list.find((e) => e.id === pin);
  // Only settle the mark against a list that has ARRIVED. Before the feed answers ALL is
  // empty, and 'ever' redraws once with an empty HIST while the catalogue is still being
  // asked -- dropping the mark there would lose every ?p=ever&q= link on the first paint.
  const settled = ever() ? HIST.status === 'ok' : !!FEEDDOC;
  if (pin && !pinned && settled) { pinGone = true; pin = null; }
  for (const e of list.slice().sort((a, b) => (a === pinned) - (b === pinned) || a.mag - b.mag)) {
    const c = el('circle', { class: `q b${band(e.mag)}${faded.ids.has(e.id) ? ' out' : ''}`,
      cx: e.lon.toFixed(2), cy: (-e.lat).toFixed(2), r: (dotR(e.mag) * k).toFixed(3), 'data-id': e.id }, g);
    el('title', {}, c).textContent = `M${fmtMag(e.mag)} · ${e.place} · ${ago(e.time, Date.now())}`;
  }
  // A view across the antimeridian draws the world again beside itself, land under quakes.
  // Real copies, not <use>: the page's CSS does not reach into a <use> (its land drew black).
  if (wraps) for (const dx of [-360, 360]) {
    const land = svg.querySelector('.land');
    if (land) { const c = land.cloneNode(); c.removeAttribute('id'); c.setAttribute('transform', `translate(${dx} 0)`); g.before(c); }
    const q = g.cloneNode(true); q.removeAttribute('id'); q.setAttribute('class', 'wrap'); q.setAttribute('transform', `translate(${dx} 0)`); svg.append(q);
  }
  if (at) {
    const d = circle(at.lat, at.lon, state.r);
    for (const dx of [-360, 0, 360]) el('path', { class: 'ring', d, transform: `translate(${dx} 0)` }, svg);
    for (const dx of wraps ? [-360, 0, 360] : [0]) el('circle', { class: 'here', cx: (at.lon + dx).toFixed(2), cy: (-at.lat).toFixed(2), r: (1.6 * k).toFixed(3) }, svg);
  }
  const pm = pinned && pinAt(pinned, V, dotR(pinned.mag) * k);
  // Copies a world away too: a quake at the map's edge (Fiji, Tonga) rings on both sides.
  if (pm) for (const dx of [0, -360, 360]) el('circle', { class: 'pin', cx: (pm.cx + dx).toFixed(2), cy: pm.cy.toFixed(2), r: pm.r.toFixed(3), ...(dx ? {} : { 'data-id': pinned.id }) }, svg);
  $('pinNote').hidden = !pinned && !pinGone;
  $('pinCopy').hidden = !pinned; // nothing to share when the mark could not be found
  if (pinned) {
    const a = document.createElement('a'); a.href = pinned.url; a.rel = 'noopener'; a.textContent = pinned.place;
    $('pinText').replaceChildren(`Marked: M${fmtMag(pinned.mag)} · `, a, ` · ${ago(pinned.time, Date.now())}`);
  }
  else if (pinGone) $('pinText').textContent = 'The quake this link marked is not in this view — it may be older than the period, or outside it.';
  for (const b of document.querySelectorAll('#list button.mag')) b.setAttribute('aria-pressed', String(b.dataset.id === pin));
  $('zoom').hidden = !at;
  $('zoom').textContent = worldView ? 'Zoom to the circle' : 'Show the whole world';
  svg.setAttribute('aria-label', `${V[2] === WORLD_VIEW[2] ? 'World map' : 'Map'} of ${fmt(list.length)} earthquakes in ${SPAN[state.period]}` +
    (at ? `, with a ${state.r} km circle around ${hereLabel()}` : '') +
    (faded.aft ? `, ${fmt(faded.aft)} aftershocks drawn faded` : ''));
  svg.addEventListener('click', (ev) => {
    const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const m = svg.getScreenCTM(); if (!m) return;
    const p = pt.matrixTransform(m.inverse());
    // A finger on a dot means that quake: it is marked and named, and the circle is kept
    // round it (tapPoint). Anywhere else, the circle goes where the finger went.
    const hit = dotAt(list, p, k, 1 / m.a);
    if (hit) { pin = hit.id; pinGone = false; }
    const { lat, lon } = tapPoint(p, hit, state.r);
    setPoint({ lat, lon, label: latLonLabel(lat, lon) });
  });
  $('mapSvg').replaceChildren(svg);
}

// ---- stats and list -----------------------------------------------------------------

function drawStats() {
  for (const b of document.querySelectorAll('#periods button')) b.setAttribute('aria-pressed', String(b.dataset.p === state.period));
  if (ever()) return drawHistStats();
  $('sNl').textContent = 'earthquakes M2.5+'; $('s5l').textContent = 'M5 or more'; $('s6l').textContent = 'M6 or more';
  const list = events(), s = summary(list);
  $('sN').textContent = fmt(s.n); $('s5').textContent = fmt(s.m5); $('s6').textContent = fmt(s.m6);
  if (s.max) {
    $('sMax').textContent = `M${fmtMag(s.max.mag)} · ${s.max.place}`;
    $('sMaxSub').textContent = `the biggest ${WORDS[state.period]}, ${ago(s.max.time, Date.now())}`;
  } else { $('sMax').textContent = 'None'; $('sMaxSub').textContent = `in ${SPAN[state.period]}`; }
}

function drawHistStats() {
  const mags = HIST_MAGS[here() ? 'near' : 'world'];
  const ids = ['sN', 's5', 's6'];
  ids.forEach((id, i) => {
    $(id + 'l').textContent = i ? `M${mags[i]} or more` : `earthquakes M${mags[i]}+`;
    const c = HIST.counts[i];
    $(id).textContent = HIST.status === 'error' ? '–' : c == null ? '…' : fmt(c);
  });
  const big = HIST.status === 'ok' ? summary(HIST.events).max : null;
  if (HIST.status === 'loading') { $('sMax').textContent = 'Asking the USGS catalogue…'; $('sMaxSub').textContent = 'every quake since 1900'; }
  else if (HIST.status === 'error') { $('sMax').textContent = 'Could not reach the USGS catalogue.'; $('sMaxSub').textContent = 'Try again in a minute, or pick a shorter period.'; }
  else if (big && state.sort !== 'new') {
    $('sMax').textContent = `M${fmtMag(big.mag)} · ${big.place}`;
    $('sMaxSub').textContent = `the biggest since 1900, in ${new Date(big.time).getUTCFullYear()}`;
  } else if (big) {
    $('sMax').textContent = `M${fmtMag(big.mag)} · ${big.place}`;
    $('sMaxSub').textContent = `the biggest of the latest ${fmt(HIST.events.length)}, in ${new Date(big.time).getUTCFullYear()}`;
  } else { $('sMax').textContent = 'None'; $('sMaxSub').textContent = 'in the USGS catalogue since 1900'; }
}

// One list call and three counts, in parallel; the counts can take seconds (Palo Alto's
// 67,347 M2.5+ took 8 s), so the list draws first and each count fills in as it lands.
// The list by magnitude is the catalogue's slow path (10-20 s near Palo Alto), so as soon as
// a count names a floor small enough to fetch whole, a second list by time races it and
// whichever answers first is drawn (quake-logic.js fastListURL).
function loadHistory() {
  const at = here(), u = historyURLs({ at, r: state.r, sort: state.sort });
  if (HIST.key === u.list && HIST.status !== 'error') return;
  const mine = HIST = { key: u.list, status: 'loading', events: [], counts: [], fastAsked: false, by: null };
  const known = {}, asks = new Set();
  const get = (url, ctl) => fetch(url, ctl && { signal: ctl.signal }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  const list = (url, pick) => {
    const ctl = new AbortController(); asks.add(ctl);
    get(url, ctl).then((doc) => {
      if (HIST !== mine || mine.status === 'ok') return;
      mine.events = pick(parseFeed(doc).events); mine.status = 'ok'; mine.by = pick === same ? 'magnitude' : 'time';
      for (const c of asks) if (c !== ctl) c.abort();
      if (ever()) { drawStats(); drawMap(); drawList(); }
    }).catch(() => {
      asks.delete(ctl);
      if (HIST === mine && mine.status === 'loading' && !asks.size) { mine.status = 'error'; if (ever()) { drawStats(); drawList(); } }
    });
  };
  const same = (events) => events;
  list(u.list, same);
  const counted = (min, n) => {
    known[min] = n;
    const f = mine.status !== 'ok' && !mine.fastAsked && fastListURL(u.list, known);
    if (f) { mine.fastAsked = true; list(f, biggest); }
  };
  u.counts.forEach((c, i) => get(c.url).then((j) => {
    if (HIST !== mine || typeof j.count !== 'number') return;
    mine.counts[i] = j.count; counted(c.min, j.count);
    if (ever()) { drawStats(); if (i === 0 && mine.status === 'ok') drawList(); } // the list's note quotes the total
  }).catch(() => {}));
  u.plan.forEach((c) => get(c.url).then((j) => {
    if (HIST === mine && typeof j.count === 'number') counted(c.min, j.count);
  }).catch(() => {}));
}

const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const OLD = 300 * 86400e3;

const READER_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone, TZ_AT = new Map();
function row(e) {
  const li = document.createElement('li');
  // The badge marks this quake's dot on the map and brings the map into view: on a phone
  // the map is a screen or more above the row, and its dots are a pixel or two across.
  const m = document.createElement('button'); m.type = 'button'; m.className = `mag b${band(e.mag)}`; m.textContent = fmtMag(e.mag);
  m.dataset.id = e.id; m.setAttribute('aria-pressed', String(e.id === pin));
  m.setAttribute('aria-label', `M${fmtMag(e.mag)}: show on the map`); m.title = 'Show on the map';
  m.addEventListener('click', () => showOnMap(e.id));
  const t = document.createElement('div'); t.className = 't';
  const a = document.createElement('a'); a.href = e.url; a.textContent = e.place; a.rel = 'noopener';
  t.append(a);
  // USGS PAGER: green means no damage expected, which is nearly every row; only the
  // levels that predict damage or deaths are worth a tag.
  if (DAMAGE[e.alert]) { const g = document.createElement('span'); g.className = `tag ${e.alert}`; g.textContent = DAMAGE[e.alert]; t.append(g); }
  const meta = document.createElement('div'); meta.className = 'm';
  const bits = [ago(e.time, Date.now()), Date.now() - e.time > OLD ? dateFmt.format(new Date(e.time)) : whenLabel(e.time)];
  // Near a chosen place, the clock at the quake too: whether it struck at night there.
  if (e.d != null && PLACES && Date.now() - e.time <= OLD) {
    if (!TZ_AT.has(e.id)) TZ_AT.set(e.id, zoneAt(PLACES, ZONES, e.lat, e.lon));
    const there = thereLabel(e.time, TZ_AT.get(e.id), READER_TZ);
    if (there) bits.push(there);
  }
  if (e.depth != null) bits.push(depthLabel(e));
  if (e.felt) bits.push(`${fmt(e.felt)} felt report${e.felt === 1 ? '' : 's'}`);
  meta.textContent = bits.join(' · ');
  if (e.d != null) { const b = document.createElement('b'); b.textContent = ` · ${kmLabel(e.d)} away`; meta.append(b); }
  if (e.d != null) {
    const f = feltHere(e, e.d), s = document.createElement('span');
    s.className = `felt ${f}`; s.textContent = ` · ${FELT_WORDS[f]}`; meta.append(s);
  }
  t.append(meta);
  // Sequences are found in the month feed, so a Since-1900 row older than it carries none.
  const sq = seqLabel(SEQ.get(e.id));
  if (sq) { const q = document.createElement('div'); q.className = 'seq'; q.textContent = sq; t.append(q); }
  if (e.oaf) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'aft';
    b.textContent = 'Aftershock forecast'; b.setAttribute('aria-expanded', 'false');
    b.addEventListener('click', () => toggleForecast(e, b, t));
    t.append(b);
  }
  li.append(m, t);
  return li;
}

function showOnMap(id) {
  pin = pin === id ? null : id;
  pinGone = false;
  drawMap();
  sync(); // the address bar is what gets shared, so the mark goes in it

  if (pin) $('map').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

// ---- aftershock forecast, asked of USGS only when a row's button is pressed -------------

const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const FORECASTS = new Map(); // event id -> promise of the outlook (null when USGS has none current)
const getJSON = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });

function loadForecast(e) {
  if (!FORECASTS.has(e.id)) {
    const p = getJSON(DETAIL(e.id)).then((d) => { const u = forecastURL(d); return u ? getJSON(u) : null; })
      .then((fc) => aftershockOutlook(fc, Date.now()));
    p.catch(() => FORECASTS.delete(e.id)); // a failed ask is asked again next time
    FORECASTS.set(e.id, p);
  }
  return FORECASTS.get(e.id);
}

function drawForecast(box, o) {
  box.replaceChildren();
  const line = (cls, text) => { const d = document.createElement('div'); if (cls) d.className = cls; d.textContent = text; box.append(d); return d; };
  if (!o) { line('', 'USGS has no current aftershock forecast for this quake.'); return; }
  line('h', `USGS aftershock forecast, ${dayFmt.format(new Date(o.from))} – ${dayFmt.format(new Date(o.to))} · updated ${ago(o.issued, Date.now())}`);
  const odds = o.rows.map((r) => `M${r.mag}+ ${pct(r.p)}`);
  if (o.bigger != null && o.main != null) odds.push(`bigger than this M${fmtMag(o.main)} ${pct(o.bigger)}`);
  if (odds.length) line('odds', `Chance of at least one: ${odds.join(' · ')}`);
  if (o.count) line('', o.count.hi > 0
    ? `Most likely ${fmt(o.count.median)} aftershocks of M3+ in that time (95% range ${fmt(o.count.lo)}–${fmt(o.count.hi)}).`
    : 'Few or no aftershocks of M3+ expected in that time.');
}

async function toggleForecast(e, b, t) {
  let box = t.querySelector('.after');
  if (box) { box.remove(); b.setAttribute('aria-expanded', 'false'); return; }
  box = document.createElement('div'); box.className = 'after'; box.setAttribute('role', 'status');
  box.textContent = 'Asking USGS…';
  t.append(box); b.setAttribute('aria-expanded', 'true');
  try { drawForecast(box, await loadForecast(e)); }
  catch { box.textContent = 'Could not reach USGS for the forecast. Press again to retry.'; }
}

function drawList() {
  const list = events(), at = here();
  const ol = $('list'), note = $('note'), wide = $('widen');
  note.hidden = true; wide.hidden = true; wide.replaceChildren();
  let rows;
  // Hide aftershocks: one row per sequence. Sequences are found in the month feed, so the
  // box is offered on the live periods only; nAft counts what it hides (or would).
  let nAft = 0, nAll = 0;
  const drop = (all) => { const kept = mainsOnly(all, SEQ); nAft = all.length - kept.length; nAll = all.length; return state.hideAft ? kept : all; };
  if (ever() && HIST.status !== 'ok') {
    rows = [];
    note.hidden = false;
    note.textContent = HIST.status === 'error' ? 'The USGS catalogue did not answer. Try again in a minute.' : 'Asking the USGS catalogue for every quake since 1900…';
    $('listTitle').textContent = at ? `Biggest within ${fmt(state.r)} km of ${hereLabel()} since 1900` : 'Biggest in the world since 1900';
  } else if (ever()) {
    rows = sortEvents(at ? nearEvents(list, at, state.r + 1) : list, sortBy());
    // The catalogue cannot order by distance: closest first is the biggest 200, re-ordered.
    const what = `${sortBy() === 'new' ? 'Latest' : 'Biggest'} ${fmt(Math.min(rows.length, HIST_LIMIT))}`;
    $('listTitle').textContent = at ? `${what} within ${fmt(state.r)} km of ${hereLabel()} since 1900${sortBy() === 'near' ? ', closest first' : ''}` : `${what} in the world since 1900`;
    if (!rows.length) {
      note.hidden = false;
      note.textContent = `Nothing of magnitude 2.5 or more within ${fmt(state.r)} km in the USGS catalogue since 1900. Try a wider circle.`;
    } else if (at && rows.length >= HIST_LIMIT) {
      note.hidden = false;
      note.textContent = `The ${state.sort === 'new' ? 'latest' : 'biggest'} ${fmt(HIST_LIMIT)} of ${HIST.counts[0] != null ? fmt(HIST.counts[0]) : 'all'} in the catalogue. Older and smaller quakes are under-recorded, more so outside the US.`;
    }
  } else if (at) {
    rows = drop(sortEvents(nearEvents(list, at, state.r), sortBy()));
    $('listTitle').textContent = `${SORT_WORD[sortBy()]} within ${fmt(state.r)} km of ${hereLabel()}`;
    if (!rows.length && nAll) {
      note.hidden = false;
      note.textContent = `All ${fmt(nAll)} within ${fmt(state.r)} km are aftershocks. Untick "Hide aftershocks" to see them.`;
    } else if (!rows.length) {
      const n = nearest(list, at);
      note.hidden = false;
      note.textContent = `Nothing of magnitude 2.5 or more within ${fmt(state.r)} km in ${SPAN[state.period]}.` +
        (n ? ` The nearest was ${kmLabel(n.d)} away:` : '');
      if (n) rows = [n];
      // Counted as the list would count them, so a ticked "Hide aftershocks" holds there too.
      const count = (p, r) => { const l = nearEvents(inPeriod(ALL, now(), p), at, r); return (state.hideAft ? mainsOnly(l, SEQ) : l).length; };
      const ws = widenings(count, state.period, state.r);
      for (const w of ws) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'widen'; b.textContent = widenLabel(w, state.period, state.r);
        b.addEventListener('click', () => { state.period = w.period; state.r = w.r; state.shown = PAGE; drawAll(); });
        wide.append(b);
      }
      wide.hidden = !ws.length;
    }
  } else {
    rows = drop(sortEvents(list, sortBy()));
    $('listTitle').textContent = `${SORT_WORD[sortBy()]} in the world ${WORDS[state.period]}`;
  }
  ol.replaceChildren(...rows.slice(0, state.shown).map(row));
  // A tapped point or a ?near= link can draw before the towns are in; their zones come with them.
  if (at && !PLACES && !placesP) loadPlaces().then(() => drawList()).catch(() => {});
  $('more').hidden = rows.length <= state.shown;
  $('more').textContent = `Show more (${fmt(rows.length - state.shown)} left)`;
  $('aftBox').hidden = ever() || !nAft;
  $('hideAft').checked = state.hideAft;
  $('aftN').textContent = `(${fmt(nAft)} of ${fmt(nAll)})`;
  $('sortNear').disabled = !at;
  $('sort').value = sortBy();
  $('km').value = String(state.r);
}

function drawAll() { if (ever()) loadHistory(); drawStats(); drawMap(); drawList(); sync(); }

// ---- choosing a place -----------------------------------------------------------------

function setPoint(at, name = null) {
  state.at = at; state.near = name; state.shown = PAGE; worldView = false;
  $('near').value = name || (at ? at.label : '');
  closeOpts();
  drawAll();
}

async function loadPlaces() {
  placesP ||= fetch('data/places.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  try { const doc = await placesP; ZONES = doc.zones; PLACES = doc.places; return PLACES; }
  catch (e) { placesP = null; throw e; }
}

let opts = [], active = -1;
function closeOpts() {
  opts = []; active = -1;
  $('nearList').hidden = true;
  $('near').setAttribute('aria-expanded', 'false');
  $('near').removeAttribute('aria-activedescendant');
}
function drawOpts() {
  const ul = $('nearList');
  ul.replaceChildren();
  opts.forEach((p, i) => {
    const li = document.createElement('li');
    li.id = `opt${i}`; li.setAttribute('role', 'option'); li.dataset.i = i;
    li.setAttribute('aria-selected', String(i === active));
    li.textContent = placeLabel(p);
    ul.append(li);
  });
  if (!opts.length) {
    const li = document.createElement('li'); li.className = 'none';
    li.textContent = 'No town by that name. Try a bigger place nearby, or tap the map.';
    ul.append(li);
  }
  ul.hidden = false;
  $('near').setAttribute('aria-expanded', 'true');
  if (active >= 0) { $('near').setAttribute('aria-activedescendant', `opt${active}`); $(`opt${active}`).scrollIntoView({ block: 'nearest' }); }
  else $('near').removeAttribute('aria-activedescendant');
}
const pick = (p) => setPoint({ lat: p[P.LAT], lon: p[P.LON] }, placeLabel(p));

async function onNearInput() {
  const v = $('near').value;
  if (!v.trim()) { closeOpts(); if (state.at) setPoint(null); return; }
  try { await loadPlaces(); }
  catch { opts = []; $('nearList').hidden = false; $('nearList').textContent = 'Could not load the list of towns. Try reloading.'; return; }
  if ($('near').value !== v) return; // typed on while loading
  opts = matchPlaces(PLACES, v); active = opts.length ? 0 : -1;
  drawOpts();
}

function wire() {
  const box = $('near');
  box.addEventListener('focus', () => { loadPlaces().catch(() => {}); });
  box.addEventListener('input', onNearInput);
  box.addEventListener('keydown', (e) => {
    if ($('nearList').hidden) { if (e.key === 'ArrowDown' && box.value.trim()) { onNearInput(); e.preventDefault(); } return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!opts.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : opts.length - 1)) % opts.length;
      drawOpts(); e.preventDefault();
    } else if (e.key === 'Enter') {
      if (active >= 0 && opts[active]) pick(opts[active]);
      e.preventDefault();
    } else if (e.key === 'Escape') {
      closeOpts(); box.value = hereLabel(); e.preventDefault();
    }
  });
  box.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement === box) return;
    closeOpts();
    if (state.at && box.value.trim()) box.value = hereLabel(); // a half-typed edit does not stick
  }, 150));
  $('nearList').addEventListener('mousedown', (e) => e.preventDefault());
  $('nearList').addEventListener('click', (e) => {
    const i = e.target.closest('li[data-i]')?.dataset.i;
    if (i != null && opts[i]) pick(opts[i]);
  });
  const HINT = $('hint').textContent;
  $('locate').addEventListener('click', () => {
    if (!navigator.geolocation) { $('hint').textContent = 'This browser cannot share its location. Type a town or tap the map.'; return; }
    $('locate').textContent = 'Locating…';
    navigator.geolocation.getCurrentPosition((pos) => {
      $('locate').textContent = 'Use my location';
      $('hint').textContent = HINT;
      const at = { lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'your location', mine: true, town: null };
      setPoint(at);
      // Name the nearest town once the list is in; the list stays exact to the real position.
      loadPlaces().then((pl) => {
        const n = state.at === at && nearestPlace(pl, at.lat, at.lon);
        if (!n) return;
        const was = at.label;
        at.town = placeLabel(n.place); at.label = `you, near ${n.place[P.NAME]}`;
        if ($('near').value === was) $('near').value = at.label; // not over a town being typed
        drawAll();
      }).catch(() => {});
    }, (err) => {
      $('locate').textContent = 'Use my location';
      $('hint').textContent = err && err.code === 1
        ? 'Location was not shared. Type a town or tap the map instead.'
        : 'Could not find your location just now. Type a town or tap the map instead.';
    }, { maximumAge: 600e3, timeout: 15e3 });
  });
  for (const r of RADII) { const o = document.createElement('option'); o.value = r; o.textContent = `${fmt(r)} km`; $('km').append(o); }
  $('km').addEventListener('change', () => { state.r = Number($('km').value) || DEFAULT_KM; state.shown = PAGE; drawAll(); });
  $('sort').addEventListener('change', () => { state.sort = $('sort').value; state.shown = PAGE; if (ever()) drawAll(); else { drawList(); sync(); } });
  $('hideAft').addEventListener('change', () => { state.hideAft = $('hideAft').checked; state.shown = PAGE; drawList(); drawMap(); sync(); });
  $('periods').addEventListener('click', (e) => {
    const p = e.target.closest('button[data-p]')?.dataset.p;
    if (p && (PERIODS[p] || p === HISTORY) && p !== state.period) { state.period = p; state.shown = PAGE; drawAll(); }
  });
  $('zoom').addEventListener('click', () => { worldView = !worldView; drawMap(); });
  $('pinClear').addEventListener('click', () => { pin = null; pinGone = false; drawMap(); sync(); });
  // The mark is in the address bar, which on a phone is the one thing that is awkward to
  // reach. The button hands over the whole link, and says so for two seconds; if the
  // clipboard is refused (no permission, or an insecure origin) it says that instead of
  // pretending it worked.
  $('pinCopy').addEventListener('click', async () => {
    const b = $('pinCopy');
    try { await navigator.clipboard.writeText(location.href); b.textContent = 'Link copied'; }
    catch { b.textContent = 'Press and hold the address bar'; }
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { b.textContent = 'Copy link'; }, 2500);
  });
  $('more').addEventListener('click', () => { state.shown += PAGE * 4; drawList(); });
}

// ---- start ----------------------------------------------------------------------------

async function fetchFeed() {
  const r = await fetch(FEED, { cache: 'no-cache' });
  if (!r.ok) throw new Error(r.status);
  return parseFeed(await r.json());
}

// How old the copy on screen is, said again on every tick, so a feed that stopped answering
// shows its age instead of looking current.
function stamp() {
  if (FEEDDOC && FEEDDOC.generated) $('gen').textContent = `; this copy was generated ${ago(FEEDDOC.generated, Date.now())}`;
}

// ---- staying live: the feed again every few minutes, while the tab is in view -------------

let fetchedAt = null, refreshing = false, pending = false, opened = null;
// Someone typing a town or reading an aftershock forecast keeps what they are looking at;
// the new copy is drawn on the first tick after they stop.
const busy = () => document.activeElement === $('near') || !!document.querySelector('#list .after');
function redrawIfIdle() {
  if (!pending || busy()) return;
  pending = false;
  if (!ever()) { drawStats(); drawMap(); drawList(); }
}
async function tick() {
  stamp();
  redrawIfIdle();
  if (refreshing || !refreshDue(fetchedAt, Date.now(), document.hidden)) return;
  refreshing = true;
  try {
    const doc = await fetchFeed();
    fetchedAt = Date.now();
    FEEDDOC = doc; ALL = doc.events; SEQ = sequences(ALL);
    if (opened) { const go = opened; opened = null; await go(); } else { pending = true; redrawIfIdle(); }
    stamp();
  } catch { /* the copy on screen stays, and says how old it is */ } finally { refreshing = false; }
}

async function main() {
  const want = decodeState(location.search);
  Object.assign(state, { period: want.period, r: want.r, sort: want.sort, hideAft: want.hideAft });
  pin = want.q; // resolved against the feed by the first drawMap, which also reports it gone
  if (want.at) state.at = { ...want.at, label: latLonLabel(want.at.lat, want.at.lon) };
  wire();
  const worldP = fetch('data/world.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // What the page does once it has a feed: the first time, or when a failed first ask is
  // answered on a later tick.
  const first = async () => {
    WORLD = await worldP;
    if (want.near) {
      $('near').value = want.near;
      try {
        await loadPlaces();
        const p = placeFromLink(PLACES, want.near);
        if (p) { pick(p); return; }
        drawAll(); onNearInput(); // a fragment or an unknown town opens its suggestions instead
        return;
      } catch { /* the box says why when it is next used */ }
    }
    if (state.at) $('near').value = state.at.label;
    drawAll();
  };
  setInterval(tick, 60e3);
  document.addEventListener('visibilitychange', tick);
  try {
    FEEDDOC = await fetchFeed(); ALL = FEEDDOC.events; SEQ = sequences(ALL); fetchedAt = Date.now();
  } catch {
    $('sMax').textContent = 'Could not reach the USGS feed.';
    $('sMaxSub').textContent = 'Trying again every minute.';
    WORLD = await worldP; drawMap();
    opened = first; // fetchedAt is still null, so the next tick asks again
    return;
  }
  stamp();
  await first();
}
main();
