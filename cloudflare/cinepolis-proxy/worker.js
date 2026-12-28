// Intermediario para la API de Cinépolis. Los pedidos que salen de la red de
// Cloudflare no son bloqueados por su propia protección anti-bots.
// No es un proxy abierto: solo acepta POST con la clave correcta y siempre
// reenvía a la misma URL fija.

const TARGET = 'https://api-g.cinepolis.com/v2/billboards/graphql';
// Clave pública que usa el sitio web de Cinépolis en el navegador.
const API_KEY = 'lQM6Mkvri1iHksKKCfpAiwGXq0YUZA7Nn6XAXRPr4i13LwXo';
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
    }
    const key = request.headers.get('x-erizo-key') || '';
    if (!env.ERIZO_KEY || !safeEqual(key, env.ERIZO_KEY)) {
      return new Response('Unauthorized', { status: 401 });
    }

    const upstream = await fetch(TARGET, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-apikey': API_KEY,
        'country-id': 'AR',
        language: 'ES',
        origin: 'https://cinepolis.com',
        referer: 'https://cinepolis.com/',
        'user-agent': UA,
      },
      body: request.body,
    });

    return new Response(upstream.body, {
      status: upstream.status,
      headers: { 'content-type': upstream.headers.get('content-type') || 'application/json' },
    });
  },
};
