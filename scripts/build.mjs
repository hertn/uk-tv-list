// Builds the Stremio catalog files from TMDB: UK-made shows that are streaming on each UK service right now.
// Needs the env var TMDB_TOKEN (a TMDB "API Read Access Token"). Run: node scripts/build.mjs
import fs from 'node:fs';
import path from 'node:path';

const TOKEN = process.env.TMDB_TOKEN;
if (!TOKEN) { console.error('Set TMDB_TOKEN to your TMDB API Read Access Token'); process.exit(1); }
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PAGE = 2000;                   // shows per Stremio page: big, so a whole catalog loads at once and the browser search (Cmd-F) can find everything
const MIN_VOTES = 20;                // drops obscure / one-off entries

// TMDB watch-provider ids for the UK (watch_region=GB)
const SERVICES = [
  { id: 'bbc',   name: 'BBC iPlayer',     providers: [38],       network: /^(BBC|CBBC|CBeebies)/i },
  { id: 'itvx',  name: 'ITVX',            providers: [41, 2300], network: /^(ITV|CITV|STV|UTV)/i },
  { id: 'ch4',   name: 'Channel 4',       providers: [103],      network: /^(Channel 4|E4|More4|Film4|4seven|All 4|4Music)/i },
  { id: 'udave', name: 'U&Dave',     providers: [137],      network: /^(Dave|U&|U ?(Dave|Gold|Yesterday|Drama|W|Alibi|Eden)|UKTV|Gold|Yesterday|Drama|W$|Alibi|Eden|Really)/i },
];
// TMDB TV genre id -> our friendlier category
const CATEGORY = {
  80: 'Crime & Mystery', 9648: 'Crime & Mystery',
  18: 'Drama', 35: 'Comedy', 10766: 'Soaps',
  10765: 'Sci-Fi & Fantasy', 99: 'Documentary',
  10764: 'Reality & Lifestyle', 10767: 'Talk & Panel',
  10762: 'Kids & Animation', 16: 'Kids & Animation',
  10759: 'Action & Adventure', 10768: 'War & History',
};

const api = async (url, tries = 4) => {
  for (let i = 0; i < tries; i++) {
    const r = await fetch('https://api.themoviedb.org/3' + url, { headers: { Authorization: 'Bearer ' + TOKEN, accept: 'application/json' } });
    if (r.ok) return r.json();
    if (r.status === 404) return null;                       // show deleted/merged on TMDB since we cached its id
    if (r.status === 429 || r.status >= 500) { await new Promise((s) => setTimeout(s, 1000 * (i + 1))); continue; }
    throw new Error(`TMDB ${r.status} for ${url.replace(/\?.*/, '')}`);
  }
  throw new Error('TMDB kept failing: ' + url);
};
const pool = async (items, n, fn) => { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } })); return out; };

// TMDB id -> IMDb id, kept between runs so a weekly update only looks up new shows
const cacheFile = path.join(ROOT, 'data/imdb-cache.json');
const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
const imdbOf = async (tmdbId) => {
  if (tmdbId in cache) return cache[tmdbId];
  const d = await api(`/tv/${tmdbId}/external_ids`);
  if (!d) return null;
  return (cache[tmdbId] = d.imdb_id || null);
};

const write = (rel, obj) => { const f = path.join(ROOT, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj)); };
for (const dir of ['catalog', 'meta']) fs.rmSync(path.join(ROOT, dir), { recursive: true, force: true });

// ---- Sources -------------------------------------------------------------------------------------------------------------------
// BBC iPlayer, Channel 4 and U&Dave: read each platform's own A-Z / all-shows pages, so the list matches what the website shows.
// ITVX: itv.com blocks scripts (bot protection), so it still comes from TMDB's UK provider data.
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const page = async (url, tries = 3) => {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en-GB' } }); if (r.ok) return r.text(); } catch {}
    await new Promise((s) => setTimeout(s, 1000 * (i + 1)));
  }
  return null;
};
const unesc = (t) => t.replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

async function scrapeBBC() {
  const titles = new Set();
  for (const letter of ['0-9', ...'abcdefghijklmnopqrstuvwxyz']) {
    for (let pg = 1, total = 1; pg <= total; pg++) {
      const html = await page(`https://www.bbc.co.uk/iplayer/a-z/${letter}?page=${pg}`);
      const m = html && html.match(/__IPLAYER_REDUX_STATE__\s*=\s*(\{.*?\});\s*<\/script>/s);
      if (!m) break;
      const st = JSON.parse(m[1]); total = st.pagination?.totalPages || 1;
      for (const e of st.programmes?.[letter]?.entities || []) if (e.props?.title) titles.add(e.props.title);
    }
  }
  return [...titles];
}
async function scrapeC4() {
  const titles = new Set();
  for (let off = 0; off < 6000; off += 60) {
    const html = await page('https://www.channel4.com/categories?offset=' + off);
    if (!html) break;
    let n = 0;
    for (const m of html.matchAll(/"labelText":"((?:[^"\\]|\\.)*)","altText":"[^"]*","hrefLink":"https:[^"]*?programmes(?:\\u002F|\/)/g)) { titles.add(JSON.parse('"' + m[1] + '"')); n++; }
    if (!n) break;
  }
  return [...titles].filter((t) => !/\((signed|audio described)\)/i.test(t));
}
async function scrapeU() {
  const titles = new Set();
  for (const letter of ['0-9', ...'abcdefghijklmnopqrstuvwxyz']) {
    const html = await page('https://u.co.uk/a-z/' + letter);
    if (!html) continue;
    for (const m of html.matchAll(/href="\/shows\/[^"\/]+\/watch-online">([^<]+)</g)) titles.add(unesc(m[1]));
  }
  return [...titles];
}

// title -> TMDB show (exact name match, most popular wins, UK-made preferred); remembered between runs
const titleFile = path.join(ROOT, 'data/title-cache-gb.json');
const titleCache = fs.existsSync(titleFile) ? JSON.parse(fs.readFileSync(titleFile, 'utf8')) : {};
const norm = (t) => t.toLowerCase().replace(/&/g, 'and').replace(/^the /, '').replace(/[^a-z0-9]+/g, ' ').trim();
const resolveTitle = async (title) => {
  if (title in titleCache) return titleCache[title];
  const d = await api(`/search/tv?query=${encodeURIComponent(title)}&language=en-GB&include_adult=false`);
  // UK-made only (American imports that the platforms carry are left out on purpose)
  const hits = d.results.filter((r) => r.origin_country.includes('GB') && (norm(r.name) === norm(title) || norm(r.original_name) === norm(title)));
  hits.sort((a, b) => b.popularity - a.popularity);
  const h = hits[0];
  return (titleCache[title] = h ? { id: h.id, name: h.name, first_air_date: h.first_air_date, genre_ids: h.genre_ids, popularity: h.popularity } : null);
};

async function viaTMDB(svc) {
  const base = `/discover/tv?watch_region=GB&with_watch_providers=${svc.providers.join('|')}&with_origin_country=GB&sort_by=popularity.desc&vote_count.gte=1&language=en-GB`;
  const first = await api(base + '&page=1');
  const pages = Math.min(first.total_pages, 40);
  const rest = await pool(Array.from({ length: pages - 1 }, (_, i) => i + 2), 4, (p) => api(base + '&page=' + p));
  const found = new Map();
  for (const pg of [first, ...rest]) for (const r of pg.results) found.set(r.id, r);
  const list = [...found.values()];
  return list;                                             // ITVX: TMDB's UK provider list as it is
}

// Shows a service carries but its data source leaves out; added by title (still checked as UK-made, resolved through TMDB).
const EXTRAS = { itvx: ['Coronation Street'] };

// ---- Christmas -----------------------------------------------------------------------------------------------------------------
// A "Christmas" genre in each catalog, 15 November to 6 January, made like the platforms' own Christmas pages: single episodes and
// films, not whole shows. BBC iPlayer and U&Dave: their own Christmas collections, item by item, in their order. ITVX and Channel 4
// have no Christmas page a script can read, so there: episodes named Christmas/Xmas/Festive, and Christmas films on the service.
// An episode item is the show's normal id plus behaviorHints.defaultVideoId, so Stremio opens that episode's streams directly.
const XMAS = /christmas|xmas|festive/i;
const now = new Date(), mon = now.getUTCMonth(), day = now.getUTCDate();
const IN_SEASON = (mon === 10 && day >= 15) || mon === 11 || (mon === 0 && day <= 6);
const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
const dayOf = (t) => { const m = (t || '').match(/(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})/); return m ? Date.UTC(+m[3], MONTHS.indexOf(m[2]) / 3, +m[1]) : null; };
// BBC: every collection row on iplayer/browse/christmas, read through iPlayer's own JSON feed.
// Returns picks: { title, episode, aired (ms), film, year }
async function xmasBBC() {
  const html = await page('https://www.bbc.co.uk/iplayer/browse/christmas');
  const groups = [...new Set([...(html || '').matchAll(/\\"urn\\":\\"([a-z0-9]{8})\\",\\"title\\"/g)].map((m) => m[1]))];
  const out = [];
  for (const g of groups) {
    const json = await page(`https://ibl.api.bbc.co.uk/ibl/v1/groups/${g}/episodes?per_page=200&rights=web&availability=available`);
    for (const e of (json && JSON.parse(json).group_episodes?.elements) || []) {
      if (!e.title) continue;
      const oneOff = e.tleo_type === 'episode' && !e.subtitle;
      out.push({ title: e.title, episode: e.subtitle || '', aired: dayOf(e.versions?.[0]?.first_broadcast) ?? dayOf(e.release_date),
        film: (e.categories || []).includes('films'), oneOff, year: (e.release_date || '').match(/\d{4}/)?.[0] });
    }
  }
  return out;
}
// U&Dave: collections linked from the home page whose name says Christmas. Items are "Show", or "Show 1998 Special: Episode".
async function xmasU() {
  const home = await page('https://u.co.uk/');
  const slugs = [...new Set([...(home || '').matchAll(/href="\/collections\/([^"]+)"/g)].map((m) => m[1]).filter((s) => XMAS.test(s)))];
  const out = [];
  for (const s of slugs) {
    const html = await page('https://u.co.uk/collections/' + s);
    for (const m of (html || '').matchAll(/href="\/shows\/[^"\/]+\/watch-online">([^<]+)</g)) {
      const t = unesc(m[1]), [head, ...rest] = t.split(/: | - /);
      out.push({ full: t, title: head.replace(/^classic |\b(19|20)\d\d\b|\b(christmas |xmas )?special\b/gi, '').trim(), episode: rest.join(': '), oneOff: true });
    }
  }
  return out;
}
const xmasSources = { bbc: xmasBBC, udave: xmasU };
const xmasPicks = {};                                       // service id -> picks from its own Christmas page

const sources = { bbc: scrapeBBC, ch4: scrapeC4, udave: scrapeU };
const perService = {};
for (const svc of SERVICES) {
  let shows;
  if (sources[svc.id]) {
    const titles = await sources[svc.id]();
    console.log(`${svc.name}: ${titles.length} titles on the website`);
    if (titles.length < 50) throw new Error(`${svc.name}: only ${titles.length} titles scraped, the site layout probably changed`);
    const hits = await pool(titles, 8, resolveTitle);
    const byId = new Map(); hits.filter(Boolean).forEach((h) => byId.set(h.id, h));
    shows = [...byId.values()];
    console.log(`${svc.name}: ${shows.length} matched to TMDB; unmatched e.g. ${titles.filter((t, i) => !hits[i]).slice(0, 8).join(' | ')}`);
  } else shows = await viaTMDB(svc);
  for (const t of EXTRAS[svc.id] || []) {
    const h = await resolveTitle(t);
    if (h && !shows.some((x) => x.id === h.id)) shows.push(h); else if (!h) console.log(`EXTRAS: could not find "${t}" on TMDB`);
  }
  if (IN_SEASON && xmasSources[svc.id]) {
    // shortcut: a failed Christmas scrape only logs, so the weekly build still ships; that catalog then has no Christmas genre
    xmasPicks[svc.id] = await xmasSources[svc.id]().catch((e) => (console.log(`${svc.name} Christmas: ${e.message}`), []));
    console.log(`${svc.name} Christmas page: ${xmasPicks[svc.id].length} items`);
  }
  perService[svc.id] = shows;
}
const canon = new Map();                                    // one object per show, shared by every service it is on
for (const id of Object.keys(perService)) perService[id] = perService[id].map((s) => { if (!canon.has(s.id)) canon.set(s.id, s); return canon.get(s.id); });
const everything = [...canon.values()];
await pool(everything, 8, async (s) => { s.imdb = await imdbOf(s.id); });
// newest episode first: shows still on air come before ones that ended long ago
await pool(everything, 8, async (s) => {
  const d = await api(`/tv/${s.id}?language=en-GB`);
  if (!d) {                                                // gone from TMDB: drop it now, re-search the title next run
    console.log(`TMDB: show ${s.id} "${s.name}" no longer exists, skipped`);
    s.imdb = null;
    for (const t in titleCache) if (titleCache[t]?.id === s.id) delete titleCache[t];
    return;
  }
  s.latest = [d.last_episode_to_air?.air_date, d.last_air_date, d.first_air_date].filter(Boolean).sort().pop() || '';
});
fs.writeFileSync(titleFile, JSON.stringify(titleCache));

// ---- Christmas items --------------------------------------------------------------------------------------------------------------
// film title (+ year) -> { imdb, name, year }, any origin: the platforms pick American Christmas films too
const resolveFilm = async (title, year) => {
  const key = `film:${title}:${year || ''}`;
  if (key in titleCache) return titleCache[key];
  const d = await api(`/search/movie?query=${encodeURIComponent(title)}&include_adult=false&language=en-GB${year ? '&year=' + year : ''}`);
  const h = (d?.results || []).filter((r) => norm(r.title) === norm(title) || norm(r.original_title) === norm(title)).sort((a, b) => b.popularity - a.popularity)[0];
  const x = h && (await api(`/movie/${h.id}/external_ids`));
  return (titleCache[key] = x?.imdb_id ? { imdb: x.imdb_id, name: h.title, year: (h.release_date || '').slice(0, 4) } : null);
};
// the episode list Stremio itself shows (Cinemeta)
const cinemeta = new Map();
const metaOf = (imdb) => {
  if (!cinemeta.has(imdb)) cinemeta.set(imdb, page(`https://v3-cinemeta.strem.io/meta/series/${imdb}.json`).then((t) => {
    try { return JSON.parse(t).meta || {}; } catch { return {}; }
  }));
  return cinemeta.get(imdb);
};
const episodesOf = async (imdb) => ((await metaOf(imdb)).videos || []).filter((v) => v.released);
const epName = (v) => v.name || v.title || '';
// "Series 5: 4. Christmas Special" -> "Christmas Special"
const tidyEp = (t) => t.replace(/^[^:]*: \d+\. /, '').replace(/^Series [^:]*: /, '');
const poster = (imdb) => `https://images.metahub.space/poster/medium/${imdb}/img`;
const filmItem = (f) => ({ id: f.imdb, type: 'movie', name: f.name, releaseInfo: f.year, poster: poster(f.imdb) });
// The Discover side panel shows name, logo, year and description: say which episode it is and what happens in it
const logo = (imdb) => `https://images.metahub.space/logo/medium/${imdb}/img`;
const aired = (v) => new Date(v.released).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
// "Gavin & Stacey" + "Gavin & Stacey: The Finale" -> "Gavin & Stacey: The Finale"
const title = (show, label) => (!label ? show.name : (label.toLowerCase() + ':').startsWith(show.name.toLowerCase() + ':') ? label : `${show.name}: ${label}`);
const showOf = new WeakMap();                              // catalog item -> { imdb, name } of its show (not published)
const epItem = (show, v, label) => remember(show, { id: show.imdb, type: 'series', name: title(show, label || epName(v)), releaseInfo: v.released.slice(0, 4),
  poster: poster(show.imdb), logo: logo(show.imdb), behaviorHints: { defaultVideoId: v.id },
  description: `${v.season ? `Series ${v.season}, episode ${v.episode}` : `Special ${v.episode}`}: "${epName(v)}", ${v.released > now.toISOString() ? 'on TV' : 'first shown'} ${aired(v)}.` + (v.overview ? '\n\n' + v.overview : '') });
const remember = (show, item) => (showOf.set(item, show), item);
const showItem = async (show) => remember(show, { id: show.imdb, type: 'series', name: show.name, poster: poster(show.imdb), logo: logo(show.imdb),
  releaseInfo: (await metaOf(show.imdb)).releaseInfo, description: (await metaOf(show.imdb)).description });

// one platform pick -> one catalog item (or null)
async function pickToItem(p) {
  if (p.film) { const f = await resolveFilm(p.title, p.year); return f && filmItem(f); }
  let show = (p.full && (await resolveTitle(p.full))) || null, episode = show ? '' : p.episode;
  show = show || (await resolveTitle(p.title));
  if (!show) {                                                 // a one-off special or TV film that TMDB files as a film
    const f = p.oneOff && ((await resolveFilm(p.full || p.title, p.year)) || (await resolveFilm(p.full || p.title)));
    return f ? filmItem(f) : null;
  }
  show = { name: show.name, imdb: await imdbOf(show.id) };
  if (!show.imdb) return null;
  // iPlayer's drama rows point at a whole series through its first episode ("Dickensian: Episode 1"): that is the whole show
  if (!episode || /^(episode|chapter|part) (1|one)$/i.test(tidyEp(episode))) return showItem(show);
  const eps = await episodesOf(show.imdb), want = norm(tidyEp(episode));
  const nameOk = (v) => { const n = norm(epName(v)); return n.length >= 4 && (want === n || want.endsWith(' ' + n) || n.endsWith(' ' + want)); };
  // aired the same day (or a day off, time zones), closest first; the name decides between a show's several episodes that day
  const gap = (v) => Math.abs(Date.parse(v.released.slice(0, 10)) - p.aired);
  const near = p.aired ? eps.filter((v) => gap(v) <= 86400000).sort((a, b) => gap(a) - gap(b)) : [];
  // a date alone is trusted only when the episode names carry no title of their own (soaps: "25/12/2025 (1)", "Episode 12")
  const plain = (v) => XMAS.test(epName(v)) || /^(episode \d+|.*\d{1,2}(st|nd|rd|th)? dec(ember)?\b.*|\d{1,2}\/\d{1,2}\/\d{2,4}.*)$/i.test(epName(v));
  // ...or when the platform's label has no title of its own ("1995 Christmas Special" is "Historical Pageant" in Cinemeta)
  const bare = !norm(tidyEp(episode)).replace(/\b(\d+|christmas|xmas|festive|special|specials|episode|part|the)\b/g, '').trim();
  const v = near.find(nameOk) || near.find(plain) || (bare && near[0]) || eps.find(nameOk);
  return v ? epItem(show, v, tidyEp(episode)) : null;          // not in Stremio's episode list: no item rather than the whole show
}

// a show's Christmas episodes: named Christmas, or a special (season 0) first shown 24-26 December; aired ones only
const isXmasEp = (v) => v.released <= now.toISOString() && (XMAS.test(epName(v)) || (v.season === 0 && /-12-2[456]/.test(v.released)));
const xmasItems = {};                                       // service id -> catalog items
if (IN_SEASON) for (const svc of SERVICES) {
  let items;
  if (xmasPicks[svc.id]) {
    // the platform's picks in its order; right after a show's last pick, that show's other Christmas episodes (the platform
    // often names one Keeping Up Appearances special and not the other three)
    const picked = (await pool(xmasPicks[svc.id], 8, pickToItem)).filter(Boolean);
    const lastOf = new Map(); picked.forEach((it, i) => it.type === 'series' && lastOf.set(it.id, i));
    const shows = new Map(picked.filter((it) => showOf.has(it)).map((it) => [it.id, showOf.get(it)]));
    const more = new Map(await pool([...shows.values()], 8, async (sh) => [sh.imdb, (await episodesOf(sh.imdb)).filter(isXmasEp)
      .sort((a, b) => b.released.localeCompare(a.released)).slice(0, 12).map((v) => epItem(sh, v))]));   // newest 12: University Challenge has 170
    items = picked.flatMap((it, i) => (lastOf.get(it.id) === i ? [it, ...(more.get(it.id) || [])] : [it]));
  }
  else {
    // no readable Christmas page: Christmas-named episodes of the service's shows, newest first, then its Christmas films
    const eps = await pool(perService[svc.id].filter((s) => s.imdb), 8, async (s) =>
      (await episodesOf(s.imdb)).filter(isXmasEp).map((v) => ({ v, item: epItem(s, v) })));
    items = eps.flat().sort((a, b) => b.v.released.localeCompare(a.v.released)).map((x) => x.item);
    const base = `/discover/movie?watch_region=GB&with_watch_providers=${svc.providers.join('|')}&with_keywords=207317&sort_by=popularity.desc&language=en-GB`;   // 207317 = TMDB keyword "christmas"
    for (let pg = 1, total = 1; pg <= Math.min(total, 5); pg++) {
      const d = await api(base + '&page=' + pg); total = d?.total_pages || 0;
      const films = await pool(d?.results || [], 8, async (r) => { const x = await api(`/movie/${r.id}/external_ids`); return x?.imdb_id && filmItem({ imdb: x.imdb_id, name: r.title, year: (r.release_date || '').slice(0, 4) }); });
      items.push(...films);
    }
  }
  const seen = new Set();
  xmasItems[svc.id] = items.filter((it) => it && !seen.has(it.behaviorHints?.defaultVideoId || it.id) && seen.add(it.behaviorHints?.defaultVideoId || it.id));
  await pool(xmasItems[svc.id].filter((it) => it.type === 'movie'), 8, async (it) => {      // film blurb for the side panel
    try { const m = JSON.parse(await page(`https://v3-cinemeta.strem.io/meta/movie/${it.id}.json`)).meta; it.description = m?.description; it.logo = logo(it.id); } catch {}
  });
  console.log(`${svc.name} Christmas: ${xmasItems[svc.id].length} items`);
}
fs.writeFileSync(titleFile, JSON.stringify(titleCache));

// TMDB tags many shows with several genres (Jonathan Creek: Comedy + Crime + Drama). Keep the most specific ones so a detective show
// is not listed under Comedy: Drama is only used when nothing else fits, and Comedy steps aside for Crime & Mystery.
const tidyGenres = (g) => {
  if (g.includes('Crime & Mystery')) g = g.filter((x) => x !== 'Comedy');
  if (g.length > 1) g = g.filter((x) => x !== 'Drama');
  return g;
};

const manifestCatalogs = [], allGenres = new Set(), report = [];
for (const svc of SERVICES) {
  const list = perService[svc.id];
  list.sort((a, b) => (b.latest || '').localeCompare(a.latest || '') || b.popularity - a.popularity);
  const shows = list.filter((s) => s.imdb).map((s) => ({
    meta: { id: s.imdb, type: 'series', name: s.name, releaseInfo: (s.first_air_date || '').slice(0, 4), poster: `https://images.metahub.space/poster/medium/${s.imdb}/img` },
    genres: tidyGenres([...new Set((s.genre_ids || []).map((g) => CATEGORY[g]).filter(Boolean))]),
  }));
  const genres = Object.values(CATEGORY).filter((g, i, a) => a.indexOf(g) === i).filter((g) => shows.some((s) => s.genres.includes(g)));
  genres.forEach((g) => allGenres.add(g));
  const emit = (name, items) => {                          // one file per page: Stremio asks for ...&skip=100
    const metas = items.map((s) => s.meta);
    for (let skip = 0; skip === 0 || skip < metas.length; skip += PAGE) {
      const part = name ? [name] : []; if (skip) part.push('skip=' + skip);
      write(`catalog/series/${svc.id}${part.length ? '/' + part.join('&') : ''}.json`, { metas: metas.slice(skip, skip + PAGE) });
    }
  };
  emit('', shows);
  for (const g of genres) emit('genre=' + g, shows.filter((s) => s.genres.includes(g)));
  // Christmas goes first in the genre menu: single episodes and films, in the platform's own order
  const xmas = xmasItems[svc.id] || [];
  if (xmas.length) { genres.unshift('Christmas'); emit('genre=Christmas', xmas.map((meta) => ({ meta }))); }
  // Stremio also requests /catalog/series/<id>.json for the plain list
  write(`catalog/series/${svc.id}.json`, { metas: shows.slice(0, PAGE).map((s) => s.meta) });
  manifestCatalogs.push({ type: 'series', id: svc.id, name: svc.name, extra: [{ name: 'genre', options: genres, isRequired: false }, { name: 'skip', isRequired: false }], genres, extraSupported: ['genre', 'skip'] });
  report.push(`${svc.name}: ${shows.length} shows, ${xmas.length} Christmas items (${list.length - shows.length} without an IMDb id skipped)`);
}
fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 0));
// 1.2.x: the patch number goes up by one on every build, so Stremio never keeps serving a cached manifest
const nextVersion = () => {
  try { const [a, b, c] = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).version.split('.').map(Number); if (a === 1 && b === 2) return `1.2.${c + 1}`; } catch {}
  return '1.2.1';
};
const manifest = {
  id: 'com.hertn.uktv', version: nextVersion(), name: "Hert's UK TV",
  description: 'UK-made shows streaming right now on BBC iPlayer, ITVX, Channel 4 and U&Dave, sorted by genre, newest episodes first. Updated weekly (last build ' + new Date().toISOString().slice(0, 10) + ').',
  behaviorHints: { configurable: true, configurationRequired: false },
  resources: ['catalog'], types: ['series'], catalogs: manifestCatalogs, idPrefixes: ['tt'],
  logo: 'https://hertn.github.io/uk-tv-list/icon.svg', background: undefined,
};
fs.writeFileSync(path.join(ROOT, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(report.join('\n'));
