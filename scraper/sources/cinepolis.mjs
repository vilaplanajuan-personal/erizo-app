// Cinépolis — API GraphQL del sitio (api-g.cinepolis.com).
// La compra no tiene URL por función: el link abre la película en ese cine.

export const chain = 'Cinépolis';

const API = 'https://api-g.cinepolis.com/v2/billboards/graphql';
// Clave pública que usa el sitio web en el navegador.
const API_KEY = 'lQM6Mkvri1iHksKKCfpAiwGXq0YUZA7Nn6XAXRPr4i13LwXo';
// Opcional: Worker de Cloudflare que hace de intermediario (ver README).
const PROXY_URL = process.env.CINEPOLIS_PROXY_URL;
const PROXY_KEY = process.env.CINEPOLIS_PROXY_KEY;
const HEADERS = {
  'content-type': 'application/json',
  'x-apikey': API_KEY,
  'country-id': 'AR',
  language: 'ES',
  origin: 'https://cinepolis.com',
  referer: 'https://cinepolis.com/',
  // Encabezados que manda un navegador real. La API está detrás de
  // Cloudflare, que puede rechazar pedidos que no parecen de un navegador.
  accept: 'application/json, text/plain, */*',
  'accept-language': 'es-AR,es;q=0.9,en;q=0.8',
  'sec-fetch-site': 'same-site',
  'sec-fetch-mode': 'cors',
  'sec-fetch-dest': 'empty',
  'sec-ch-ua': '"Chromium";v="126", "Google Chrome";v="126", "Not-A.Brand";v="99"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"macOS"',
};

const CINEMAS = {
  'cinepolis-houssay-buenos-aires': 'Cinépolis Plaza Houssay',
  'cinepolis-recoleta-buenos-aires': 'Cinépolis Recoleta',
  'cinepolis-avellaneda-buenos-aires': 'Cinépolis Avellaneda',
  'cinepolis-pilar-buenos-aires': 'Cinépolis Pilar',
  'cinepolis-merlo-buenos-aires': 'Cinépolis Merlo',
  'cinepolis-lujan-buenos-aires': 'Cinépolis Luján',
};

const MOVIES_Q = `query Movies($countryId: String!, $limit: Int) {
  movies(countryId: $countryId, limit: $limit) {
    edges { node { id name originalName rating genre synopsis length formats
      media { code sizes { large } } } }
  }
}`;

const BILLBOARD_Q = `query Billboard($countryId: String!, $cinemaId: String!, $timezone: String!, $date: String) {
  billboardByCinema(countryId: $countryId, cinemaId: $cinemaId, timezone: $timezone, date: $date) {
    schedules { movieId dates { date languages { language displayLanguage
      showtimes { sessionId datetime screen } } } }
  }
}`;

function posterUrl(media) {
  const pick =
    (media || []).find((m) => m.code === 'poster') || (media || []).find((m) => m.code === 'movie_card');
  if (!pick || !pick.sizes || !pick.sizes.large) return null;
  const path = pick.sizes.large.replace(/^\/pimcore\/\d+/, '').replace(/\/$/, '');
  return `https://pimcore-content.cinepolis.com${path}.jpg`;
}

export async function scrape(ctx) {
  const gql = async (query, variables) => {
    const body = JSON.stringify({ query, variables });
    const direct = () => ctx.fetchJson(API, { method: 'POST', headers: HEADERS, body });
    let res;
    if (PROXY_URL && PROXY_KEY) {
      // Worker de Cloudflare como intermediario; si falla, ir directo.
      try {
        res = await ctx.fetchJson(PROXY_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-erizo-key': PROXY_KEY },
          body,
        });
      } catch (e) {
        console.warn(`Cinépolis: falló el Worker (${e.message}); probando directo`);
        res = await direct();
      }
    } else {
      res = await direct();
    }
    if (res.errors) throw new Error(JSON.stringify(res.errors).slice(0, 300));
    return res.data;
  };

  const moviesData = await gql(MOVIES_Q, { countryId: 'AR', limit: 200 });
  const byId = new Map();
  const movies = {};
  for (const { node } of moviesData.movies.edges) {
    byId.set(node.id, node);
    movies[node.name] = movies[node.name] || {
      poster: posterUrl(node.media),
      runtime: parseInt(node.length, 10) || null,
      rating: node.rating,
      genre: (node.genre || []).join(', '),
      // Algunas sinopsis empiezan con un aviso de promociones: lo sacamos.
      synopsis: String(node.synopsis || '')
        .split(/\n+/)
        .filter((p) => !/excluidas de promociones/i.test(p))
        .join(' ')
        .trim(),
      originalTitle: node.originalName,
    };
  }

  const cinemas = [];
  const shows = [];

  await ctx.pool(Object.entries(CINEMAS), 3, async ([cinemaId, name]) => {
    const id = cinemaId.replace('-buenos-aires', '');
    cinemas.push({ id, name, url: `https://cinepolis.com/ar?cinema=${cinemaId}` });
    const data = await gql(BILLBOARD_Q, {
      countryId: 'AR',
      cinemaId,
      timezone: 'America/Argentina/Buenos_Aires',
    });
    for (const sch of data.billboardByCinema.schedules || []) {
      const mv = byId.get(sch.movieId);
      const title = mv ? mv.name : sch.movieId;
      const listUrl = `https://cinepolis.com/ar/horarios?movie=${sch.movieId}&cinemas=${cinemaId}&selectedCinema=${cinemaId}`;
      for (const d of sch.dates || []) {
        for (const l of d.languages || []) {
          for (const st of l.showtimes || []) {
            const dt = String(st.datetime || '');
            // Con sessionId el sitio abre directo el mapa de butacas de esa función.
            const url = st.sessionId
              ? `https://cinepolis.com/ar/asientos?selectedCinema=${cinemaId}&sessionId=${st.sessionId}&movie=${sch.movieId}&cinemas=${cinemaId}`
              : listUrl;
            shows.push({
              cinemaId: id,
              title,
              date: dt.slice(0, 10),
              time: dt.slice(11, 16),
              format: `${(mv && mv.formats && mv.formats[0]) || ''} ${title}`,
              lang: l.displayLanguage || l.language,
              url,
            });
          }
        }
      }
    }
  });

  return { cinemas, shows, movies };
}
