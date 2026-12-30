// Despertador de Erizo. Los cron de GitHub Actions son de mejor esfuerzo: GitHub
// los demora o los saltea cuando está muy cargado. Este Worker corre con el
// cron de Cloudflare (mucho más puntual) y le pide a GitHub que lance el mismo
// workflow que ya usamos ("Actualizar Erizo"), como si apretaras "Run workflow".
// El cron de GitHub sigue activo como respaldo.

const REPO = 'vilaplanajuan-personal/erizo-app';
const WORKFLOW = 'erizo.yml';
const BRANCH = 'main';

async function dispatch(env) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'erizo-scheduler',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ref: BRANCH }),
  });
  // GitHub responde 204 sin cuerpo cuando acepta el pedido.
  if (res.status !== 204) throw new Error(`GitHub respondió ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

export default {
  // Lo llama el cron de wrangler.toml.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(dispatch(env));
  },
  // Para probarlo a mano: abrir la URL del Worker. No acepta nada más que eso y no devuelve datos.
  async fetch(request, env) {
    if (new URL(request.url).searchParams.get('key') !== env.TEST_KEY || !env.TEST_KEY) return new Response('No', { status: 404 });
    try {
      await dispatch(env);
      return new Response('Listo: workflow lanzado\n');
    } catch (e) {
      return new Response(String(e.message) + '\n', { status: 502 });
    }
  },
};
