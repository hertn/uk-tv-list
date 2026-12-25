// Adds a "Christmas" series catalog next to the services: the Christmas shows of all of them, each once, by genre (Comedy, Kids...),
// filed the way the services file them. Works on the built files, so it also runs alone: node scripts/christmas-genres.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const fetchText = async (url) => {
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15' } }); if (r.ok) return r.text(); } catch {}
    await new Promise((s) => setTimeout(s, 1000 * (i + 1)));
  }
  throw new Error('no answer from ' + url);
};

const GENRES = ['Comedy', 'Drama & Soaps', 'Entertainment', 'Documentaries', 'Food & Lifestyle', 'Kids'];
const BBC = { comedy: 'Comedy', 'drama-and-soaps': 'Drama & Soaps', entertainment: 'Entertainment', music: 'Entertainment', arts: 'Entertainment',
  documentaries: 'Documentaries', history: 'Documentaries', 'science-and-nature': 'Documentaries', food: 'Food & Lifestyle', lifestyle: 'Food & Lifestyle', cbbc: 'Kids', cbeebies: 'Kids' };
const CH4 = { comedy: 'Comedy', drama: 'Drama & Soaps', entertainment: 'Entertainment', documentaries: 'Documentaries', lifestyle: 'Food & Lifestyle' };

// each returns [title on the service, label] pairs
async function bbcPairs() {
  const html = await fetchText('https://www.bbc.co.uk/iplayer/browse/christmas'), out = [];
  for (const g of new Set([...html.matchAll(/\\"urn\\":\\"([a-z0-9]{8})\\",\\"title\\"/g)].map((m) => m[1]))) {
    const d = JSON.parse(await fetchText(`https://ibl.api.bbc.co.uk/ibl/v1/groups/${g}/episodes?per_page=200&rights=web&availability=available`));
    for (const e of d.group_episodes?.elements || []) for (const c of e.categories || []) if (BBC[c]) out.push([e.title, BBC[c]], [`${e.title}: ${e.subtitle}`, BBC[c]]);
  }
  return out;
}
async function ch4Pairs() {
  return (await Promise.all(Object.entries(CH4).map(async ([slug, label]) => {
    const out = [];
    for (let off = 0; off < 3000; off += 60) {
      const html = await fetchText(`https://www.channel4.com/categories/${slug}?offset=${off}`);
      const titles = [...html.matchAll(/"labelText":"((?:[^"\\]|\\.)*)","altText":"[^"]*","hrefLink":"https:[^"]*?programmes(?:\\u002F|\/)/g)].map((m) => JSON.parse(`"${m[1]}"`));
      if (!titles.length) break;
      out.push(...titles.map((t) => [t, label]));
    }
    return out;
  }))).flat();
}

// ITVX cannot be read by a script, and a few shows have no category of their own: use the TMDB genres they already carry
export const fromGenres = (g) => {
  const has = (...x) => x.some((y) => g.includes(y));
  if (has('Kids & Animation')) return 'Kids';
  if (has('Talk & Panel', 'Reality & Lifestyle')) return 'Entertainment';
  if (has('Documentary')) return 'Documentaries';
  if (has('Comedy')) return 'Comedy';
  return g.length ? 'Drama & Soaps' : 'Entertainment';
};
assert.equal(fromGenres(['Comedy', 'Talk & Panel']), 'Entertainment');
assert.equal(fromGenres(['Comedy', 'Kids & Animation']), 'Kids');
assert.equal(fromGenres(['Comedy', 'War & History']), 'Comedy');

export async function christmasCatalog() {
  const manifest = read('manifest.json'), titles = read('data/title-cache-gb.json'), imdb = read('data/imdb-cache.json');
  manifest.catalogs = manifest.catalogs.filter((c) => c.id !== 'christmas');
  const dir = path.join(ROOT, 'catalog/series/christmas');
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(dir + '.json', { force: true });
  const add = (m, k, v) => m.set(k, (m.get(k) || new Set()).add(v));
  const tiles = new Map(), own = new Map(), tmdb = new Map();  // tile id -> tile; IMDb id -> the services' genres; IMDb id -> TMDB genres
  const services = manifest.catalogs.filter((c) => c.type === 'series' && c.genres.includes('Christmas'));
  for (const c of services) {
    for (const t of read(`catalog/series/${c.id}/genre=Christmas.json`).metas) if (!tiles.has(t.id)) tiles.set(t.id, t);
    for (const g of c.genres.filter((g) => g !== 'Christmas')) for (const m of read(`catalog/series/${c.id}/genre=${g}.json`).metas) add(tmdb, m.id, g);
    const source = { bbc: bbcPairs, ch4: ch4Pairs }[c.id];
    // a failed read only logs: those shows are then filed by TMDB genre, and the weekly build still ships
    const pairs = source ? await source().catch((e) => (console.log(`${c.name} categories: ${e.message}`), [])) : [];
    for (const [t, label] of pairs) { const id = imdb[titles[t]?.id]; if (id) add(own, id, label); }
  }
  if (tiles.size) {
    const all = [...tiles.values()], groups = new Map(GENRES.map((g) => [g, []]));
    for (const t of all) {
      const id = t.id.replace('ukxmas', '');
      for (const g of own.get(id) || [fromGenres([...(tmdb.get(id) || [])])]) groups.get(g).push(t);
    }
    const genres = GENRES.filter((g) => groups.get(g).length);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dir + '.json', JSON.stringify({ metas: all }));
    for (const g of genres) fs.writeFileSync(path.join(dir, `genre=${g}.json`), JSON.stringify({ metas: groups.get(g) }));
    manifest.catalogs.splice(manifest.catalogs.findLastIndex((c) => c.type === 'series') + 1, 0,
      { type: 'series', id: 'christmas', name: 'Christmas', extra: [{ name: 'genre', options: genres, isRequired: false }], genres, extraSupported: ['genre'] });
    console.log(`Christmas: ${all.length} shows; ` + genres.map((g) => `${g} ${groups.get(g).length}`).join(', '));
  }
  fs.writeFileSync(path.join(ROOT, 'manifest.json'), JSON.stringify(manifest, null, 1));
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await christmasCatalog();
