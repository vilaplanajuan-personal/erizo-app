# Erizo

Erizo junta todos los horarios de las cadenas grandes de Buenos Aires (CABA y GBA) en una sola página, con link directo a la compra.

- **Cadenas:** Cinemark Hoyts (16 complejos), Cinépolis (6), Showcase (5), Atlas (7) y Multiplex (4).
- **Filtros:** día, zona (CABA / Norte / Oeste / Sur), cadena, idioma, formato (2D, 3D, premium) y horario.
- **Compartible:** los filtros y la película abierta quedan en la URL. El botón *Compartir* manda el link por WhatsApp.
- **Se actualiza sola** cada 30 minutos de 10 a 23 h con GitHub Actions y se publica gratis en GitHub Pages (con el repo público, los minutos de Actions no se cobran).

## Cómo publicarla (una sola vez, unos 5 minutos)

1. Creá un repo nuevo en GitHub (por ejemplo `erizo`) y subí esta carpeta tal cual.
2. En el repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Andá a **Actions → Actualizar Erizo → Run workflow** para la primera corrida.
4. Cuando termine (unos 2 minutos), la página queda en `https://TU-USUARIO.github.io/erizo/`.

Después corre sola cada 30 minutos entre las 10 y las 23 h, y una vez a las 6 h para cargar el día. Para cambiar la frecuencia, editá las líneas `cron` en `.github/workflows/erizo.yml` (el mínimo que acepta GitHub es cada 5 minutos, y las corridas pueden atrasarse cuando hay mucha carga). Por eso hay un despertador de respaldo (ver «Despertador externo» más abajo).

## Días con cartelera parcial

Erizo muestra hoy y los 6 días siguientes. Los cines publican la programación con pocos días de anticipación (los estrenos son los jueves) y en feriados algunos cierran, así que los días más lejanos suelen venir incompletos. Si en un día una cadena no tiene funciones, o tiene menos del 40 % de las de su mejor día de la semana, ese día aparece marcado como **Parcial** y arriba de la lista se explica qué cadenas faltan y por qué. Las funciones de trasnoche (00:00 a 04:59) se muestran al final del día anterior, con la etiqueta "Trasnoche".

## Si un sitio cambia y el scraper se rompe

Erizo nunca reemplaza horarios buenos por una lista vacía:

- **Si falla una cadena entera** (el sitio no responde o no devuelve nada), se reusan todos sus datos de la corrida anterior y aparece con un punto rojo en el pie de página.
- **Si falla un solo cine** (tenía funciones y ahora vuelve vacío), se conservan sus funciones anteriores que sigan vigentes. En la app el cine aparece con la etiqueta "Sin datos nuevos".
- **Si una cadena trae mucho menos que antes** (menos del 30 % de las funciones para los mismos días), se avisa aunque no esté vacía, porque suele ser señal de que el sitio cambió.
- **Si falla una página suelta** (un cine o una película), se sigue con el resto en lugar de cortar toda la cadena.

**Cómo te enterás:** el workflow abre un issue en el repo llamado *"Erizo: el scraper necesita revisión"* con el detalle, y GitHub te manda un mail. Si el problema sigue, no repite el aviso en cada corrida: solo comenta en el mismo issue cuando cambia qué está fallando. Cuando todo vuelve a andar, lo cierra solo. El detalle de cada corrida queda en `status/alerts.json` y en el resumen de la corrida en Actions.

Los datos conservados se van solos: solo se guardan funciones de hoy en adelante, así que si un cine cerró de verdad, desaparece de Erizo en un par de días.

## Afiches

Cada corrida descarga el afiche de cada película y lo sirve desde la propia web (`public/posters/`). Para que no falte ninguno, prueba en orden:

1. El afiche de cada cadena que da esa película, empezando por la de mejor resolución (Cinépolis, Multiplex, Cinemark, Showcase, Atlas).
2. Variantes de esas imágenes (por ejemplo, el original en vez de la miniatura).
3. El afiche que ya estaba publicado en la corrida anterior.

Solo acepta archivos que realmente sean imágenes (JPG, PNG, WebP o AVIF). Si ninguno funciona, la película se muestra con sus iniciales y se abre un aviso en el issue de alertas con el nombre de la película.

## Cinépolis y Cloudflare

La API de Cinépolis está detrás de Cloudflare, que a veces rechaza los pedidos que llegan desde las computadoras de GitHub (error 403). El scraper manda los mismos encabezados que un navegador y, si igual lo bloquean, el aviso lo dice explícitamente ("Cloudflare bloqueó el pedido"). En ese caso Erizo sigue funcionando con las otras cadenas y con los últimos datos de Cinépolis que haya conseguido.

Para evitar el bloqueo hay un Cloudflare Worker opcional (`cloudflare/cinepolis-proxy/`) que hace de intermediario: el scraper le manda las consultas y el Worker las reenvía a la API de Cinépolis desde la red de Cloudflare. Solo acepta POST con la clave correcta y siempre reenvía a la misma URL, así que no es un proxy abierto. Si el Worker falla, el scraper prueba ir directo; si no están configuradas las variables, va directo como siempre.

**Publicarlo** (desde `cloudflare/cinepolis-proxy/`, con cuenta gratis de Cloudflare):

```bash
npx wrangler login
npx wrangler deploy
openssl rand -hex 24                 # generar la clave
npx wrangler secret put ERIZO_KEY    # pegar la clave
```

**Secrets en GitHub** (Settings → Secrets and variables → Actions):

- `CINEPOLIS_PROXY_URL`: la URL `*.workers.dev` del Worker.
- `CINEPOLIS_PROXY_KEY`: la misma clave que `ERIZO_KEY`.

## Despertador externo

Los cron de GitHub Actions son de mejor esfuerzo: con mucha carga GitHub los demora o directamente los saltea (un día corrieron 4 de unas 29 veces y la cartelera quedó con horas de atraso). Para no depender de eso hay un Cloudflare Worker (`cloudflare/scheduler/`) con su propio cron, mucho más puntual, que cada 30 minutos le pide a GitHub que lance el workflow "Actualizar Erizo" (el mismo botón "Run workflow"). El cron de GitHub sigue activo como respaldo.

**Publicarlo** (desde `cloudflare/scheduler/`, con cuenta gratis de Cloudflare):

1. En GitHub, creá un *fine-grained token* (Settings → Developer settings) solo para este repo, con el permiso **Actions: Read and write** y una fecha de vencimiento.
2. `npx wrangler deploy`
3. `npx wrangler secret put GITHUB_TOKEN` y pegá el token.

**Comprobarlo:** en la pestaña Actions tiene que aparecer una corrida con evento `workflow_dispatch` en cada minuto 7 y 37 (UTC). Para probarlo a mano, `npx wrangler secret put TEST_KEY` y abrí `https://erizo-scheduler.<tu-cuenta>.workers.dev/?key=<esa clave>`.

**Ojo con el vencimiento del token:** si vence o se revoca, el despertador falla sin avisar y volvemos al cron de GitHub. Anotá la fecha y renovalo (`wrangler secret put GITHUB_TOKEN` de nuevo).

## Correrlo en tu compu

```bash
node scraper/index.mjs          # escribe public/data.json (Node 20 o más nuevo, sin dependencias)
cd public && python3 -m http.server 8000   # abrí http://localhost:8000
```

## Cómo funciona

| Cadena | De dónde salen los datos | Link de compra |
|---|---|---|
| Cinemark Hoyts | API JSON del sitio (`bff.cinemark.com.ar`), incluye butacas libres | Película en ese cine, día, formato e idioma (el sitio no acepta links a una función ya elegida) |
| Cinépolis | API GraphQL del sitio (`api-g.cinepolis.com`) | Función preseleccionada (mapa de butacas) |
| Showcase | HTML de la cartelera por complejo | Directo a la función (el sitio pide iniciar sesión antes de comprar) |
| Atlas | HTML de la cartelera por complejo | Directo al carrito de la función |
| Multiplex | Endpoints JSON del sitio | Directo al carrito de la función |

- `scraper/sources/*.mjs`: un archivo por cadena. Si un sitio cambia, se arregla solo ese archivo.
- `scraper/cinemas.mjs`: zona y dirección de cada complejo. Un cine nuevo aparece igual, en la zona "Otros", hasta que lo agregues ahí.
- `scraper/normalize.mjs`: unifica títulos ("AVENGERS:DOOMSDAY", "Avengers: doomsday"…), formatos e idiomas.
- `public/`: la web (HTML, CSS y JS sin frameworks) más `data.json`.

## Para tener en cuenta

- Estos sitios no tienen una API pública oficial. Si cambian su web, el scraper de esa cadena puede dejar de andar hasta que se ajuste.
- Algunos sitios (Cinépolis y Multiplex usan Cloudflare) podrían bloquear los servidores de GitHub. Si una cadena aparece siempre en rojo, esa es la causa más probable.
- Los horarios pueden cambiar: la confirmación final siempre es la página de compra del cine.
