#!/usr/bin/env node
// Junta la cartelera de todas las cadenas y escribe public/data.json.
// Uso: node scraper/index.mjs [--out public/data.json] [--previous URL|archivo]
//
// Si una cadena falla (sitio caído, bloqueo), se reutilizan sus datos de la
// corrida anterior para no dejar la app vacía, y se marca como desactualizada.

import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import * as cinemark from './sources/cinemark.mjs';
import * as cinepolis from './sources/cinepolis.mjs';
import * as showcase from './sources/showcase.mjs';
import * as atlas from './sources/atlas.mjs';
import * as multiplex from './sources/multiplex.mjs';
import { CINEMAS, ZONES } from './cinemas.mjs';
import { titleKey, normFormat, normLang, bestTitle, mergeKeys } from './normalize.mjs';

const SOURCES = [cinemark, cinepolis, showcase, atlas, multiplex];
const DAYS_AHEAD = 7; // hoy + 6 días
const TZ = 'America/Argentina/Buenos_Aires';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') ? [...acc, [a.slice(2), arr[i + 1]]] : acc), []),
);
const OUT = args.out || 'public/data.json';
const RAW_OUT = OUT.replace(/data\.json$/, 'raw.json');

// ---------- helpers ----------
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

async function fetchRaw(url, opts = {}, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        ...opts,
        headers: { 'user-agent': UA, 'accept-language': 'es-AR,es;q=0.9', ...(opts.headers || {}) },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) {
        // Si el que corta es Cloudflare (protección anti-bots), decirlo claro:
        // no es un error del scraper sino un bloqueo del sitio a GitHub.
        const cf = res.headers.get('cf-mitigated') || (res.headers.get('server') || '').includes('cloudflare');
        let hint = '';
        if (cf) {
          const body = await res.text().catch(() => '');
          hint = /just a moment|challenge|cf-chl|attention required/i.test(body) || res.headers.get('cf-mitigated')
            ? ' · Cloudflare bloqueó el pedido (protección anti-bots)'
            : ' · respuesta de Cloudflare';
        }
        const err = new Error(`HTTP ${res.status} ${url}${hint}`);
        err.status = res.status;
        // 401/403/404 no se arreglan reintentando: cortar ya.
        if ([401, 403, 404].includes(res.status)) {
          err.final = true;
        }
        throw err;
      }
      return res;
    } catch (e) {
      lastErr = e;
      if (e.final) break;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
  throw lastErr;
}
const fetchText = async (url, opts) => (await fetchRaw(url, opts)).text();
const fetchJson = async (url, opts) => (await fetchRaw(url, { ...opts, headers: { accept: 'application/json', ...(opts?.headers || {}) } })).json();

// Corre fn sobre items con n en paralelo. Si un ítem falla (un cine, una
// película), se anota el error y se sigue con el resto: así un cine roto no
// deja sin datos a toda la cadena.
const itemErrors = [];
async function pool(items, n, fn) {
  const results = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        try {
          results[idx] = await fn(items[idx], idx);
        } catch (e) {
          itemErrors.push(String(e && e.message ? e.message : e).slice(0, 200));
          results[idx] = undefined;
        }
      }
    }),
  );
  return results;
}

const todayAR = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const addDays = (iso, n) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const days = Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(args.today || todayAR(), i));
// Funciones de trasnoche (00:00–04:59) listadas bajo el día anterior.
const lateNight = (date, time) => (parseInt(time, 10) < 5 ? addDays(date, 1) : date);

const ctx = { fetchText, fetchJson, pool, days, lateNight, log: console.log };

async function loadPrevious(src) {
  if (!src) return null;
  try {
    if (/^https?:/.test(src)) return await fetchJson(src);
    return JSON.parse(await readFile(src, 'utf8'));
  } catch {
    return null;
  }
}

// ---------- main ----------
const previous = await loadPrevious(args.previous || RAW_OUT);
const raw = [];
const status = {};

// --from-raw archivo.json: reprocesa datos ya capturados (para pruebas).
const fromRaw = args['from-raw'] ? JSON.parse(await readFile(args['from-raw'], 'utf8')) : null;

for (const src of SOURCES) {
  const t0 = Date.now();
  if (fromRaw) {
    const r = fromRaw.raw.find((x) => x.chain === src.chain);
    if (r) {
      raw.push(r);
      status[src.chain] = { ok: true, shows: r.shows.length, cinemas: r.cinemas.length, at: new Date().toISOString() };
    }
    continue;
  }
  try {
    const r = await src.scrape(ctx);
    if (!r.shows.length) throw new Error('sin funciones');
    raw.push({ chain: src.chain, ...r });
    status[src.chain] = { ok: true, shows: r.shows.length, cinemas: r.cinemas.length, at: new Date().toISOString() };
    console.log(`✓ ${src.chain}: ${r.cinemas.length} cines, ${r.shows.length} funciones (${Date.now() - t0} ms)`);
  } catch (e) {
    console.error(`✗ ${src.chain}: ${e.message}`);
    const prev = previous && previous.raw && previous.raw.find((p) => p.chain === src.chain);
    const prevAt = previous && previous.sources && previous.sources[src.chain] && previous.sources[src.chain].at;
    if (prev) raw.push(prev);
    status[src.chain] = { ok: false, error: String(e.message).slice(0, 200), at: prevAt || null };
  }
}

// ---------- regla de seguridad por cine ----------
// Si un cine que en la corrida anterior tenía funciones ahora vuelve vacío
// (el sitio cambió, una página falló), conservamos sus funciones anteriores
// que sigan vigentes y lo anotamos para avisar. Si el cine cerró de verdad,
// esos datos viejos se van solos: solo guardamos funciones de hoy en adelante.
const alerts = [];
const nowIso = new Date().toISOString();
for (const [chain, st] of Object.entries(status)) {
  if (!st.ok) alerts.push({ chain, type: 'cadena', message: `${chain}: falló toda la cadena (${st.error}). Se muestran los datos de la corrida anterior.` });
}
for (const r of raw) {
  const st = status[r.chain];
  if (!st || !st.ok) continue; // si falló toda la cadena ya se reusó lo anterior
  const prev = previous && previous.raw && previous.raw.find((p) => p.chain === r.chain);
  if (!prev) continue;
  const prevStale = (previous.sources && previous.sources[r.chain] && previous.sources[r.chain].stale) || [];
  const count = new Map();
  for (const sh of r.shows) count.set(sh.cinemaId, (count.get(sh.cinemaId) || 0) + 1);
  const stale = [];
  for (const pc of prev.cinemas) {
    if (count.get(pc.id)) continue;
    const kept = prev.shows.filter((sh) => sh.cinemaId === pc.id && days.includes(sh.date));
    if (!kept.length) continue; // tampoco tenía funciones vigentes: no hay nada que conservar
    r.shows.push(...kept);
    if (!r.cinemas.some((c) => c.id === pc.id)) r.cinemas.push(pc);
    const since = (prevStale.find((x) => x.id === pc.id) || {}).since || nowIso;
    stale.push({ id: pc.id, name: pc.name, since });
    alerts.push({ chain: r.chain, type: 'cine', cinema: pc.name, since, message: `${pc.name}: no se encontraron funciones. Se conservan ${kept.length} funciones de la corrida anterior.` });
  }
  if (stale.length) st.stale = stale;

  // Caída fuerte: la cadena trajo mucho menos que antes para los mismos días.
  const prevSameDays = prev.shows.filter((sh) => days.includes(sh.date)).length;
  const freshCount = r.shows.length - stale.reduce((n, x) => n + r.shows.filter((sh) => sh.cinemaId === x.id).length, 0);
  if (prevSameDays >= 50 && freshCount < prevSameDays * 0.3) {
    alerts.push({ chain: r.chain, type: 'caida', message: `${r.chain}: trajo ${freshCount} funciones contra ${prevSameDays} de la corrida anterior para los mismos días. Puede que el sitio haya cambiado.` });
  }
}
if (itemErrors.length) {
  const uniq = [...new Set(itemErrors)].slice(0, 10);
  alerts.push({ type: 'errores', message: `Hubo ${itemErrors.length} páginas que fallaron (se siguió con el resto): ${uniq.join(' · ')}` });
}

// Cines
const cinemas = [];
const cinemaIdx = new Map();
for (const r of raw) {
  for (const c of r.cinemas) {
    if (cinemaIdx.has(c.id)) continue;
    const conf = CINEMAS[c.id] || { zone: 'Otros', area: '' };
    cinemaIdx.set(c.id, cinemas.length);
    const st = status[r.chain] || {};
    const staleInfo = (st.stale || []).find((x) => x.id === c.id);
    // stale: fecha de la última vez que este cine trajo datos frescos.
    const stale = staleInfo ? staleInfo.since : !st.ok ? st.at || 'desconocida' : null;
    cinemas.push({ id: c.id, chain: r.chain, name: c.name, zone: conf.zone, area: conf.area, address: c.address || conf.address || '', url: c.url, ...(stale ? { stale } : {}) });
  }
}

// Películas: agrupar por título normalizado
const allShows = raw.flatMap((r) => r.shows.map((s) => ({ ...s, chain: r.chain })));
const metaList = [];
for (const r of raw) for (const [t, m] of Object.entries(r.movies || {})) metaList.push({ ...m, title: t, chain: r.chain });

const keyMap = mergeKeys(allShows.map((s) => titleKey(s.title)));
const groups = new Map();
for (const s of allShows) {
  const k = keyMap[titleKey(s.title)];
  if (!groups.has(k)) groups.set(k, { titles: new Set(), metas: [] });
  const g = groups.get(k);
  g.titles.add(s.title);
}
for (const m of metaList) {
  const k = keyMap[titleKey(m.title)];
  if (groups.has(k)) groups.get(k).metas.push(m);
}

const first = (metas, field, pref = []) => {
  const rank = (m) => (pref.includes(m.chain) ? pref.indexOf(m.chain) : pref.length);
  const ordered = [...metas].sort((a, b) => rank(a) - rank(b));
  for (const m of ordered) if (m[field]) return m[field];
  return null;
};

// Orden de preferencia para pósters: el de mejor resolución primero.
const POSTER_PREF = ['Cinépolis', 'Multiplex', 'Cinemark', 'Showcase', 'Atlas'];
const posterCandidates = (metas) =>
  [...metas]
    .sort((a, b) => POSTER_PREF.indexOf(a.chain) - POSTER_PREF.indexOf(b.chain))
    .map((m) => m.poster)
    .filter(Boolean);

const movies = [];
const movieIdx = new Map();
for (const [k, g] of groups) {
  movieIdx.set(k, movies.length);
  movies.push({
    id: k.replace(/ /g, '-').replace(/[^a-z0-9ñ-]/g, ''),
    title: bestTitle(g.titles),
    poster: posterCandidates(g.metas)[0] || null,
    _posters: posterCandidates(g.metas),
    runtime: first(g.metas, 'runtime'),
    rating: first(g.metas, 'rating', ['Multiplex', 'Showcase', 'Cinemark']),
    genre: first(g.metas, 'genre', ['Showcase', 'Multiplex', 'Cinépolis']),
    synopsis: first(g.metas, 'synopsis', ['Multiplex', 'Cinépolis']),
    original: first(g.metas, 'originalTitle', ['Atlas', 'Cinépolis']),
  });
}

// Funciones compactas: [película, cine, fecha, hora, formato, idioma, url, butacas, agotada]
const formats = [];
const fmtIdx = new Map();
const fmt = (raw) => {
  const f = normFormat(raw);
  if (!fmtIdx.has(f.label)) {
    fmtIdx.set(f.label, formats.length);
    formats.push(f);
  }
  return fmtIdx.get(f.label);
};

const seen = new Set();
const shows = [];
for (const s0 of allShows) {
  // Las fuentes dan la fecha de calendario. Para la app usamos el "día de
  // cine": una función de trasnoche (00:00 a 04:59) pertenece a la noche
  // anterior, que es como la busca la gente ("hoy a la noche").
  if (!/^\d{2}:\d{2}$/.test(s0.time)) continue;
  const s = parseInt(s0.time, 10) < 5 ? { ...s0, date: addDays(s0.date, -1) } : s0;
  if (!days.includes(s.date)) continue;
  const m = movieIdx.get(keyMap[titleKey(s.title)]);
  const c = cinemaIdx.get(s.cinemaId);
  if (m === undefined || c === undefined) continue;
  const f = fmt(s.format);
  const l = normLang(s.lang);
  const dedupe = [m, c, s.date, s.time, f, l].join('|');
  if (seen.has(dedupe)) continue;
  seen.add(dedupe);
  shows.push([m, c, s.date, s.time, f, l, s.url, s.seats ?? null, s.soldOut ? 1 : 0]);
}
shows.sort((a, b) => (a[2] + a[3]).localeCompare(b[2] + b[3]));

// Sacar películas sin funciones en el rango
const used = new Set(shows.map((s) => s[0]));
const remap = new Map();
const finalMovies = movies.filter((_, i) => used.has(i));
movies.forEach((_, i) => used.has(i) && remap.set(i, remap.size));
for (const s of shows) s[0] = remap.get(s[0]);

// Descargar los pósters y servirlos desde la propia web (más rápido y sin
// depender de que los sitios de los cines permitan mostrarlos en otro lado).
// Orden de intento, hasta conseguir una imagen válida:
//   1. el póster de cada cadena que pasa esa película (mejor resolución primero)
//   2. variantes conocidas de esas URLs (Cinemark/Cinépolis en otro tamaño)
//   3. el póster que ya estaba publicado en la corrida anterior
// Si nada funciona, se avisa en las alertas para revisarlo.
const POSTER_DIR = join(dirname(OUT), 'posters');
await mkdir(POSTER_DIR, { recursive: true });

// Base del sitio publicado (para recuperar pósters de la corrida anterior).
const PREV_BASE = /^https?:/.test(args.previous || '') ? args.previous.replace(/[^/]*$/, '') : null;
const prevPosters = new Map(
  ((previous && previous.posters) || []).map((p) => [p.id, p.file]),
);

const imageExt = (buf) => {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('ascii', 4, 8) === 'ftyp' && /avif|heic/.test(buf.toString('ascii', 8, 12))) return 'avif';
  return null;
};
const variants = (url) => {
  const out = [url];
  try {
    const u = new URL(url);
    // Showcase/Atlas sirven miniaturas por CDN: probar el original.
    if (u.pathname.includes('/cdn-cgi/image/')) out.push(u.origin + u.pathname.replace(/\/cdn-cgi\/image\/[^/]+/, ''));
    if (u.hostname.includes('pimcore-content.cinepolis.com') && url.endsWith('.jpg')) out.push(url.replace(/\.jpg$/, '.png'), url.replace(/\.jpg$/, '.webp'));
  } catch {
    /* URL rara: se usa tal cual */
  }
  return out;
};
async function downloadImage(url) {
  const res = await fetchRaw(url, { headers: { referer: new URL(url).origin + '/', accept: 'image/avif,image/webp,image/*,*/*;q=0.8' } }, 2);
  const buf = Buffer.from(await res.arrayBuffer());
  const ext = imageExt(buf);
  if (!ext || buf.length < 2000) throw new Error('no es una imagen válida');
  return { buf, ext };
}

const missingPosters = [];
await pool(finalMovies, 4, async (mv) => {
  const candidates = [...new Set((mv._posters || []).flatMap(variants))];
  delete mv._posters;
  if (fromRaw) return;
  const tries = [...candidates];
  const prevFile = prevPosters.get(mv.id);
  if (PREV_BASE && prevFile) tries.push(PREV_BASE + prevFile);
  for (const url of tries) {
    try {
      const { buf, ext } = await downloadImage(url);
      await writeFile(join(POSTER_DIR, `${mv.id}.${ext}`), buf);
      mv.poster = `posters/${mv.id}.${ext}`;
      return;
    } catch {
      /* probar el siguiente */
    }
  }
  // Sin imagen descargada: se deja la URL original (si la hay) para que el
  // navegador lo intente, y se avisa.
  mv.poster = candidates[0] || null;
  missingPosters.push(mv.title);
});
for (const mv of finalMovies) delete mv._posters;
if (!fromRaw && missingPosters.length) {
  alerts.push({
    type: 'afiche',
    message: `No se pudo descargar el afiche de: ${missingPosters.join(' · ')}. Se muestran las iniciales o la imagen original del cine.`,
  });
}

// ---------- cobertura por día ----------
// Los cines no publican todos los días con la misma anticipación: los
// estrenos son los jueves y la programación completa suele aparecer pocos
// días antes. Marcamos como "parcial" un día en el que una cadena que sí
// tiene funciones otros días no tiene ninguna, o tiene muchas menos.
const chainsAll = [...new Set(cinemas.map((c) => c.chain))];
const perDay = Object.fromEntries(days.map((d) => [d, Object.fromEntries(chainsAll.map((c) => [c, 0]))]));
for (const sh of shows) perDay[sh[2]][cinemas[sh[1]].chain]++;
const coverage = {};
for (const chain of chainsAll) {
  const counts = days.map((d) => perDay[d][chain]);
  const baseline = Math.max(...counts);
  if (!baseline) continue; // la cadena no trajo nada: eso ya lo cubren los avisos
  days.forEach((d, i) => {
    const n = counts[i];
    // Hoy puede tener pocas funciones porque ya pasaron las de la mañana: no lo marcamos.
    if (i === 0) return;
    if (n === 0 || n < baseline * 0.4) {
      coverage[d] = coverage[d] || { missing: [], low: [] };
      if (n === 0) coverage[d].missing.push(chain);
      else coverage[d].low.push({ chain, n, usual: baseline });
    }
  });
}

const out = {
  updatedAt: new Date().toISOString(),
  days,
  coverage,
  zones: ZONES,
  sources: status,
  formats,
  cinemas,
  movies: finalMovies,
  shows,
};

await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(out));
// Datos crudos por cadena, para reutilizar si una falla en la próxima corrida.
const posters = finalMovies.filter((m) => /^posters\//.test(m.poster || '')).map((m) => ({ id: m.id, file: m.poster }));
await writeFile(RAW_OUT, JSON.stringify({ sources: status, raw, posters }));
console.log(`\n${finalMovies.length} películas · ${cinemas.length} cines · ${shows.length} funciones → ${OUT}`);

// Avisos para el workflow (abre o actualiza un issue en GitHub).
await mkdir('status', { recursive: true });
await writeFile('status/alerts.json', JSON.stringify({ at: nowIso, alerts }, null, 2) + '\n');
if (alerts.length) {
  console.log(`\n⚠ ${alerts.length} aviso(s):`);
  for (const a of alerts) console.log(`  - ${a.message}`);
} else {
  console.log('\nSin avisos: todas las cadenas y cines trajeron funciones.');
}

const failed = Object.values(status).filter((s) => !s.ok).length;
if (failed === SOURCES.length) process.exit(1);
