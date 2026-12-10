// node site/quake-logic.test.mjs — the page's pure logic, on made-up quakes and on a frozen
// copy of the real USGS feed (test/fixture.json, fetched 2026-10-26) whose facts were
// counted separately in Python, not by this module. Exit 1 on any failure.
//   test/plant.sh   # mutates a copy of the logic; each mutant must FAIL this suite
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
const L = await import(process.env.LOGIC ? pathToFileURL(process.env.LOGIC).href : './quake-logic.js');
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
// Fixtures live in ../test/ in the working tree and in ./test/ in the published copy (which
// is flat). ./test/ is tried FIRST: a worktree's .publish is a symlink into the main checkout,
// so ../test/ there resolves to the MAIN tree's fixtures and the staged suite would grade a
// shipped copy against data it is not shipping (proved 2026-12-01: the staged suite passed
// 329/329 with its own fixture.json gutted to 3 features). Missing in both is a hard failure.
const fixture = (name) => {
  const hit = [here(`./test/${name}`), here(`../test/${name}`)].find(existsSync);
  if (!hit) { console.log(`FAIL fixture ${name} is in neither ./test/ nor ../test/`); process.exit(1); }
  return hit;
};

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log(`FAIL ${name} ${extra}`); } };
const eq = (name, a, b) => ok(name, JSON.stringify(a) === JSON.stringify(b), `got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
const near = (name, a, b, tol) => ok(name, Math.abs(a - b) <= tol, `got ${a} want ${b} ±${tol}`);

// --- distance ------------------------------------------------------------------------
near('San Francisco to Los Angeles', L.km(37.7749, -122.4194, 34.0522, -118.2437), 559, 2);
near('London to Paris', L.km(51.5074, -0.1278, 48.8566, 2.3522), 344, 1);
near('across the antimeridian is short', L.km(0, 179.5, 0, -179.5), 111.2, 0.2);
near('pole to pole', L.km(90, 0, -90, 0), 20015, 2);
eq('same point', L.km(10, 20, 10, 20), 0);

// --- a made-up feed --------------------------------------------------------------------
const now = Date.UTC(2026, 9, 26, 12);
const H = 3600e3, D = 24 * H;
const F = (id, mag, hoursAgo, lat, lon, extra = {}) => ({
  type: 'Feature', id, properties: { mag, place: `${id} place`, time: now - hoursAgo * H, url: `u/${id}`, felt: null, tsunami: 0, alert: null, type: 'earthquake', ...extra },
  geometry: { type: 'Point', coordinates: [lon, lat, 10] },
});
const fake = { metadata: { generated: now }, features: [
  F('a', 4.1, 2, 37.5, -122.0),
  F('b', 6.2, 30, 35.0, 139.0, { tsunami: 1 }),
  F('c', 3.0, 5 * 24, 37.9, -122.3),
  F('d', 6.2, 3, -20.0, -175.0),
  F('e', 7.1, 20 * 24, 0, 0),
  F('slide', 3.3, 1, 37.5, -122.0, { type: 'landslide' }),
  F('nomag', null, 1, 37.5, -122.0),
  { type: 'Feature', id: 'nogeo', properties: { mag: 5, time: now, type: 'earthquake' }, geometry: null },
] };
const pf = L.parseFeed(fake);
eq('only earthquakes with a magnitude and a point', pf.events.map((e) => e.id), ['a', 'd', 'b', 'c', 'e']);
eq('newest first', pf.events.map((e) => e.time).every((t, i, a) => !i || a[i - 1] >= t), true);
eq('generated carried', pf.generated, now);
eq('fields', (({ id, mag, lat, lon, depth, tsunami, felt }) => ({ id, mag, lat, lon, depth, tsunami, felt }))(pf.events[2]),
  { id: 'b', mag: 6.2, lat: 35, lon: 139, depth: 10, tsunami: true, felt: 0 });
eq('an empty or broken feed is no quakes, not a throw', [L.parseFeed(null).events, L.parseFeed({}).events], [[], []]);

eq('past day', L.inPeriod(pf.events, now, 'day').map((e) => e.id), ['a', 'd']);
eq('past week', L.inPeriod(pf.events, now, 'week').map((e) => e.id), ['a', 'd', 'b', 'c']);
eq('past month', L.inPeriod(pf.events, now, 'month').length, 5);
eq('an unknown period is the default', L.inPeriod(pf.events, now, 'year').length, 4);
eq('the edge of a day is in it', L.inPeriod([{ time: now - D }], now, 'day').length, 1);
eq('a time after now is not in it', L.inPeriod([{ time: now + 1 }], now, 'day').length, 0);

eq('biggest first, the more recent of a tie first', L.sortEvents(pf.events, 'big').map((e) => e.id), ['e', 'd', 'b', 'a', 'c']);
eq('a tie sorts by time even from the wrong order', L.sortEvents(pf.events.slice().reverse(), 'big').map((e) => e.id), ['e', 'd', 'b', 'a', 'c']);
eq('newest first', L.sortEvents(pf.events, 'new').map((e) => e.id), ['a', 'd', 'b', 'c', 'e']);
eq('sorting copies', pf.events.map((e) => e.id), ['a', 'd', 'b', 'c', 'e']);

const pa = { lat: 37.44, lon: -122.14 };
eq('within 100 km of Palo Alto', L.nearEvents(pf.events, pa, 100).map((e) => e.id).sort(), ['a', 'c']);
eq('distances are kept', L.nearEvents(pf.events, pa, 100).every((e) => e.d > 0 && e.d < 100), true);
eq('nothing within 10 km', L.nearEvents(pf.events, pa, 10), []);
eq('the nearest of all', L.nearest(pf.events, pa).id, 'a');
eq('the nearest of nothing', L.nearest([], pa), null);

const s = L.summary(pf.events);
eq('summary', { n: s.n, max: s.max.id, m5: s.m5, m6: s.m6, m7: s.m7, tsunami: s.tsunami }, { n: 5, max: 'e', m5: 3, m6: 3, m7: 1, tsunami: 1 });
eq('summary of a tie picks the more recent', L.summary(L.inPeriod(pf.events, now, 'week')).max.id, 'd');
eq('summary of nothing', L.summary([]), { n: 0, max: null, m5: 0, m6: 0, m7: 0, tsunami: 0 });

eq('bands', [2.5, 3.99, 4, 5.0, 5.99, 6, 7, 9.1].map(L.band), [0, 0, 1, 2, 2, 3, 4, 4]);
ok('dots grow with magnitude', L.dotR(2.5) < L.dotR(5) && L.dotR(5) < L.dotR(7) && L.dotR(2.5) > 0);
eq('ago', [30e3, 10 * 60e3, 3 * H, 30 * H, 40 * H, 3 * D].map((t) => L.ago(now - t, now)), ['just now', '10 min ago', '3 h ago', '30 h ago', '2 days ago', '3 days ago']);
eq('one day', L.ago(now - 36 * H, now), '2 days ago');
eq('km labels', [L.kmLabel(3.24), L.kmLabel(60.7), L.kmLabel(1240.4)], ['3.2 km', '61 km', '1,240 km']);
eq('lat/lon label', [L.latLonLabel(37.44, -122.14), L.latLonLabel(-33.87, 151.21)], ['37.44°N, 122.14°W', '33.87°S, 151.21°E']);
// The hemisphere letters turn AT zero, and a point less than a degree out is still N or E.
// Both cases above are more than a degree from both lines, so `lat >= 0` could become
// `lat > 0` or `lat >= 1` and neither would notice (mutwatch 2026-12-04: four survivors).
eq('lat/lon label: zero reads north and east', L.latLonLabel(0, 0), '0.00°N, 0.00°E');
eq('lat/lon label: inside the first degree', [L.latLonLabel(0.5, 0.5), L.latLonLabel(-0.5, -0.5)], ['0.50°N, 0.50°E', '0.50°S, 0.50°W']);

// --- places ----------------------------------------------------------------------------
const pl = [
  ['Springfield', 'Missouri', 'United States', 37.2, -93.3, 170000],
  ['Springfield', 'Illinois', 'United States', 39.8, -89.6, 114000],
  ['Springs', 'Gauteng', 'South Africa', -26.2, 28.4, 100000],
  ['São Paulo', 'São Paulo', 'Brazil', -23.5, -46.6, 10000000],
  ['Spring', 'Texas', 'United States', 30.1, -95.4, 60000],
];
eq('label skips a region named like the town', [L.placeLabel(pl[0]), L.placeLabel(pl[3])], ['Springfield, Missouri, United States', 'São Paulo, Brazil']);
eq('whole name above prefix, then list order', L.matchPlaces(pl, 'spring').map(L.placeLabel),
  ['Spring, Texas, United States', 'Springfield, Missouri, United States', 'Springfield, Illinois, United States', 'Springs, Gauteng, South Africa']);
eq('narrowed by region', L.matchPlaces(pl, 'springfield, ill').map(L.placeLabel), ['Springfield, Illinois, United States']);
eq('narrowed by country', L.matchPlaces(pl, 'spri, south').map(L.placeLabel), ['Springs, Gauteng, South Africa']);
eq('accents and case fold', L.matchPlaces(pl, 'SAO PAU').map((p) => p[0]), ['São Paulo']);
eq('letters NFD keeps whole', ['Tromsø', 'Łódź', 'Straße'].map(L.fold), ['tromso', 'lodz', 'strasse']);
eq('nothing typed', L.matchPlaces(pl, '  '), []);
// The browser's position becomes the nearest town for the shared link; listed order (biggest first) must not win.
eq('nearest town, not the biggest', L.placeLabel(L.nearestPlace(pl, 39.7, -89.7).place), 'Springfield, Illinois, United States');
near('nearest town: its distance', L.nearestPlace(pl, 39.7, -89.7).km, L.km(39.7, -89.7, 39.8, -89.6), 1e-9);
// 0.4° of latitude is 44.5 km, 0.5° is 55.6 km: either side of the 50 km bar.
eq('a town 44 km off is near, 56 km is not', [!!L.nearestPlace(pl, 39.4, -89.6), L.nearestPlace(pl, 39.3, -89.6)], [true, null]);
eq('mid-ocean has no town', L.nearestPlace(pl, 0, -140), null);
eq('coarse rounds to 0.1°, both signs', L.coarse({ lat: 36.9749, lon: -122.0349 }), { lat: 37, lon: -122 });
eq('coarse keeps a tenth', L.coarse({ lat: -33.8688, lon: 151.2093 }), { lat: -33.9, lon: 151.2 });
eq('limit', L.matchPlaces(pl, 's', 2).length, 2);
eq('by label', L.placeByLabel(pl, 'springfield, illinois, united states'), pl[1]);
eq('unknown label', L.placeByLabel(pl, 'Atlantis'), null);
// A link the page did not write: its own label first, else the top suggestion whose NAME is the whole query.
eq('link: the page\'s own label', L.placeFromLink(pl, 'Springfield, Illinois, United States'), pl[1]);
eq('link: a bare name is the biggest of that name', L.placeFromLink(pl, 'springfield'), pl[0]);
eq('link: a bare name ranks whole above prefix', L.placeFromLink(pl, 'Spring'), pl[4]);
eq('link: a region narrows it', L.placeFromLink(pl, 'Springfield, Illinois'), pl[1]);
eq('link: a fragment is not a town', L.placeFromLink(pl, 'springf'), null);
eq('link: a name that narrows to nothing', L.placeFromLink(pl, 'Springfield, Texas'), null);
eq('link: unknown', [L.placeFromLink(pl, 'Atlantis'), L.placeFromLink(pl, '')], [null, null]);

// --- URL state -------------------------------------------------------------------------
eq('defaults encode to nothing', L.encodeState({ period: 'week', r: 500, sort: 'big' }), '');
const st = { period: 'month', near: 'Palo Alto, California, United States', r: 250, sort: 'new' };
eq('round trip by name', L.decodeState(L.encodeState(st)), { period: 'month', near: st.near, at: null, r: 250, sort: 'new', q: null, hideAft: false });
const st2 = { period: 'day', near: null, at: { lat: 37.44, lon: -122.14 }, r: 500, sort: 'big' };
eq('round trip by point', L.decodeState(L.encodeState(st2)), { ...st2, q: null, hideAft: false });
eq('a radius without a place is dropped', L.encodeState({ period: 'week', r: 250 }), '');
eq('junk falls back', L.decodeState('?p=year&r=7&sort=x&at=999,0'), { period: 'week', near: null, at: null, r: 500, sort: 'big', q: null, hideAft: false });
eq('a name beats a point', L.decodeState('?near=Lagos&at=1,2').at, null);
// ?aft=hide -- the list with aftershocks left out. Off is the default and writes nothing.
eq('hiding aftershocks rides in the URL', L.encodeState({ period: 'week', r: 500, sort: 'big', hideAft: true }), '?aft=hide');
eq('showing them writes nothing', L.encodeState({ period: 'week', r: 500, sort: 'big', hideAft: false }), '');
eq('aft=hide decodes, anything else does not', ['?aft=hide', '?aft=1', '?aft=', ''].map((q) => L.decodeState(q).hideAft), [true, false, false, false]);
eq('hiding round trips beside a place', L.decodeState(L.encodeState({ ...st, hideAft: true })), { period: 'month', near: st.near, at: null, r: 250, sort: 'new', q: null, hideAft: true });

// ?q= -- the marked quake, so a shared link points at one quake rather than at a view.
// The ids here are real: nc75455061 and tx2026vcnlki from the frozen feed fixture, and
// official19060418131226300_12 (1906 San Francisco, 28 chars) from the 1900- archive --
// the longest id found in the 2,460 measured on 2026-11-17.
eq('a mark round trips on its own', L.decodeState(L.encodeState({ period: 'week', r: 500, sort: 'big', q: 'nc75455061' })),
  { period: 'week', near: null, at: null, r: 500, sort: 'big', q: 'nc75455061', hideAft: false });
eq('a mark alone is the only parameter', L.encodeState({ period: 'week', r: 500, sort: 'big', q: 'nc75455061' }), '?q=nc75455061');
eq('a mark travels beside a place and a period',
  L.decodeState(L.encodeState({ period: 'month', near: 'Palo Alto, California, United States', r: 250, sort: 'new', q: 'tx2026vcnlki' })),
  { period: 'month', near: 'Palo Alto, California, United States', at: null, r: 250, sort: 'new', q: 'tx2026vcnlki', hideAft: false });
eq('the longest real id survives, both ways',
  L.decodeState(L.encodeState({ period: 'ever', q: 'official19060418131226300_12' })).q, 'official19060418131226300_12');
eq('no mark means no q', L.encodeState({ period: 'week', r: 500, sort: 'big', q: null }), '');
// A junk id is dropped at BOTH ends: it never reaches the address bar, and one typed in
// is ignored rather than matched against the feed or echoed back out.
const badIds = ['', '  ', 'a'.repeat(41), 'nc754/550', 'nc754 550', '<script>', 'nc754.550', '../../etc/passwd', 'nc754%2f550', 'ñc754550'];
eq('junk ids never reach the address bar', badIds.map((b) => L.encodeState({ period: 'week', r: 500, sort: 'big', q: b })), badIds.map(() => ''));
eq('junk ids decode to null', badIds.map((b) => L.decodeState(`?q=${encodeURIComponent(b)}`).q), badIds.map(() => null));
eq('exactly 40 characters is in, 41 is out',
  [L.decodeState(`?q=${'a'.repeat(40)}`).q, L.decodeState(`?q=${'a'.repeat(41)}`).q], ['a'.repeat(40), null]);
eq('the id pattern matches every id in the frozen feed fixture and the live charset',
  ['nc75455061', 'us7000ttbh', 'aka2026vfmqfn', 'iscgem911261', 'usp0001aq1', 'official19060418131226300_12', 'ci3319401']
    .filter((i) => !L.QID.test(i)), []);

// --- the real feed, frozen -------------------------------------------------------------
// Counted in Python straight from the GeoJSON (2026-10-26): 1,952 features, 1,951
// earthquakes (one landslide); haversine with R = 6371.0088.
const fxFile = fixture('fixture.json');
const fx = JSON.parse(readFileSync(fxFile, 'utf8'));
const real = L.parseFeed(fx);
const gen = fx.metadata.generated;
eq('real: 1,951 of 1,952 features are earthquakes', [fx.features.length, real.events.length], [1952, 1951]);
const pick = (xs) => { const t = L.summary(xs); return [t.n, t.max.id, t.max.mag, t.m5, t.m6, t.m7, t.tsunami]; };
eq('real: past day', pick(L.inPeriod(real.events, gen, 'day')), [31, 'us6000u4yr', 5.5, 5, 0, 0, 0]);
eq('real: past week', pick(L.inPeriod(real.events, gen, 'week')), [373, 'us6000u43g', 7, 66, 6, 1, 4]);
eq('real: past month', pick(L.inPeriod(real.events, gen, 'month')), [1951, 'us6000u18k', 7.7, 193, 17, 2, 8]);
eq('real: the month\'s biggest is Panama', L.summary(real.events).max.place, '12 km WSW of Pitaloza Arriba, Panama');
const around = (lat, lon) => {
  const w = L.sortEvents(L.nearEvents(real.events, { lat, lon }, 500), 'big');
  const n = L.nearest(real.events, { lat, lon });
  return [w.length, w[0] ? w[0].id : null, w[0] ? Math.round(w[0].d * 10) / 10 : null, n.id, Math.round(n.d * 10) / 10];
};
eq('real: Palo Alto', around(37.44, -122.14), [53, 'nc75444322', 436.3, 'nc75443112', 60.7]);
eq('real: Tokyo', around(35.69, 139.69), [17, 'us6000tytg', 77.7, 'us6000u3rn', 26.8]);
eq('real: London has none within 500 km', around(51.51, -0.13), [0, null, null, 'us6000u13t', 954.6]);

// --- the shipped places ------------------------------------------------------------------
const placesFile = here('./data/places.json');
if (existsSync(placesFile)) {
  const P = JSON.parse(readFileSync(placesFile, 'utf8')).places;
  ok('shipped: 31,000+ places', P.length > 31000, P.length);
  eq('shipped: biggest first', P.every((p, i) => !i || P[i - 1][5] >= p[5]), true);
  eq('shipped: palo alto', L.matchPlaces(P, 'palo alto').map(L.placeLabel)[0], 'Palo Alto, California, United States');
  eq('shipped: the biggest Springfield first', L.placeLabel(L.matchPlaces(P, 'springfield')[0]), 'Springfield, Missouri, United States');
  eq('shipped: a phone in Santa Cruz is near Santa Cruz', L.placeLabel(L.nearestPlace(P, 36.9741, -122.0308).place), 'Santa Cruz, California, United States');
  eq('shipped: tokyo', L.placeLabel(L.matchPlaces(P, 'tokyo')[0]), 'Tokyo, Japan');
  eq('shipped: links that name a town loosely', ['Tokyo', 'Tokyo, Tokyo, Japan', 'Paris', 'san francisco', 'Mexico City'].map((q) => L.placeLabel(L.placeFromLink(P, q))),
    ['Tokyo, Japan', 'Tokyo, Japan', 'Paris, Île-de-France, France', 'San Francisco, California, United States', 'Mexico City, Mexico']);
  eq('shipped: a link fragment resolves to nothing', L.placeFromLink(P, 'Tok'), null);
  // 132 shipped labels (the '(near …)' ones among them) are not found by matchPlaces at all, measured 2026-12-03: the page's own link must still restore them.
  const nearOnes = P.filter((p) => p[L.P.NEAR]).slice(0, 20);
  ok('shipped: a (near …) town found by its own link', nearOnes.length === 20 && nearOnes.every((p) => L.placeFromLink(P, L.placeLabel(p)) === p), nearOnes.length);
  const lbl = 'Palo Alto, California, United States';
  eq('shipped: label round trip', L.placeLabel(L.placeByLabel(P, lbl)), lbl);
  // The layout app.js reads by name (P.LAT, P.LON): a changed index would put the dot elsewhere.
  const pa = L.placeByLabel(P, 'Palo Alto, California, United States');
  eq('shipped: P names the columns', [pa[L.P.NAME], pa[L.P.A1], pa[L.P.CC], pa[L.P.LAT], pa[L.P.LON], pa[L.P.POP]], ['Palo Alto', 'California', 'United States', 37.44, -122.14, 66853]);
  eq('shipped: "victoria" is eight Victorias (nine have the whole name, so no prefix gets in)', L.matchPlaces(P, 'victoria').map((p) => p[0]), Array(8).fill('Victoria'));
  // Two towns, one label (two Hayes in England): placeByLabel folds and takes the first
  // match, so without a hint the second can be seen in the list but never picked or shared.
  const labels = P.map((p) => L.fold(L.placeLabel(p)));
  const dup = labels.filter((l, i) => labels.indexOf(l) !== i);
  eq('shipped: no two towns share a label', [dup.length, dup.slice(0, 3)], [0, []]);
  const hayes = L.matchPlaces(P, 'hayes, england').map(L.placeLabel).filter((l) => l.startsWith('Hayes'));
  eq('shipped: both Hayes listed, the smaller with its neighbour', hayes,
    ['Hayes, England, United Kingdom', 'Hayes (near Beckenham), England, United Kingdom']);
  const small = P.find((p) => p[L.P.NAME] === 'Hayes' && p[L.P.NEAR]);
  eq('shipped: the hinted label opens that town, not its namesake',
    L.placeByLabel(P, 'Hayes (near Beckenham), England, United Kingdom'), small);
  eq('shipped: the bare label still opens the bigger one, as old ?at= links did',
    L.placeByLabel(P, 'Hayes, England, United Kingdom')[L.P.POP], 93928);
  ok('shipped: enough towns are hinted for the checks above to mean something',
    P.filter((p) => p[L.P.NEAR]).length >= 50, P.filter((p) => p[L.P.NEAR]).length);
  ok('shipped: a hint is a real town of the same country',
    P.every((p) => !p[L.P.NEAR] || P.some((o) => o[L.P.NAME] === p[L.P.NEAR] && o[L.P.CC] === p[L.P.CC])), true);
  // Each town's zone, read by app.js as zones[p[P.TZ]] to give the clock at a quake.
  const Zs = JSON.parse(readFileSync(placesFile, 'utf8')).zones;
  const bad = P.filter((p) => { try { new Intl.DateTimeFormat('en-US', { timeZone: Zs[p[L.P.TZ]] }); return !Zs[p[L.P.TZ]]; } catch { return true; } });
  eq('shipped: every town has a zone the browser knows', [bad.length, bad.slice(0, 2)], [0, []]);
  ok('shipped: zones are many, not one', Zs.length > 300, Zs.length);
  eq('shipped: the clock at real quake spots', [
    [36.607, -121.208],  // 10 km NW of Pinnacles, CA, M5.0 2026-11-20
    [35.69, 139.69],     // Tokyo
    [27.7, 85.3],        // Kathmandu
    [32.5, -117.05],     // Tijuana, over the border from San Diego
    [-17.9, -179.95],    // Fiji, across the antimeridian
    [0, -20],            // the mid-Atlantic ridge: no town within 300 km
  ].map(([a, b]) => L.zoneAt(P, Zs, a, b)), ['America/Los_Angeles', 'Asia/Tokyo', 'Asia/Kathmandu', 'America/Tijuana', 'Pacific/Fiji', null]);
  eq('shipped: P.TZ names the zone column', Zs[pa[L.P.TZ]], 'America/Los_Angeles');
} else ok('shipped: data/places.json exists (run build.py)', false);

// --- since 1900 -------------------------------------------------------------------------
const Y = 365.25 * D;
eq('ago in months and years', [59 * D, 61 * D, 400 * D, 23 * 30.44 * D, 25 * 30.44 * D, 120.4 * Y].map((t) => L.ago(now - t, now)),
  ['59 days ago', '2 months ago', '13 months ago', '23 months ago', '2 years ago', '120 years ago']);
eq('a 1906 quake is 120 years ago', L.ago(Date.UTC(1906, 3, 18, 13, 12), now), '120 years ago');
eq('p=ever decodes', L.decodeState('?p=ever&near=Lagos').period, 'ever');
eq('p=ever round trips', L.decodeState(L.encodeState({ period: 'ever', near: null, at: { lat: 37.44, lon: -122.14 }, r: 100, sort: 'big' })),
  { period: 'ever', near: null, at: { lat: 37.44, lon: -122.14 }, r: 100, sort: 'big', q: null, hideAft: false });
const qs = (u) => Object.fromEntries(new URL(u).searchParams);
const hn = L.historyURLs({ at: { lat: 37.4419, lon: -122.143 }, r: 250, sort: 'big' });
ok('near: a query, not a count', new URL(hn.list).pathname === '/fdsnws/event/1/query' && hn.list.startsWith(L.FDSN), hn.list);
eq('near: list params', qs(hn.list), { format: 'geojson', eventtype: 'earthquake', starttime: '1900-01-01',
  latitude: '37.44', longitude: '-122.14', maxradiuskm: '250', minmagnitude: '2.5', orderby: 'magnitude', limit: '200' });
eq('near: counts at 2.5, 5, 6', hn.counts.map((c) => [c.min, new URL(c.url).pathname, qs(c.url).minmagnitude, qs(c.url).maxradiuskm, qs(c.url).orderby]),
  [[2.5, '/fdsnws/event/1/count', '2.5', '250', undefined], [5, '/fdsnws/event/1/count', '5', '250', undefined], [6, '/fdsnws/event/1/count', '6', '250', undefined]]);
eq('latest first asks by time', qs(L.historyURLs({ at: { lat: 1, lon: 2 }, r: 100, sort: 'new' }).list).orderby, 'time');
const hw = L.historyURLs({ at: null, r: 500, sort: 'big' });
eq('world: no point, starts at M7', [qs(hw.list).latitude, qs(hw.list).maxradiuskm, qs(hw.list).minmagnitude, qs(hw.list).starttime], [undefined, undefined, '7', '1900-01-01']);
eq('world: counts at 6, 7, 8', hw.counts.map((c) => qs(c.url).minmagnitude), ['6', '7', '8']);
// The fast list: a count that names a floor holding 200 to 1,500 quakes swaps the slow
// orderby=magnitude list for every quake from that floor up, by time.
eq('near: M4 counted for the plan only', hn.plan.map((c) => [new URL(c.url).pathname, qs(c.url).minmagnitude, qs(c.url).maxradiuskm]), [['/fdsnws/event/1/count', '4', '250']]);
eq('world: no plan counts', hw.plan, []);
{
  const F = (counts, list = hn.list) => { const f = L.fastListURL(list, counts); return f && qs(f); };
  const pa = F({ 2.5: 67416, 4: 3336, 5: 503, 6: 82 });
  eq('fast: Palo Alto 500 km asks M5+ by time, no limit, same place', pa && [pa.minmagnitude, pa.orderby, pa.limit, pa.latitude, pa.longitude, pa.maxradiuskm, pa.starttime, pa.eventtype, pa.format],
    ['5', 'time', undefined, '37.44', '-122.14', '250', '1900-01-01', 'earthquake', 'geojson']);
  eq('fast: the smallest floor that holds 200 wins', F({ 4: 1400, 5: 900, 6: 250 }).minmagnitude, '6');
  eq('fast: exactly 200 is enough', F({ 5: 200 }).minmagnitude, '5');
  eq('fast: 199 above M5 is not', F({ 5: 199 }), null);
  eq('fast: exactly FAST_MAX is fetched whole', F({ 4: L.FAST_MAX }).minmagnitude, '4');
  eq('fast: one past FAST_MAX is not', F({ 4: L.FAST_MAX + 1 }), null);
  // Those two are pinned to L.FAST_MAX itself, so their expectation moves with it and they
  // cannot see the constant change: 1500 -> 1501 survived both (mutwatch 2026-12-04). 1500 is
  // ~1.2 MB of quakes at ~800 bytes each, which is the reason it is 1500 and not larger.
  eq('fast: FAST_MAX is 1500 written out, not read back from itself', L.FAST_MAX, 1500);
  eq('fast: 1501 above M4 is one too many to fetch whole', F({ 4: 1501 }), null);
  // Two floors with the SAME count: the first wins, because `n < best.n` keeps the one already
  // held. Every case above has distinct counts, so `<` could become `<=` -- which keeps the
  // LAST of a tie -- unnoticed. Object.entries puts the array-index key '4' before the
  // fractional '2.5' whatever the insertion order, so a tie of those two is swept both ways;
  // a tie of '4.5' and '2.5' keeps the order they were written in.
  eq('fast: a tie keeps the first floor, and \'4\' is entered before \'2.5\' either way',
    [F({ 4: 300, 2.5: 300 }).minmagnitude, F({ 2.5: 300, 4: 300 }).minmagnitude], ['4', '4']);
  eq('fast: a tie with no index key keeps the one entered first',
    [F({ 4.5: 300, 2.5: 300 }).minmagnitude, F({ 2.5: 300, 4.5: 300 }).minmagnitude], ['4.5', '2.5']);
  eq('fast: few in all at the list floor: fetch them all', F({ 2.5: 18, 4: 1, 5: 0 }).minmagnitude, '2.5');
  eq('fast: Palo Alto 100 km needs the M4 count', [F({ 2.5: 6078, 5: 40, 6: 9 }), F({ 2.5: 6078, 4: 272, 5: 40, 6: 9 }).minmagnitude], [null, '4']);
  eq('fast: nothing known yet', F({}), null);
  eq('fast: latest first is already fast', F({ 5: 503 }, L.historyURLs({ at: { lat: 1, lon: 2 }, r: 100, sort: 'new' }).list), null);
  eq('fast: world, floor M7, ignores the M6 count below it', F({ 6: 300, 7: 1621, 8: 95 }, hw.list), null);
  eq('fast: world with few M7s fetches them all', F({ 7: 150 }, hw.list).minmagnitude, '7');
  // Exact against the catalogue's own answer: the 200 biggest from the M5+-by-time list
  // (test/hist-fast-5.json, fetched 2026-12-02) are the slow list's 200 (hist-fixture.json,
  // 2026-10-27) above their last magnitude; only ties at 5.5 may be chosen differently.
  const slow = L.parseFeed(JSON.parse(readFileSync(fixture('hist-fixture.json'), 'utf8'))).events;
  const fast = L.biggest(L.parseFeed(JSON.parse(readFileSync(fixture('hist-fast-5.json'), 'utf8'))).events);
  const cut = Math.min(...slow.map((e) => e.mag)), above = (l) => l.filter((e) => e.mag > cut).map((e) => e.id).sort();
  eq('fast fixture: 200 kept, cut at M5.5', [fast.length, fast[199].mag, cut], [200, 5.5, 5.5]);
  ok('fast fixture: same 181 quakes above M5.5 as the catalogue\'s own biggest-first', above(slow).length === 181 && above(fast).join() === above(slow).join(), [above(slow).length, above(fast).length]);
  eq('fast fixture: biggest first, the 1906 M7.9 at the top', [fast[0].mag, new Date(fast[0].time).getUTCFullYear()], [7.9, 1906]);
  ok('biggest: size, then newest among equals', fast.every((e, i) => !i || fast[i - 1].mag > e.mag || (fast[i - 1].mag === e.mag && fast[i - 1].time >= e.time)));
  eq('biggest: takes n', L.biggest([{ mag: 3, time: 1 }, { mag: 5, time: 1 }, { mag: 5, time: 2 }, { mag: 4, time: 9 }], 3).map((e) => [e.mag, e.time]), [[5, 2], [5, 1], [4, 9]]);
}
// The catalogue's query answer is the feed's own GeoJSON: parseFeed reads it unchanged.
const fdsnFix = fixture('hist-fixture.json');
// fixture() exits if the file is in neither dir, so there is no absent branch to guard.
const h = L.parseFeed(JSON.parse(readFileSync(fdsnFix, 'utf8')));
const big = L.sortEvents(h.events, 'big')[0];
eq('catalogue fixture: 200 parsed', h.events.length, 200);
ok('catalogue fixture: biggest near Palo Alto since 1900 is the 1906 M7.9', big.mag === 7.9 && new Date(big.time).getUTCFullYear() === 1906, JSON.stringify(big));

// --- a row's clock names its zone ----------------------------------------------------------
// The reader's clock, said so: a Tokyo quake read from California is a California time.
{
  const t = Date.UTC(2026, 10, 21, 9, 42), summer = Date.UTC(2026, 6, 4, 19, 5);
  eq('row time in Los Angeles says PST', L.whenLabel(t, 'America/Los_Angeles', 'en-US'), 'Sat, Nov 21, 01:42 AM PST');
  eq('row time in Tokyo is Tokyo\'s clock, zone named', L.whenLabel(t, 'Asia/Tokyo', 'en-US'), 'Sat, Nov 21, 06:42 PM GMT+9');
  eq('row time in July says PDT', L.whenLabel(summer, 'America/Los_Angeles', 'en-US'), 'Sat, Jul 4, 12:05 PM PDT');
  eq('a second locale in the same zone is not served the first one\'s format', L.whenLabel(t, 'America/Los_Angeles', 'en-GB'), 'Sat 21 Nov, 01:42 GMT-8');
  eq('back in the first zone after another', L.whenLabel(t, 'UTC', 'en-US'), 'Sat, Nov 21, 09:42 AM UTC');
  // The clock at the quake, beside the reader's: said only when it reads differently.
  const LA = 'America/Los_Angeles';
  eq('there: Tokyo read from California', L.thereLabel(t, 'Asia/Tokyo', LA, 'en-US'), 'Sat 06:42 PM there');
  eq('there: a half-and-quarter-hour zone', L.thereLabel(t, 'Asia/Kathmandu', LA, 'en-US'), 'Sat 03:27 PM there');
  eq('there: the day can differ', L.thereLabel(Date.UTC(2026, 10, 21, 5, 0), 'Asia/Tokyo', LA, 'en-US'), 'Sat 02:00 PM there');
  eq('there: nothing when the clock there is the reader\'s', L.thereLabel(t, LA, LA, 'en-US'), null);
  eq('there: nothing when another zone name keeps the same clock', L.thereLabel(t, 'America/Tijuana', LA, 'en-US'), null);
  eq('there: nothing when the quake has no town near it', L.thereLabel(t, null, LA, 'en-US'), null);
  eq('there: a second locale is not served the first one\'s format', L.thereLabel(t, 'Asia/Tokyo', LA, 'en-GB'), 'Sat 18:42 there');
  eq('there: back to the first reader after another', L.thereLabel(t, 'Asia/Tokyo', 'UTC', 'en-US'), 'Sat 06:42 PM there');
  const towns = [['A', '', 'X', 10, 10, 9, 0], ['B', '', 'Y', 10, 12.5, 5, 1], ['C', '', 'Z', 40, 10, 1, 2]];
  const Z = ['Zone/A', 'Zone/B', 'Zone/C'];
  eq('zoneAt: the nearest town, not the biggest', L.zoneAt(towns, Z, 10, 12), 'Zone/B');
  eq('zoneAt: nearest past a bigger town', L.zoneAt(towns, Z, 10, 10.5), 'Zone/A');
  eq('zoneAt: none within reach is null', L.zoneAt(towns, Z, 25, 10), null);
  eq('zoneAt: the reach is ZONE_KM, edge inclusive', [L.zoneAt(towns, Z, 10 + 299 / 111.195, 10), L.zoneAt(towns, Z, 10 + 301 / 111.195, 10)], ['Zone/A', null]);
}

// --- exact edges ---------------------------------------------------------------------------
const Q = (id, mag, time, extra = {}) => ({ id, mag, time, lat: 0, lon: 0, tsunami: false, ...extra });
// Three, in the wrong order: a smaller later quake must not take "biggest", nor an equal one at the same time.
eq('summary: biggest, then latest, over three', [L.summary([Q('a', 5, 1), Q('b', 6, 2), Q('c', 4, 3)]).max.id, L.summary([Q('a', 6, 5), Q('b', 6, 5), Q('c', 6, 4)]).max.id], ['b', 'a']);
eq('feed order: newest, then biggest among equal times', L.parseFeed({ features: [5, 7, 6].map((m, k) => ({ id: `q${k}`, properties: { type: 'earthquake', mag: m, time: 100 }, geometry: { coordinates: [0, 0, 1] } })) }).events.map((e) => e.mag), [7, 6, 5]);
eq('sort new: newest, then biggest among equal times', L.sortEvents([Q('a', 5, 100), Q('b', 7, 100), Q('c', 6, 200)], 'new').map((e) => e.id), ['c', 'b', 'a']);
// Closest first: four, misordered, with a tie on distance (bigger wins) and a tie on distance and size (later wins).
eq('sort near: closest, then biggest, then latest', L.sortEvents([Q('a', 4, 1, { d: 300 }), Q('b', 5, 1, { d: 20 }), Q('c', 6, 1, { d: 20 }), Q('d', 6, 9, { d: 20 }), Q('e', 7, 1, { d: 150.5 })], 'near').map((e) => e.id), ['d', 'c', 'b', 'e', 'a']);
eq('sort near without distances (the world list) is biggest first', L.sortEvents([Q('a', 5, 1), Q('b', 7, 1), Q('c', 6, 1)], 'near').map((e) => e.id), ['b', 'c', 'a']);
{
  const pa = { lat: 37.44, lon: -122.14 }, w = L.sortEvents(L.nearEvents(real.events, pa, 500), 'near');
  ok('sort near on the real feed: distances never go down', w.length > 2 && w.every((e, k) => !k || w[k - 1].d <= e.d), w.length);
  eq('sort near on the real feed: first is the nearest of all', w[0].id, L.nearest(real.events, pa).id);
}
eq('closest first rides in the URL with a place', L.decodeState(L.encodeState({ period: 'week', near: 'Lagos, Lagos, Nigeria', r: 500, sort: 'near' })).sort, 'near');
eq('closest first without a place stays out of the URL', L.encodeState({ period: 'week', r: 500, sort: 'near' }), '');
eq('closest first by point', L.encodeState({ period: 'week', at: { lat: 1, lon: 2 }, r: 500, sort: 'near' }), '?at=1.00%2C2.00&sort=near');
const feature = (props, coords) => ({ id: 'x', properties: { type: 'earthquake', mag: 5, time: 1, ...props }, geometry: { coordinates: coords } });
eq('parseFeed drops a quake missing any one of lat, lon or time', [[{}, [NaN, 1, 1]], [{}, [1, NaN, 1]], [{ time: NaN }, [1, 1, 1]]].map(([p, c]) => L.parseFeed({ features: [feature(p, c)] }).events.length), [0, 0, 0]);
eq('parseFeed keeps the alert and defaults a missing url to ""', (({ url, alert }) => [url, alert])(L.parseFeed({ features: [feature({ alert: 'green' }, [1, 1, 1])] }).events[0]), ['', 'green']);
eq('inPeriod: exactly now is in, a month is 30 days', [L.inPeriod([Q('a', 5, now)], now, 'week').length, L.inPeriod([Q('a', 5, now - 30.5 * D)], now, 'month').length], [1, 0]);
eq('nearEvents: exactly the radius is in', L.nearEvents([Q('a', 5, 1)], { lat: 0, lon: 0 }, 0).length, 1);
eq('nearest: a tie goes to the first', L.nearest([Q('a', 5, 1), Q('b', 6, 2)], { lat: 1, lon: 1 }).id, 'a');
eq('decodeState: the poles and the date line are in, past them is not', ['?at=90,180', '?at=-90,-180', '?at=90.5,0', '?at=0,180.5'].map((q) => L.decodeState(q).at),
  [{ lat: 90, lon: 180 }, { lat: -90, lon: -180 }, null, null]);
eq('decodeState: every radius on offer', L.RADII.map((r) => L.decodeState(`?r=${r}`).r), [100, 250, 500, 1000, 2500]);
eq('the radii, as offered', L.RADII, [100, 250, 500, 1000, 2500]);
eq('a long name is clipped to 120', L.decodeState(`?near=${'x'.repeat(300)}`).near.length, 120);
eq('ago at each boundary', [89.9e3, 90e3, 90.5e3, 59.4 * 60e3, 59.5 * 60e3, 60 * D, 59.4 * D, 731 * D, 700 * D].map((t) => L.ago(now - t, now)),
  ['just now', '2 min ago', '2 min ago', '59 min ago', '1 h ago', '2 months ago', '59 days ago', '2 years ago', '23 months ago']);
eq('km labels at 10', [L.kmLabel(9.96), L.kmLabel(10), L.kmLabel(10.5)], ['10.0 km', '10 km', '11 km']);
eq('dot radii', [2, 2.5, 3, 5].map(L.dotR), [0.6, 0.6, 0.875, 1.975]);
eq('magnitudes to one place', [L.fmtMag(6.04), L.fmtMag(7)], ['6.0', '7.0']);
eq('eight places by default', L.matchPlaces(Array.from({ length: 12 }, (_, i) => [`Town${i}`, '', 'X', 0, 0, 1]), 'town').length, 8);

// --- felt here? ---------------------------------------------------------------------------
// test/dyfi-fixture.json is USGS's own data, not this module's: the AWW2014 curves DYFI
// plotted for three events, and 1,777 observed 10 km cells from 90 events.
const DY = JSON.parse(readFileSync(fixture('dyfi-fixture.json'), 'utf8'));
for (const c of DY.curves) {
  const worst = Math.max(...c.pts.map(([d, y]) => Math.abs(L.intensity(L.IPE[c.model], c.mag, c.depth, d) - y)));
  ok(`${c.model} curve of M${c.mag} ${c.id} matches USGS`, worst <= (c.model === 'west' ? 0.1 : 0.6), `worst ${worst.toFixed(3)}`);
}
ok('curves cover both models', new Set(DY.curves.map((c) => c.model)).size === 2);
const lab = DY.cells.map(([mag, depth, d, cdi, n]) => ({ f: L.feltHere({ mag, depth }, d), cdi, n }));
const share = (xs, f) => xs.filter((x) => x.f === f).length / xs.length;
const felt2 = lab.filter((x) => x.cdi >= 2 && x.n >= 2), notFelt = lab.filter((x) => x.cdi < 2);
ok('fixture has felt and not-felt cells', felt2.length > 700 && notFelt.length > 100, `${felt2.length} ${notFelt.length}`);
ok('"too far" is almost never said where 2+ people felt it', share(felt2, 'no') <= 0.01, share(felt2, 'no'));
ok('"likely" is almost never said where people did not feel it', share(notFelt, 'likely') <= 0.02, share(notFelt, 'likely'));
// The same bounds would pass a function that always says 'maybe', so the labels must also be used.
ok('"likely" is said of a real share of felt cells', share(felt2, 'likely') >= 0.2, share(felt2, 'likely'));
ok('"too far" is said of some not-felt cells', share(notFelt, 'no') >= 0.05, share(notFelt, 'no'));
// Fixed points, so a sign or unit slip shows up as a named case and not only as a share.
eq('M2.6 at 400 km is too far', L.feltHere({ mag: 2.6, depth: 10 }, 400), 'no');
eq('M5.5 at 80 km is likely felt', L.feltHere({ mag: 5.5, depth: 41 }, 80), 'likely');
eq('M3.5 at 60 km is a maybe', L.feltHere({ mag: 3.5, depth: 8 }, 60), 'maybe');
eq('deeper is weaker at the epicentre', L.intensity(L.IPE.west, 5, 300, 0) < L.intensity(L.IPE.west, 5, 10, 0), true);
// The formula pinned to values computed in Python from the published coefficients with
// R = sqrt(d^2 + h^2 + 14^2): the curve tolerances above are too loose to see a 14^2 -> 197.
near('West M7 at the epicentre, surface focus', L.intensity(L.IPE.west, 7, 0, 0), 8.37922188490833, 1e-9);
near('West M4 at 100 km, surface focus', L.intensity(L.IPE.west, 4, 0, 100), 1.756645585538256, 1e-9);
eq('negative depth reads as the surface', L.intensity(L.IPE.east, 4, -1, 20), L.intensity(L.IPE.east, 4, 0, 20));
eq('missing depth reads as the surface', L.feltHere({ mag: 4, depth: null }, 150), L.feltHere({ mag: 4, depth: 0 }, 150));
let conflicts = 0;
for (let m = 2.5; m <= 9.5; m += 0.1) for (const h of [0, 10, 35, 100, 300, 600]) for (let d = 0; d <= 2500; d += 5)
  if (L.intensity(L.IPE.west, m, h, d) >= L.FELT_LIKELY && L.intensity(L.IPE.east, m, h, d) < L.FELT_NONE) conflicts++;
eq('the two models never contradict each other in range', conflicts, 0);
eq('every label has words', Object.keys(L.FELT_WORDS).sort(), ['likely', 'maybe', 'no']);

// --- aftershock forecast (test/oaf-*.json: USGS's real product for the Panama M7.7, issued
// 2026-10-26; the numbers below were read off that file in Python, not by this module) ---
const FC = JSON.parse(readFileSync(fixture('oaf-forecast.json'), 'utf8'));
const DET = JSON.parse(readFileSync(fixture('oaf-detail.json'), 'utf8'));
eq('forecast URL from the detail', L.forecastURL(DET), 'https://earthquake.usgs.gov/product/oaf/us6000u18k/us/1793030666272/forecast.json');
eq('no oaf product, no URL', L.forecastURL({ properties: { products: { shakemap: [{}] } } }), null);
eq('no detail, no URL', L.forecastURL(null), null);
eq('detail URL', L.DETAIL('us6000u18k'), 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail/us6000u18k.geojson');
const at = (y, mo, d, h = 0) => L.aftershockOutlook(FC, Date.UTC(y, mo - 1, d, h));
const w1 = at(2026, 10, 30, 12);
eq('mid-week picks the 1-week window', w1 && w1.label, '1 week');
eq('1-week odds of M5+, M6+, M7+', w1.rows, [{ mag: 5, p: 0.3919 }, { mag: 6, p: 0.0479 }, { mag: 7, p: 0.0039 }]);
eq('1-week M3+ count', w1.count, { median: 53, lo: 23, hi: 125 });
eq('bigger than the M7.7', [w1.main, w1.bigger], [7.7, 0.001]);
eq('window bounds', [w1.from, w1.to], [1793030428116, 1793635228116]);
eq('within the first day, the 1-day window', at(2026, 10, 26, 12).label, '1 day');
eq('1-day M5+', at(2026, 10, 26, 12).rows[0], { mag: 5, p: 0.0801 });
eq('just after the week ends, the month', at(2026, 11, 2, 17).label, '1 month');
eq('just before the week ends, still the week', L.aftershockOutlook(FC, 1793635228116 - 1).label, '1 week');
eq('at the week\'s end exactly, the month', L.aftershockOutlook(FC, 1793635228116).label, '1 month');
eq('next June, the year', at(2027, 6, 1).label, '1 year');
eq('after the year, nothing', at(2027, 12, 1), null);
eq('expired, nothing', L.aftershockOutlook({ ...FC, expireTime: Date.UTC(2026, 9, 29) }, Date.UTC(2026, 9, 30)), null);
eq('windows out of order still pick the shortest live one', L.aftershockOutlook({ ...FC, forecast: [...FC.forecast].reverse() }, Date.UTC(2026, 9, 30)).label, '1 week');
// A small mainshock: odds at or above its own magnitude belong to 'bigger', not to the rows.
const small = { ...FC, model: { parameters: { magMain: 5.6 } } };
eq('M5.6 mainshock keeps M5+, drops M6+ and M7+', L.aftershockOutlook(small, Date.UTC(2026, 9, 30)).rows.map((r) => r.mag), [5]);
eq('M5.0 mainshock drops M5 too', L.aftershockOutlook({ ...FC, model: { parameters: { magMain: 5 } } }, Date.UTC(2026, 9, 30)).rows, []);
eq('no forecast, nothing', L.aftershockOutlook(null, 0), null);
// Boundaries mutwatch found unpinned (2026-11-03).
eq('expiring this very instant is expired', L.aftershockOutlook({ ...FC, expireTime: Date.UTC(2026, 9, 30) }, Date.UTC(2026, 9, 30)), null);
eq('issued is the forecast\'s creation time', w1.issued, 1793030079480);
eq('no creation time, issued is the window start', L.aftershockOutlook({ ...FC, creationTime: undefined }, Date.UTC(2026, 9, 30, 12)).issued, 1793030428116);
const noBig = { ...FC, forecast: FC.forecast.map(({ aboveMainshockMag, ...w }) => w) };
eq('a window with no above-mainshock line has no bigger', L.aftershockOutlook(noBig, Date.UTC(2026, 9, 30, 12)).bigger, null);
eq('pct at its edges', [0.01, 0.99].map(L.pct), ['1%', '99%']);
eq('pct', ['0', '0.0004', '0.0099', '0.0479', '0.3919', '0.995', '1'].map((p) => L.pct(Number(p))), ['0%', '<1%', '<1%', '5%', '39%', '>99%', '>99%']);
const oafIds = L.parseFeed(JSON.parse(readFileSync(fixture('fixture.json'), 'utf8'))).events.filter((e) => e.oaf).map((e) => e.id).sort();
eq('the fixture flags the 12 quakes USGS forecast for', oafIds.length, 12);
ok('the Panama M7.7 is one of them', oafIds.includes('us6000u18k'));
eq('a feed without types flags none', L.parseFeed(fake).events.filter((e) => e.oaf).length, 0);
eq('types without oaf is not oaf', L.parseFeed({ features: [F('z', 5, 1, 0, 0, { types: ',origin,oafx,' })] }).events[0].oaf, false);

// --- the map's view ----------------------------------------------------------------------
// Each view is checked against the ring's own points, which are checked against km(): the
// view's box is not trusted to the geometry that built it.
const inBox = (v, [x, y]) => x >= v[0] && x <= v[0] + v[2] && y >= v[1] && y <= v[1] + v[3];
eq('no point, the world', L.mapView(null, 500), [-180, -85, 360, 160]);
for (const [name, lat, lon, r] of [['Palo Alto', 37.44, -122.14, 500], ['Reykjavik', 64.15, -21.94, 2500], ['Suva', -18.14, 178.44, 1000], ['Quito', -0.23, -78.52, 100], ['Ushuaia', -54.8, -68.3, 1000]]) {
  const ring = L.ringPoints(lat, lon, r);
  ok(`${name}: the ring is ${r} km out`, ring.every(([x, y]) => Math.abs(L.km(lat, lon, -y, x) - r) < 0.5));
  const v = L.mapView({ lat, lon }, r);
  // The map itself stops at 85°N: a ring that runs above it is held only as far as the map goes.
  ok(`${name}: the view holds the whole ring`, ring.every(([x, y]) => inBox(v, [x, Math.min(Math.max(y, -85), 75)])), JSON.stringify(v));
  near(`${name}: the view keeps the 9:4 shape`, v[2] / v[3], 2.25, 1e-9);
  ok(`${name}: the view is zoomed in`, v[2] < 360, JSON.stringify(v));
  ok(`${name}: the circle is not lost in it`, v[2] <= Math.max(14, 1.31 * (Math.max(...ring.map((p) => p[0])) - Math.min(...ring.map((p) => p[0]))), 1.31 * 2.25 * (Math.max(...ring.map((p) => p[1])) - Math.min(...ring.map((p) => p[1])))) + 1e-9, JSON.stringify(v));
  ok(`${name}: within 85°N–75°S`, v[1] >= -85 && v[1] + v[3] <= 75 + 1e-9, JSON.stringify(v));
}
const suva = L.mapView({ lat: -18.14, lon: 178.44 }, 1000);
ok('Suva: the view runs past 180°, not cut at it', suva[0] + suva[2] > 181 && suva[0] < 178, JSON.stringify(suva));
near('Palo Alto: centred on it', L.mapView({ lat: 37.44, lon: -122.14 }, 500)[0] + L.mapView({ lat: 37.44, lon: -122.14 }, 500)[2] / 2, -122.14, 0.05);
near('Palo Alto 500: 1.3x the ring\'s height, in 9:4', L.mapView({ lat: 37.44, lon: -122.14 }, 500)[2], ((2 * 500) / 111.195) * 1.3 * 2.25, 0.02);
eq('100 km: never narrower than 14°', L.mapView({ lat: -0.23, lon: -78.52 }, 100)[2], 14);
eq('a circle over the North Pole, the world', L.mapView({ lat: 78.2, lon: 15.6 }, 1500), [-180, -85, 360, 160]);
const ush = L.mapView({ lat: -54.8, lon: -68.3 }, 1000);
ok('Ushuaia: clamped so the view does not run off the bottom', ush[1] + ush[3] <= 75 + 1e-9);
// Nothing within 500 km of London: the view widens to take in the nearest, in Poland.
const lon5 = L.mapView({ lat: 51.51, lon: -0.13 }, 500), lonP = L.mapView({ lat: 51.51, lon: -0.13 }, 500, { lat: 50.9, lon: 16.4 });
ok('London: Poland is outside the plain view', !inBox(lon5, [16.4, -50.9]));
ok('London: and inside the view that includes it', inBox(lonP, [16.4, -50.9]) && L.ringPoints(51.51, -0.13, 500).every((p) => inBox(lonP, p)), JSON.stringify(lonP));
const tonga = L.mapView({ lat: -18.14, lon: 178.44 }, 250, { lat: -15.0, lon: -173.8 });
ok('across the antimeridian, the nearest is taken the short way', inBox(tonga, [-173.8 + 360, 15.0]) && tonga[2] < 40, JSON.stringify(tonga));
ok('from the far west, the nearest in the far east is taken the short way', inBox(L.mapView({ lat: -16, lon: -179 }, 250, { lat: -17, lon: 175 }), [175 - 360, 17]));
// Around a pole, atan2 wraps: the drawn ring must still be one unbroken line.
for (const [lat, lon] of [[78.2, 15.6], [-80, -120], [85, 170]]) {
  const ring = L.ringPoints(lat, lon, 1500);
  ok(`ring around the pole from ${lat},${lon} never jumps across the map`, ring.every((p, i) => !i || Math.abs(p[0] - ring[i - 1][0]) < 40));
}
eq('dots at world scale', L.dotScale([-180, -85, 360, 160]), 1);
near('dots in a 36° view are a third the size', L.dotScale([0, 0, 36, 16]), Math.sqrt(0.1), 1e-12);
near('a few dots in a 36° view keep the square root', L.dotScale([0, 0, 36, 16], [1, 1, 2]), Math.sqrt(0.1), 1e-12);
const crowd = Array(200).fill(L.dotR(6.5)), cs = L.dotScale([0, 0, 26, 26 / 2.25], crowd);
near('200 big dots in a 26° view cover 12% of it, no more', crowd.reduce((a, r) => a + Math.PI * (r * cs) ** 2, 0) / (26 * 26 / 2.25), 0.12, 1e-9);
ok('and are drawn smaller than the square root would', cs < Math.sqrt(26 / 360));
eq('a crowd never shrinks dots below their world size', L.dotScale([0, 0, 36, 16], Array(5000).fill(3)), 0.1);
eq('dots at world scale, crowded or not', L.dotScale([-180, -85, 360, 160], Array(5000).fill(3)), 1);

// Staying live: refetch every 5 min in view, never while hidden, at once if never fetched.
{ const t = 1.79e12, M = 60e3;
  eq('refresh: never fetched is due', L.refreshDue(null, t, false), true);
  eq('refresh: 4 min 59 s on is not due', L.refreshDue(t, t + 5 * M - 1000, false), false);
  eq('refresh: 5 min on is due', L.refreshDue(t, t + 5 * M, false), true);
  eq('refresh: a day on is due', L.refreshDue(t, t + 1440 * M, false), true);
  eq('refresh: a hidden tab waits however stale', L.refreshDue(t, t + 1440 * M, true), false);
  eq('refresh: a clock that went back is due', L.refreshDue(t, t - M, false), true);
  eq('refresh: every 5 minutes', L.REFRESH_MS, 5 * M); }

// ---- show on map: the marker sits on the copy of the quake inside the view ----------------
{ const W = L.WORLD_VIEW, fiji = { lat: -17.8, lon: -178.1 };
  eq('pin: world view, at the quake', [L.pinAt(fiji, W).cx, L.pinAt(fiji, W).cy], [-178.1, 17.8]);
  near('pin: world view ring is 1/36 of the width', L.pinAt(fiji, W).r, 10, 1e-9);
  const east = [160, 10, 40, 160 / 9];       // 160..200 E: Fiji drawn again at x 181.9
  near('pin: across the antimeridian, the copy at +360', L.pinAt(fiji, east).cx, 181.9, 1e-9);
  const west = [-200, 10, 40, 160 / 9];      // -200..-160: a quake at 179 E drawn at -181
  near('pin: across the antimeridian, the copy at -360', L.pinAt({ lat: -16, lon: 179 }, west).cx, -181, 1e-9);
  eq('pin: outside the view sideways is none', L.pinAt({ lat: -16, lon: 100 }, east), null);
  eq('pin: outside the view north is none', L.pinAt({ lat: 40, lon: 179 }, east), null);
  eq('pin: outside the view south is none', L.pinAt({ lat: -40, lon: 179 }, east), null);
  near('pin: zoomed, the ring shrinks with the view', L.pinAt(fiji, east).r, 40 / 36, 1e-9);
  near('pin: never smaller than its dot', L.pinAt(fiji, east, 2).r, 3.2, 1e-9); }

// ---- a tap names the dot under it: phones show no <title> ----------------------------------
// World map 325 px wide: upp = 320/325 deg per px, so 12 px is ~11.8 deg of reach.
{ const upp = 320 / 325, at = (x, y) => ({ x, y });
  const a = { id: 'a', lat: 0, lon: 0, mag: 3 }, b = { id: 'b', lat: 0, lon: 20, mag: 6 };
  const fiji = { id: 'f', lat: -17.8, lon: -178.1, mag: 4 }, list = [a, b, fiji];
  const id = (e) => e && e.id;
  eq('tap: on a dot names it', id(L.dotAt(list, at(0, 0), 1, upp)), 'a');
  eq('tap: 11 px off still names it', id(L.dotAt([a], at(L.dotR(3) + 11 * upp, 0), 1, upp)), 'a');
  eq('tap: 13 px off names nothing', L.dotAt([a], at(L.dotR(3) + 13 * upp, 0), 1, upp), null);
  eq('tap: reach is in screen px, not degrees (zoomed 10x)', L.dotAt([a], at(L.dotR(3) + 2, 0), 1, upp / 10), null);
  eq('tap: the reach is measured from the edge of a big dot', id(L.dotAt([b], at(20 + L.dotR(6) * 3 + 10 * upp, 0), 3, upp)), 'b');
  eq('tap: the bigger quake in reach wins over a closer small one', id(L.dotAt(list, at(6, 0), 1, upp)), 'b');
  eq('tap: a bigger quake out of reach does not', id(L.dotAt(list, at(-6, 0), 1, upp)), 'a');
  eq('tap: up or down counts as much as sideways', L.dotAt([a], at(0, L.dotR(3) + 13 * upp), 1, upp), null);
  eq('tap: across the antimeridian, the copy at +360', id(L.dotAt(list, at(181.9, 17.8), 1, upp)), 'f');
  eq('tap: and the copy at -360', id(L.dotAt([{ id: 'w', lat: 10, lon: 179, mag: 3 }], at(-181, -10), 1, upp)), 'w');
  // The wrap is exactly 360. The two tests above hold with [0, -361, 360] and [0, -360, 361]
  // as well -- a degree of slop still leaves the copy well inside 12 px of reach -- so both
  // survived (mutwatch 2026-12-04). A tap 12.5 px PAST the reach is where the degree tells:
  // it must name nothing, and a wrap one degree out pulls the copy back inside.
  { const off = L.dotR(3) + 12.5 * upp;
    eq('tap: just out of reach past +180 names nothing', L.dotAt([{ id: 'p', lat: 0, lon: -179, mag: 3 }], at(181 + off, 0), 1, upp), null);
    eq('tap: just out of reach past -180 names nothing', L.dotAt([{ id: 'm', lat: 0, lon: 179, mag: 3 }], at(-181 - off, 0), 1, upp), null); }
  const near1 = { id: 'n', lat: 0, lon: 1, mag: 4 }, far1 = { id: 'f', lat: 0, lon: 5, mag: 4 }; // same size
  eq('tap: equal sizes, the closer edge wins, listed second', id(L.dotAt([far1, near1], at(0, 0), 1, upp)), 'n');
  eq('tap: equal sizes, the closer edge wins, listed first', id(L.dotAt([near1, far1], at(0, 0), 1, upp)), 'n');
  eq('tap: an empty map names nothing', L.dotAt([], at(0, 0), 1, upp), null);
  eq('tap: the reach is 12 px', L.TAP_PX, 12); }

// Where the circle goes: the finger, unless the tapped quake would fall outside it.
{ const q = { lat: 8, lon: -82 }, r = 500;
  eq('tap point: no dot, where the finger went', L.tapPoint({ x: -76, y: -8 }, null, r), { lat: 8, lon: -76 });
  eq('tap point: a dot 660 km off, onto the quake', L.tapPoint({ x: -76, y: -8 }, q, r), { lat: 8, lon: -82 });
  eq('tap point: a dot 440 km off stays at the finger', L.tapPoint({ x: -78, y: -8 }, q, r), { lat: 8, lon: -78 });
  eq('tap point: a wider circle keeps the finger', L.tapPoint({ x: -76, y: -8 }, q, 1000), { lat: 8, lon: -76 });
  eq('tap point: a copy east of 180 wraps', L.tapPoint({ x: 181.5, y: 17 }, null, r), { lat: -17, lon: -178.5 });
  eq('tap point: a copy west of -180 wraps', L.tapPoint({ x: -181, y: -10 }, null, r), { lat: 10, lon: 179 });
  eq('tap point: past the pole is held at 89.9', L.tapPoint({ x: 0, y: -95 }, null, r).lat, 89.9);
  eq('tap point: past the south pole too', L.tapPoint({ x: 0, y: 95 }, null, r).lat, -89.9); }

// --- the ring, the viewBox, the pin's edges, the refresh clock, the nearest town --------
// Added 2026-11-19. mutwatch had 25 survivors here, 18 of them inside functions its
// equivalence sweep never reaches: DOT_COVER, MIN_VIEW_W, NEAR_TOWN_KM, PIN_SHARE,
// REFRESH_MS, coarse, dotScale, mapView, nearestPlace, pinAt, refreshDue, ringPoints.
// Each case below names the mutation it kills.
{
  // kills L171 `steps = 96` -> `97`, L175 `i <= steps` -> `<`, and L175 `i = 0` -> `1`:
  // the ring is closed, so it has steps + 1 points and the last repeats the first.
  eq('ringPoints draws 96 steps by default, closed', L.ringPoints(0, 0, 100).length, 97);
  eq('ringPoints honours an explicit step count, closed', L.ringPoints(0, 0, 100, 4).length, 5);
  const r1 = L.ringPoints(0, 0, 111.19492664455873, 4);
  // kills L177 `sin(p1) * cos(d) + cos(p1) * ...` -> `-`: at the equator that flips the
  // sign of every latitude, so bearing 0 would point south instead of north.
  near('ringPoints starts due NORTH of the point (y is -lat)', r1[0][1], -1, 1e-5);
  near('ringPoints quarter-turn is due east, on the equator', r1[1][0], 1, 1e-5);
  near('ringPoints closes exactly where it opened', r1[4][1], r1[0][1], 1e-9);
  // kills L180 `x += 360` -> `361`: round a pole the bearing sweeps the whole meridian
  // range, and the unwrap must put it back on exactly [-180, 180], not [-180, 181].
  {
    const xs = L.ringPoints(89, 0, 500, 48).map((p) => p[0]);
    near('ringPoints round a pole unwraps onto exactly +/-180', Math.max(...xs), 180, 1e-6);
    near('ringPoints round a pole starts at exactly -180', Math.min(...xs), -180, 1e-6);
  }

  // kills L206 `WORLD_VIEW[1] + WORLD_VIEW[3] - h` -> `+ h` AND its `WORLD_VIEW[1]` ->
  // `[2]`: far south the lower clamp binds, so the box must sit flush against the bottom
  // of the world (top + h === -85 + 160) and no lower.
  {
    const v = L.mapView({ lat: -70, lon: 0 }, 1000);
    near('mapView clamps a far-south box flush to the bottom of the world', v[1] + v[3], 75, 1e-9);
    ok('mapView does not fall back to the world for a 1000 km circle', v[2] < 360, JSON.stringify(v));
    const n = L.mapView({ lat: 70, lon: 0 }, 1000);
    near('mapView clamps a far-north box flush to the top of the world', n[1], -85, 1e-9);
    const m = L.mapView({ lat: 0, lon: 0 }, 1000);
    near('mapView centres a mid-latitude box on the circle', m[1] + m[3] / 2, 0, 1e-9);
  }
  // kills L203 `w >= WORLD_VIEW[2]` -> `WORLD_VIEW[3]`: 263 degrees wide is wider than the
  // world is TALL but still narrower than the world, so it must not fall back to the world.
  {
    const v = L.mapView({ lat: 0, lon: 0 }, 5000);
    ok('mapView keeps a box wider than the world is tall', v[2] > 160 && v[2] < 360, JSON.stringify(v));
    eq('mapView falls back to the world once the circle is wider than it', L.mapView({ lat: 0, lon: 0 }, 9000), L.WORLD_VIEW);
    eq('mapView with no point is the world', L.mapView(null, 100), L.WORLD_VIEW);
  }

  // kills all four of pinAt's edge comparisons: a quake exactly ON an edge of the viewBox
  // is INSIDE it. L229 `y < y0` -> `<=`, `y > y0 + h` -> `>=`, L230 `v >= x0` -> `>`,
  // `v <= x0 + w` -> `<`.
  {
    const view = [-10, -10, 20, 20];
    ok('pinAt keeps a quake on the top edge', L.pinAt({ lat: 10, lon: 0 }, view) !== null);
    ok('pinAt keeps a quake on the bottom edge', L.pinAt({ lat: -10, lon: 0 }, view) !== null);
    ok('pinAt keeps a quake on the left edge', L.pinAt({ lat: 0, lon: -10 }, view) !== null);
    ok('pinAt keeps a quake on the right edge', L.pinAt({ lat: 0, lon: 10 }, view) !== null);
    eq('pinAt drops a quake just above the box', L.pinAt({ lat: 10.001, lon: 0 }, view), null);
    eq('pinAt drops a quake just below the box', L.pinAt({ lat: -10.001, lon: 0 }, view), null);
    eq('pinAt drops a quake outside it in longitude', L.pinAt({ lat: 0, lon: 170 }, view), null);
    eq('pinAt finds a quake one world to the east', (L.pinAt({ lat: 0, lon: 355 }, view) || {}).cx, -5);
  }

  // kills L246 `now < fetchedAt` -> `<=`: the same instant is not a clock going backwards
  eq('refreshDue is false at the very instant of the fetch', L.refreshDue(1000, 1000, false), false);
  eq('refreshDue is true once REFRESH_MS has passed', L.refreshDue(1000, 1000 + L.REFRESH_MS, false), true);
  eq('refreshDue is false one tick before', L.refreshDue(1000, 1000 + L.REFRESH_MS - 1, false), false);
  eq('refreshDue is true when the clock went backwards', L.refreshDue(1000, 999, false), true);
  eq('refreshDue never fires for a hidden tab', L.refreshDue(null, 1e12, true), false);
  eq('refreshDue fires when nothing was ever fetched', L.refreshDue(null, 0, false), true);

  // [NAME, A1, CC, LAT, LON, POP]
  const pp = (name, lat, lon) => [name, 'A1', 'CC', lat, lon, 20000];
  // kills L325 `NEAR_TOWN_KM = 50` -> `51`: 0.4542 degrees of latitude is 50.505 km, which
  // is outside the radius, so the link must fall back to the rounded point.
  eq('nearestPlace refuses a town 50.5 km away', L.nearestPlace([pp('Far', 0.4542, 0)], 0, 0), null);
  eq('nearestPlace takes a town 48.9 km away', (L.nearestPlace([pp('Near', 0.44, 0)], 0, 0) || {}).place[0], 'Near');
  // kills L328 `if (d < bd)` -> `<=`: two towns at the same point tie, and the FIRST listed
  // must win; `<=` silently hands every tie to the last one.
  eq('nearestPlace keeps the first of two towns at the same point',
     L.nearestPlace([pp('Alpha', 0.1, 0), pp('Beta', 0.1, 0)], 0, 0).place[0], 'Alpha');
  eq('nearestPlace keeps the first whichever order they are listed in',
     L.nearestPlace([pp('Beta', 0.1, 0), pp('Alpha', 0.1, 0)], 0, 0).place[0], 'Beta');
  eq('nearestPlace of nowhere is nothing', L.nearestPlace([], 0, 0), null);

  // The ring's unwrap fires round the SOUTH pole but not the north, where atan2 happens to
  // come out monotone already and the `while` is dead code. A north-pole ring therefore
  // cannot test it -- this was measured, not assumed.
  // kills L180 `x += 360` -> `361`
  {
    const sx = L.ringPoints(-89, 0, 500, 48).map((p) => p[0]);
    near('ringPoints round the south pole unwraps by exactly 360', Math.max(...sx), 360, 1e-6);
    near('ringPoints round the south pole starts at 0', Math.min(...sx), 0, 1e-6);
  }

  // mapView's `also` (the nearest quake, when none is inside the circle) is pulled to
  // whichever copy of the world is nearest the circle. Both `while` loops below were
  // entirely untested, which is why all six of their mutants survived.
  {
    const mv = (atlon, alsolon) => L.mapView({ lat: 0, lon: atlon }, 100, { lat: 0, lon: alsolon });
    // kills L197 `at.lon - x > 180` -> `>= 180`, `-> 181`, and `x += 360` -> `361`
    near('mapView pulls a westward also across the antimeridian', mv(170, -170)[2], 27.1691, 1e-3);
    near('mapView leaves an also exactly 180 west where it is', mv(0, -180)[0], -207.1349, 1e-3);
    near('mapView pulls an also 180.5 west round the back', mv(0, -180.5)[0], -27.9592, 1e-3);
    // kills L196 `x - at.lon > 180` -> `>= 180`, `-> 181`, and `x -= 360` -> `361`
    near('mapView pulls an eastward also across the antimeridian', mv(-170, 170)[0], -193.1349, 1e-3);
    near('mapView leaves an also exactly 180 east where it is', mv(0, 180)[0], -28.0342, 1e-3);
    near('mapView pulls an also 180.5 east round the back', mv(0, 180.5)[0], -206.5599, 1e-3);
    ok('mapView with a nearby also stays a narrow box, not the world', mv(170, -170)[2] < 40, JSON.stringify(mv(170, -170)));
  }
}

// --- aftershock sequences (Gardner & Knopoff windows) ----------------------------------
{
  near('gkKm(7.4) is 79 km', L.gkKm(7.4), 79.27, 0.01);
  near('gkDays(7.4) is 946 days', L.gkDays(7.4), 945.58, 0.01);
  near('gkKm(5) is 40 km', L.gkKm(5), 39.99, 0.01);
  near('gkDays(5) is 144 days', L.gkDays(5), 143.7, 0.1);
  near('gkDays(6.5) takes the big-quake branch', L.gkDays(6.5), 885.0, 0.5);
  near('gkDays(6.49) takes the small-quake branch', L.gkDays(6.49), 919.1, 0.5);
  eq('MAIN_MIN is 5 written out', L.MAIN_MIN, 5);
  const E = (id, mag, days, lon, lat = 0) => ({ id, mag, time: Date.UTC(2026, 0, 1) + days * D, lat, lon });
  // 1 degree of longitude on the equator is 111.19 km; gkKm(7) is 70.7 km.
  const s = L.sequences([
    E('main', 7.0, 0, 0), E('big', 6.0, 1, 0.5), E('mid', 5.5, 2, 0.5),
    E('in', 4.0, 3, 0.6), E('out', 4.0, 3, -0.7), E('fore', 4.0, -1, 0.1), E('twin', 7.0, 4, 0.1),
    E('m48', 4.8, 0, 20), E('by48', 3.0, 1, 20.01),
    E('m5', 5.0, 0, 40), E('d143', 3.0, 143, 40.01), E('d144', 3.0, 144, 40.02),
  ]);
  const main = (id) => (s.get(id) && s.get(id).main ? s.get(id).main.id : null);
  eq('an M6 a day after an M7, 56 km off, is its aftershock', main('big'), 'main');
  eq('an M5.5 inside both an M7 and its M6 aftershock names the M7', main('mid'), 'main');
  eq('67 km from an M7 is inside its 70.7 km window', main('in'), 'main');
  eq('78 km from an M7 is outside its window', main('out'), null);
  eq('a quake before the M7 is not its aftershock', main('fore'), null);
  eq('an equal M7 after it is not its aftershock', main('twin'), null);
  eq('an M4.8 is too small to head a sequence', main('by48'), null);
  eq('an M5.0 is in no sequence itself', main('m5'), null);
  eq('143 days after an M5 is inside its 143.7-day window', main('d143'), 'm5');
  eq('144 days after an M5 is outside it', main('d144'), null);
  eq('the M7 counts its 3 aftershocks', s.get('main').n, 3);
  eq('the M6 counts none, its neighbours went to the M7', s.get('big').n, undefined);
  eq('the M5 counts its 1', s.get('m5').n, 1);
  eq('a quake in no sequence has no entry', s.has('out'), false);
  {
    // two equal M6s, the LATER one listed first: the aftershock goes to the earlier one
    const t = L.sequences([E('late6', 6.0, 1, 0.1), E('early6', 6.0, 0, 0), E('after', 4.0, 2, 0.05), E('same', 4.0, 0, 0.01)]);
    eq('between equal mainshocks the earlier heads the sequence', t.get('after').main.id, 'early6');
    eq('a quake at the very same instant is no aftershock', t.get('same'), undefined);
  }
  {
    // Both window guards are `>`, so the edge itself is INSIDE -- and on 2026-12-05 both
    // survived mutation to `>=`, because no case landed exactly on either edge. 143 vs
    // 144 days and 67 vs 78 km bracket the boundary; they do not sit on it. Hitting it
    // needs float equality, so both cases below are built to be exact rather than near,
    // and each states its own precondition as a check: if a platform's Math stops
    // reproducing the equality, that check reds and says so, instead of leaving the
    // boundary check quietly vacuous.
    //
    // Time: with the mainshock at t=0 the subtraction `e.time - m.time` IS the addend, so
    // `gkDays(5) * D` compares exactly against the module's own `gkDays(m.mag) * DAY`.
    const at = (id, mag, time, lon = 0) => ({ id, mag, time, lat: 0, lon });
    const edgeT = L.sequences([at('m5t', 5, 0), at('edgeT', 3, L.gkDays(5) * D)]);
    eq('precondition: the event sits exactly gkDays(5) days after the M5',
       L.gkDays(5) * D - 0, L.gkDays(5) * D);
    eq('a quake exactly at the end of the time window is still an aftershock',
       edgeT.get('edgeT') && edgeT.get('edgeT').main.id, 'm5t');
    // Distance: this longitude was found by bisection to make km() return the gkKm(5)
    // double exactly. ~0.3597 deg at the equator is the 39.994 km window edge.
    const EDGE_LON = 0.3596784578248694;
    eq('precondition: EDGE_LON is EXACTLY gkKm(5) from the origin',
       L.km(0, 0, 0, EDGE_LON) === L.gkKm(5), true);
    const edgeD = L.sequences([at('m5d', 5, 0), at('edgeD', 3, D, EDGE_LON)]);
    eq('a quake exactly on the window radius is still an aftershock',
       edgeD.get('edgeD') && edgeD.get('edgeD').main.id, 'm5d');
  }
  eq('seqLabel names the mainshock and the gap', L.seqLabel(s.get('big')), 'aftershock of the M7.0, 24 h after it');
  eq('seqLabel counts a sequence', L.seqLabel(s.get('main')), '3 aftershocks of M2.5+ so far');
  eq('seqLabel says one aftershock, not ones', L.seqLabel(s.get('m5')).startsWith('1 aftershock of'), true);
  eq('seqLabel is empty off any sequence', L.seqLabel(s.get('out')), '');
  eq('seqLabel within 90 s says a minute', L.seqLabel({ main: { mag: 6.1, time: 0 }, time: 60e3 }), 'aftershock of the M6.1, a minute after it');
  eq('seqLabel carries both halves', L.seqLabel({ main: { mag: 7.4, time: 0 }, time: 5 * D, n: 1200 }), 'aftershock of the M7.4, 5 days after it · 1,200 aftershocks of M2.5+ so far');
  // the frozen real feed: counts computed separately in Python (test/seq_check.py)
  const real = L.sequences(L.parseFeed(JSON.parse(readFileSync(fixture('fixture.json'), 'utf8'))).events);
  const after = [...real.values()].filter((v) => v.main).length;
  eq('fixture: 349 aftershocks of an M5+ quake', after, 349);
  eq('fixture: biggest sequence has 91', Math.max(...[...real.values()].map((v) => v.n || 0)), 91);
  // mainsOnly: the list with aftershocks gone, order kept, mainshocks kept with their count.
  const evs = L.parseFeed(JSON.parse(readFileSync(fixture('fixture.json'), 'utf8'))).events;
  const kept = L.mainsOnly(evs, real);
  eq('mainsOnly: the fixture keeps all but its 349 aftershocks', [evs.length - kept.length, kept.length], [349, evs.length - 349]);
  eq('mainsOnly: no aftershock is kept', kept.some((e) => real.get(e.id)?.main), false);
  eq('mainsOnly: the Panama 7.7 stays, counting its 91', kept.filter((e) => real.get(e.id)?.n === 91).length, 1);
  eq('mainsOnly keeps the order it was given', kept.map((e) => e.id), evs.filter((e) => kept.includes(e)).map((e) => e.id));
  const toy = [E('main', 7.0, 0, 0), E('big', 6.0, 1, 0.5), E('out', 4.0, 3, -0.7), E('in', 4.0, 3, 0.6), E('fore', 4.0, -1, 0.1)];
  eq('mainsOnly on the made-up sequence: the M6 aftershock goes, the rest stay in order',
     L.mainsOnly(toy, s).map((e) => e.id), ['main', 'out', 'fore']);
  eq('mainsOnly with no sequences keeps everything', L.mainsOnly(toy, new Map()).length, 5);

  // fadedDots: the map's faded set, which must equal "not in the list below". In `toy`
  // the aftershocks are 'big' and 'in'; the circle below holds 'main' and 'big', so the
  // two reasons overlap on 'in' and disagree on both 'big' (inside, aftershock) and
  // 'out' (outside, not one) -- the cases that tell a union apart from either half.
  const fdOf = (r) => [[...r.ids].sort(), r.aft];
  const fd = (inside, hideAft) => fdOf(L.fadedDots(toy, inside, s, hideAft));
  const CIRCLE = new Set(['main', 'big']);
  eq('fadedDots: no circle, box unticked, nothing is faded', fd(null, false), [[], 0]);
  eq('fadedDots: no circle, box ticked, exactly the aftershocks fade', fd(null, true), [['big', 'in'], 2]);
  eq('fadedDots: a circle alone fades what is outside it and counts no aftershock',
     fd(CIRCLE, false), [['fore', 'in', 'out'], 0]);
  eq('fadedDots: circle and box together fade the union, aft counting aftershocks alone',
     fd(CIRCLE, true), [['big', 'fore', 'in', 'out'], 2]);
  eq('fadedDots: an aftershock INSIDE the circle still fades when the box is ticked',
     L.fadedDots(toy, CIRCLE, s, true).ids.has('big'), true);
  eq("fadedDots: an aftershock inside the circle is not faded when the box is not",
     L.fadedDots(toy, CIRCLE, s, false).ids.has('big'), false);
  eq('fadedDots: aft does not count a faded dot that is merely outside the circle',
     L.fadedDots(toy, new Set(['main']), s, false).aft, 0);
  eq('fadedDots: null inside is no circle, not an empty one', L.fadedDots(toy, null, s, false).ids.size, 0);
  eq('fadedDots: an empty circle fades every dot', L.fadedDots(toy, new Set(), s, false).ids.size, 5);
  eq('fadedDots: no sequences means nothing to hide', fdOf(L.fadedDots(toy, null, new Map(), true)), [[], 0]);
  eq('fadedDots: a missing sequence map is survived', L.fadedDots(toy, null, undefined, true).aft, 0);
  // the frozen real feed: the map must fade exactly the rows mainsOnly drops from the list
  const fade = L.fadedDots(evs, null, real, true);
  eq('fixture: the box fades the same 349 the list drops', [fade.ids.size, fade.aft], [349, 349]);
  eq('fixture: every faded id is one mainsOnly dropped',
     [...fade.ids].every((id) => !kept.some((e) => e.id === id)) && kept.every((e) => !fade.ids.has(e.id)), true);
  eq('fixture: unticked, the box fades nothing', L.fadedDots(evs, null, real, false).ids.size, 0);
}

// --- assumed depths (USGS network defaults, origin depth-type "operator assigned") ----
{
  const q = (net, depth, extra = {}) => L.parseFeed({ features: [{ id: 'd', properties: { type: 'earthquake', mag: 4, time: 1, net, ...extra }, geometry: { coordinates: [0, 0, depth] } }] }).events[0];
  // Each real case from the 2026-12-05 month probe (state/scratch/shaken-depth/depthtype.json).
  eq('us 10 / 35 / 5 / 33 are assumed', [10, 35, 5, 33].map((d) => q('us', d).depthAssumed), [true, true, true, true]);
  eq('ak 5 / 10 / 20 are assumed', [5, 10, 20].map((d) => q('ak', d).depthAssumed), [true, true, true]);
  eq('a solved depth is not: us 10.235, 130.245, 9, 20', [10.235, 130.245, 9, 20].map((d) => q('us', d).depthAssumed), [false, false, false, false]);
  eq('ak 35 and 33 are not ak defaults', [35, 33].map((d) => q('ak', d).depthAssumed), [false, false]);
  eq('a regional network at 10 is not flagged (nc solves its own)', [q('nc', 10).depthAssumed, q('ci', 5).depthAssumed], [false, false]);
  eq('no net (old fixtures) never flags', q(undefined, 10).depthAssumed, false);
  eq('no depth is not an assumed depth', q('us', undefined).depthAssumed, false);
  eq('label says when assumed', [L.depthLabel(q('us', 10)), L.depthLabel(q('us', 10.6)), L.depthLabel(q('nc', 10))], ['10 km deep (assumed)', '11 km deep', '10 km deep']);
}

// --- empty circle: the ways out -------------------------------------------------------
{
  // A made-up count table: period -> radius -> how many the list would hold.
  const T = (t) => (p, r) => (t[p] && t[p][r]) || 0;
  const W = (t, p, r) => L.widenings(T(t), p, r);
  eq('the nearest longer period with something, not the longest',
    W({ week: { 500: 4 }, month: { 500: 9 } }, 'day', 500), [{ period: 'week', r: 500, n: 4 }]);
  eq('skips a longer period that is empty too',
    W({ week: { 500: 0 }, month: { 500: 2 } }, 'day', 500), [{ period: 'month', r: 500, n: 2 }]);
  eq('never offers a shorter or the same period',
    W({ day: { 500: 5 }, week: { 500: 5 } }, 'week', 500), [{ period: 'ever', r: 500, n: null }]);
  eq('the smallest wider circle with something, and its count in THIS period',
    W({ week: { 1000: 0, 2500: 1 }, month: { 2500: 6 } }, 'week', 500),
    [{ period: 'ever', r: 500, n: null }, { period: 'week', r: 2500, n: 1 }]);
  eq('picks 1,000 km over 2,500 km when both hold some',
    W({ day: { 250: 0, 500: 2, 1000: 3, 2500: 8 } }, 'day', 100),
    [{ period: 'ever', r: 100, n: null }, { period: 'day', r: 500, n: 2 }]);
  eq('never a smaller circle', W({ day: { 100: 3, 250: 3 } }, 'day', 500), [{ period: 'ever', r: 500, n: null }]);
  eq('no wider circle past the widest', W({ day: { 2500: 0 } }, 'day', 2500), [{ period: 'ever', r: 2500, n: null }]);
  eq('both ways out at once', W({ month: { 250: 3 }, week: { 1000: 7 } }, 'week', 250),
    [{ period: 'month', r: 250, n: 3 }, { period: 'week', r: 1000, n: 7 }]);
  eq('labels', [
    L.widenLabel({ period: 'month', r: 500, n: 1234 }, 'week', 500),
    L.widenLabel({ period: 'ever', r: 2500, n: null }, 'month', 2500),
    L.widenLabel({ period: 'day', r: 1000, n: 2 }, 'day', 250),
    L.widenLabel({ period: 'week', r: 2500, n: 1 }, 'week', 500),
  ], ['Past month: 1,234 within 500 km', 'Since 1900 within 2,500 km', 'Within 1,000 km: 2 in the past day', 'Within 2,500 km: 1 in the past week']);
}

// The "Hide aftershocks" count says what it counts; every branch at its own edge.
{
  eq('aftershock label', [[9, 22], [21, 22], [1234, 5678], [22, 22], [2, 2], [1, 1], [1, 2]].map(([a, n]) => L.aftLabel(a, n)),
    ['(9 of these 22 quakes)', '(21 of these 22 quakes)', '(1,234 of these 5,678 quakes)', '(all 22 quakes here)',
     '(all 2 quakes here)', '(the one quake here)', '(1 of these 2 quakes)']);
}

// Since 1900's tiles say whose counts they are: the circle's near a place, the world's
// otherwise -- each branch, and a radius past 1,000 so the thousands separator shows.
{
  const at = { lat: 37.44, lon: -122.14 };
  eq('since-1900 labels', [
    L.histLabels({ at, r: 500, sort: 'big', n: 200, year: 1906 }),
    L.histLabels({ at, r: 2500, sort: 'new', n: 200, year: 2014 }),
    L.histLabels({ at: null, r: 500, sort: 'big', n: 200, year: 1960 }),
    L.histLabels({ at: null, r: 500, sort: 'new', n: 1234, year: 2025 }),
  ].map((x) => [x.nl, x.sub]), [
    ['M2.5+ within 500 km', 'the biggest within 500 km since 1900, in 1906'],
    ['M2.5+ within 2,500 km', 'the biggest of the latest 200 within 2,500 km, in 2014'],
    ['earthquakes M6+', 'the biggest since 1900, in 1960'],
    ['earthquakes M6+', 'the biggest of the latest 1,234, in 2025'],
  ]);
}

console.log(`${fail ? 'FAILED' : 'ok'}: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
