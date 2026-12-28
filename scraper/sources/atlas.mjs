// Atlas — páginas por complejo renderizadas del servidor; cada horario es un
// link directo al carrito (/carrito?df=...).

export const chain = 'Atlas';

const BASE = 'https://www.atlascines.com';
const CINES = {
  alcorta: 'Atlas Alcorta',
  caballito: 'Atlas Caballito',
  flores: 'Atlas Flores',
  liniers: 'Atlas Liniers',
  'patio-bullrich': 'Atlas Patio Bullrich',
  nordelta: 'Atlas Nordelta',
  catan: 'Atlas Catán',
};

const decode = (s) =>
  String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .trim();

export function parseDay(html) {
  const out = [];
  const blocks = html.split(/<li class="peli">/).slice(1);
  for (const b of blocks) {
    const title = decode((b.match(/<h3>\s*<a[^>]*>([^<]+)<\/a>/) || [])[1]);
    if (!title) continue;
    let poster = (b.match(/<img src="([^"]+)"/) || [])[1] || null;
    if (poster && poster.startsWith('/')) poster = BASE + poster;
    const metaTxt = decode((b.match(/<p class="meta">([^<]*)<\/p>/) || [])[1]);
    const hm = metaTxt.match(/(\d+)\s*h\s*(\d+)?/);
    const runtime = hm ? +hm[1] * 60 + (+hm[2] || 0) : null;
    const originalTitle = (metaTxt.split('·')[1] || '').trim() || undefined;
    const funcs = [];
    for (const v of b.split(/<div class="version">/).slice(1)) {
      const label = decode((v.match(/<span class="vt">([^<]+)<\/span>/) || [])[1]);
      const [format, lang] = label.split('·').map((x) => x.trim());
      // Las funciones agotadas pueden venir como <span class="hora agotada"> sin link.
      for (const m of v.matchAll(/<(?:a|span) class="([^"]*\bhora\b[^"]*)"(?: href="([^"]+)")?[^>]*data-inicio="(\d{8}) (\d{2}:\d{2})"/g)) {
        const d = m[3];
        funcs.push({
          format,
          lang,
          url: m[2] ? BASE + decode(m[2]) : `${BASE}/cines/`,
          date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
          time: m[4],
          soldOut: /agot|sold|disabled/i.test(m[1]) || !m[2],
        });
      }
    }
    out.push({ title, meta: { poster, runtime, originalTitle }, funcs });
  }
  return out;
}

export async function scrape(ctx) {
  const cinemas = [];
  const shows = [];
  const movies = {};

  await ctx.pool(Object.entries(CINES), 2, async ([slug, name]) => {
    const id = `atlas-${slug}`;
    const url = `${BASE}/cines/${slug}`;
    cinemas.push({ id, name, url });
    const first = await ctx.fetchText(url);
    const dates = [...new Set([...first.matchAll(/\?dia=(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]))];
    const pages = [first, ...(await ctx.pool(dates.filter((d) => ctx.days.includes(d)), 2, (d) => ctx.fetchText(`${url}?dia=${d}`)))];
    const seen = new Set();
    for (const html of pages) {
      for (const mv of parseDay(html)) {
        movies[mv.title] = movies[mv.title] || mv.meta;
        for (const f of mv.funcs) {
          const key = f.url + f.time;
          if (seen.has(key)) continue;
          seen.add(key);
          shows.push({ cinemaId: id, title: mv.title, date: f.date, time: f.time, format: f.format, lang: f.lang, url: f.url, soldOut: f.soldOut || undefined });
        }
      }
    }
  });

  return { cinemas, shows, movies };
}
