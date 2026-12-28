// Showcase — el sitio viene renderizado del servidor y cada horario es un
// link directo a la venta (entradas.todoshowcase.com).

export const chain = 'Showcase';

const BASE = 'https://www.todoshowcase.com';
const CINES = [
  [6, 'belgrano', 'Showcase Belgrano'],
  [3, 'norte', 'Showcase Norte'],
  [1, 'imax', 'Showcase IMAX (Norcenter)'],
  [2, 'haedo', 'Showcase Haedo'],
  [4, 'quilmes', 'Showcase Quilmes'],
];

const decode = (s) =>
  String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .trim();

export function parseDay(html, date) {
  const out = [];
  const blocks = html.split(/<li>\s*<a class="cartelera-dia-afiche"/).slice(1);
  for (const b of blocks) {
    const title = decode((b.match(/<h3>\s*<a[^>]*>([^<]+)<\/a>/) || [])[1]);
    if (!title) continue;
    const poster = (b.match(/<img src="([^"]+)"/) || [])[1] || null;
    const datos = decode((b.match(/<p class="datos">([^<]*)<\/p>/) || [])[1]);
    const [rating, dur, genre] = datos.split('·').map((x) => x.trim());
    const meta = { poster, rating, runtime: parseInt(dur, 10) || null, genre };
    const formatos = b.split(/<div class="formato(?:\s[^"]*)?">/).slice(1);
    const funcs = [];
    for (const f of formatos) {
      const label = decode((f.match(/<span class="formato-nombre">([^<]+)<\/span>/) || [])[1]);
      const [format, lang] = label.split('·').map((x) => x.trim());
      for (const m of f.matchAll(/<a class="([^"]*hora[^"]*)" href="([^"]+)"[^>]*>(\d{1,2}:\d{2})<\/a>/g)) {
        funcs.push({ format, lang, url: decode(m[2]), time: m[3], soldOut: /agot|sold|disabled/i.test(m[1]) });
      }
      // Horarios sin link (agotados o ya empezados) quedan como <span>.
    }
    out.push({ title, meta, funcs, date });
  }
  return out;
}

export async function scrape(ctx) {
  const cinemas = [];
  const shows = [];
  const movies = {};

  await ctx.pool(CINES, 2, async ([num, slug, name]) => {
    const id = `showcase-${slug}`;
    const url = `${BASE}/cine/${num}/${slug}`;
    cinemas.push({ id, name, url });
    const first = await ctx.fetchText(url);
    const dates = [...new Set([...first.matchAll(/\?dia=(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]))].filter(
      (d) => ctx.days.includes(d),
    );
    await ctx.pool(dates, 2, async (date) => {
      const html = await ctx.fetchText(`${url}?dia=${date}`);
      for (const mv of parseDay(html, date)) {
        movies[mv.title] = movies[mv.title] || mv.meta;
        for (const f of mv.funcs) {
          shows.push({
            cinemaId: id,
            title: mv.title,
            date: ctx.lateNight(date, f.time),
            time: f.time,
            format: f.format,
            lang: f.lang,
            url: f.url,
            soldOut: f.soldOut || undefined,
          });
        }
      }
    });
  });

  return { cinemas, shows, movies };
}
