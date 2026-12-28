// Cinemark Hoyts — API JSON pública del sitio (bff.cinemark.com.ar).
// Devuelve funciones con butacas disponibles. El sitio guarda la función
// elegida en el navegador y no acepta un link a una función puntual. Lo más
// cercano es la página de la película con ?cine=&date=&format=&language=:
// abre ese cine, ese día y esa versión, y el usuario toca el horario.

export const chain = 'Cinemark';

// El sitio busca el cine comparando ?cine= con el NOMBRE pasado a formato de
// link ("San Justo" → "san-justo"), no con el slug ("sanjusto").
const cineParam = (name) =>
  String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');

const BFF = 'https://bff.cinemark.com.ar/api/cinema';
const HEADERS = {
  country: 'AR',
  origin: 'https://www.cinemark.com.ar',
  referer: 'https://www.cinemark.com.ar/',
};

export async function scrape(ctx) {
  const theaters = (await ctx.fetchJson(`${BFF}/theaters?limit=9007199254740991`, { headers: HEADERS })).data;
  const keep = theaters.filter((t) => t.city === 'CABA' || t.city === 'Buenos Aires');

  const cinemas = [];
  const shows = [];
  const movies = {};

  await ctx.pool(keep, 4, async (t) => {
    const id = `cinemark-${t.slug}`;
    const url = `https://www.cinemark.com.ar/cartelera/${t.slug}`;
    cinemas.push({ id, name: `Cinemark ${t.name}`, address: t.address, url });

    const [s, m] = await Promise.all([
      ctx.fetchJson(`${BFF}/showtimes?theater=${t.id}&_t=${Date.now()}`, { headers: HEADERS }),
      ctx.fetchJson(`${BFF}/movies?theater=${t.id}`, { headers: HEADERS }),
    ]);

    const byCorp = new Map();
    for (const mv of m.data || []) {
      byCorp.set(mv.corporateId, mv);
      const title = mv.title;
      movies[title] = movies[title] || {
        poster: mv.posterUrl,
        runtime: mv.runTime,
        rating: mv.rating,
        link: `https://www.cinemark.com.ar/pelicula/${mv.slug}`,
      };
    }

    for (const ses of s.data || []) {
      const mv = byCorp.get(ses.corporateId);
      // sessionDateTime viene en hora local aunque diga "Z".
      const dt = String(ses.sessionDateTime || '');
      const date = dt.slice(0, 10);
      const time = dt.slice(11, 16);
      if (!date || !time) continue;
      const occ = ses.occupation || {};
      const q = new URLSearchParams();
      q.set('cine', cineParam(t.name));
      q.set('date', ses.sessionDisplayDate || date);
      for (const f of ses.formats || []) if (f && f.name) q.append('format', f.name);
      if (ses.language && ses.language.name) q.append('language', ses.language.name);
      shows.push({
        cinemaId: id,
        title: mv ? mv.title : ses.movieName,
        date,
        time,
        format: ses.sessionFormat || (ses.formats || []).map((f) => f.name).join(' '),
        lang: ses.language && ses.language.shortName,
        url: mv && mv.slug ? `https://www.cinemark.com.ar/pelicula/${mv.slug}?${q}` : url,
        seats: Number.isFinite(occ.availableSeats) ? occ.availableSeats : null,
        capacity: Number.isFinite(occ.capacity) ? occ.capacity : null,
      });
    }
  });

  return { cinemas, shows, movies };
}
