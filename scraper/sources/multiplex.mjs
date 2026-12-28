// Multiplex — endpoints JSON del sitio (HorariosPorPelicula). El link de
// compra arma la misma URL de carrito que usa la web.

export const chain = 'Multiplex';

const BASE = 'https://multiplex.com.ar';
const COMPLEJOS = {
  182: 'Multiplex Belgrano',
  184: 'Multiplex Lavalle',
  180: 'Multiplex Canning',
  187: 'Multiplex Pilar',
};
const HEADERS = { 'x-requested-with': 'XMLHttpRequest', referer: BASE + '/' };

function movieMeta(html) {
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  for (const m of ld) {
    try {
      const j = JSON.parse(m[1]);
      const graph = j['@graph'] || [j];
      const mv = graph.find((g) => g['@type'] === 'Movie');
      if (mv) {
        const dur = String(mv.duration || '').match(/(\d+)M/);
        return {
          title: mv.name,
          meta: {
            poster: Array.isArray(mv.image) ? mv.image[0] : mv.image,
            runtime: dur ? +dur[1] : null,
            genre: Array.isArray(mv.genre) ? mv.genre.join(', ') : mv.genre,
            synopsis: mv.description,
            rating: mv.contentRating,
          },
        };
      }
    } catch {
      /* JSON-LD inválido: seguimos */
    }
  }
  return null;
}

export async function scrape(ctx) {
  const home = await ctx.fetchText(BASE + '/');
  const slugs = [...new Set([...home.matchAll(/\/peliculas\/([a-z0-9-]+)/g)].map((m) => m[1]))];

  const cinemas = Object.entries(COMPLEJOS).map(([cod, name]) => ({
    id: `multiplex-${name.split(' ')[1].toLowerCase()}`,
    name,
    url: `${BASE}/complejos/multiplex-${name.split(' ')[1].toLowerCase()}`,
  }));
  const idByCod = Object.fromEntries(Object.keys(COMPLEJOS).map((cod, i) => [cod, cinemas[i].id]));
  const shows = [];
  const movies = {};

  await ctx.pool(slugs, 3, async (slug) => {
    const page = await ctx.fetchText(`${BASE}/peliculas/${slug}`);
    const cod = (page.match(/codPelicula\s*=\s*["']?(\d+)/) || [])[1];
    if (!cod) return;
    const info = movieMeta(page) || { title: slug, meta: {} };
    const title = info.title;
    movies[title] = { ...info.meta, link: `${BASE}/peliculas/${slug}` };

    const fechas = await ctx.fetchJson(`${BASE}/Peliculas/GetFechasDisponibles?codComplejo=&codPelicula=${cod}`, { headers: HEADERS });
    const dates = (fechas || []).map((f) => String(f).slice(0, 10)).filter((d) => ctx.days.includes(d));

    await ctx.pool(dates, 2, async (date) => {
      const data = await ctx.fetchJson(`${BASE}/Cartelera/HorariosPorPelicula?codPelicula=${cod}&fecha=${date}`, { headers: HEADERS });
      for (const cx of data || []) {
        const cinemaId = idByCod[cx.codComplejo];
        if (!cinemaId || cx.allowSale === false) continue;
        for (const g of cx.grupos || []) {
          for (const f of g.funciones || []) {
            const time = f.horaComienzoOriginal;
            const lang = f.subtitulada ? 'SUB' : f.doblada ? 'CAST' : g.idioma;
            shows.push({
              cinemaId,
              title,
              date: ctx.lateNight(date, time),
              time,
              format: g.tecnologiaNombre,
              lang,
              url: `${BASE}/carrito?df=${cx.codComplejo}-${date.replace(/-/g, '')}-${cod}-${f.codFuncion}-${f.codTecnologia}`,
            });
          }
        }
      }
    });
  });

  return { cinemas, shows, movies };
}
