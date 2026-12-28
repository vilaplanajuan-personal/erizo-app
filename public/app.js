/* Erizo — front estático. Lee data.json (lo genera el scraper). */
(() => {
  'use strict';

  const TZ = 'America/Argentina/Buenos_Aires';
  const ZONE_ORDER = ['CABA', 'Norte', 'Oeste', 'Sur', 'Otros'];
  const LANG_LABEL = { SUB: 'Sub', CAST: 'Cast' };
  const LANG_LONG = { SUB: 'Subtitulada', CAST: 'Castellano' };
  // Marcas propias (monogramas), no son los logos oficiales de cada cadena.
  const CHAINS = {
    Cinemark: { abbr: 'CK', color: '#e4002b' },
    'Cinépolis': { abbr: 'CP', color: '#1f6fd6' },
    Showcase: { abbr: 'SC', color: '#7b4fd6' },
    Atlas: { abbr: 'AT', color: '#0f9e94' },
    Multiplex: { abbr: 'MX', color: '#e09b12' },
  };
  const LOW_SEATS = 20;
  const FEW_SHOWS = 3;
  const FROM_OPTS = [
    ['', 'Todo el día'],
    ['17', 'Desde 17 h'],
    ['19', 'Desde 19 h'],
    ['21', 'Desde 21 h'],
  ];
  const FMT_OPTS = [
    ['', 'Todos'],
    ['2D', '2D'],
    ['3D', '3D'],
    ['premium', 'Premium (IMAX, 4D, XD…)'],
  ];

  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Las funciones de trasnoche (00:00–04:59) van al final del día.
  const isLate = (t) => parseInt(t, 10) < 5;
  const tkey = (t) => (isLate(t) ? '2' : '1') + t;
  const byKey = (a, b) => tkey(a).localeCompare(tkey(b));

  let DATA = null;
  const state = {
    day: '',
    q: '',
    zones: new Set(),
    chains: new Set(),
    lang: '',
    fmt: '',
    from: '',
    view: 'movies',
    open: new Set(),
    tabs: {},
    chainTab: {},
    cinQ: {},
  };

  // ---------- tiempo en Buenos Aires ----------
  function nowAR() {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date())
        .map((x) => [x.type, x.value]),
    );
    return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
  }
  const WD = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  function dayLabel(iso, today) {
    const d = new Date(iso + 'T12:00:00Z');
    const t = new Date(today + 'T12:00:00Z');
    const diff = Math.round((d - t) / 864e5);
    const name = diff === 0 ? 'Hoy' : diff === 1 ? 'Mañana' : WD[d.getUTCDay()];
    return { name, sub: `${d.getUTCDate()}/${d.getUTCMonth() + 1}` };
  }
  function ago(iso) {
    const mins = Math.round((Date.now() - new Date(iso)) / 60000);
    if (mins < 2) return 'recién';
    if (mins < 60) return `hace ${mins} min`;
    const h = Math.round(mins / 60);
    if (h < 24) return `hace ${h} h`;
    return `hace ${Math.round(h / 24)} d`;
  }

  // ---------- estado en la URL (para compartir) ----------
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    state.day = p.get('d') || '';
    state.q = p.get('q') || '';
    state.zones = new Set((p.get('z') || '').split(',').filter(Boolean));
    state.chains = new Set((p.get('c') || '').split(',').filter(Boolean));
    state.lang = p.get('l') || '';
    state.fmt = p.get('f') || '';
    state.from = p.get('h') || '';
    state.view = p.get('v') === 'cinemas' ? 'cinemas' : 'movies';
    state.open = new Set((p.get('m') || '').split(',').filter(Boolean));
    if (!location.hash) {
      try {
        const saved = JSON.parse(localStorage.getItem('erizo-prefs') || '{}');
        if (saved.z) state.zones = new Set(saved.z);
        if (saved.c) state.chains = new Set(saved.c);
        if (saved.l) state.lang = saved.l;
      } catch { /* storage no disponible */ }
    }
  }
  function writeHash() {
    const p = new URLSearchParams();
    if (state.day && state.day !== DATA.today) p.set('d', state.day);
    if (state.q) p.set('q', state.q);
    if (state.zones.size) p.set('z', [...state.zones].join(','));
    if (state.chains.size) p.set('c', [...state.chains].join(','));
    if (state.lang) p.set('l', state.lang);
    if (state.fmt) p.set('f', state.fmt);
    if (state.from) p.set('h', state.from);
    if (state.view !== 'movies') p.set('v', state.view);
    if (state.open.size) p.set('m', [...state.open].join(','));
    const h = p.toString();
    try {
      history.replaceState(null, '', h ? '#' + h : location.pathname + location.search);
    } catch { /* algunos visores no permiten cambiar la URL */ }
    try {
      localStorage.setItem('erizo-prefs', JSON.stringify({ z: [...state.zones], c: [...state.chains], l: state.lang }));
    } catch { /* storage no disponible */ }
  }

  // ---------- filtrado ----------
  function isPremium(f) {
    return f.tags.length > 0;
  }
  function filtered() {
    const now = nowAR();
    const q = norm(state.q).trim();
    const out = [];
    for (const s of DATA.shows) {
      const [m, c, date, time, f, lang] = s;
      if (date !== state.day) continue;
      if (date === now.date && !isLate(time) && time < now.hm) continue;
      // Después de medianoche, "hoy" sigue mostrando la trasnoche de ayer.
      if (state.from && time < state.from.padStart(2, '0') + ':00' && parseInt(time, 10) >= 5) continue;
      const cin = DATA.cinemas[c];
      if (state.zones.size && !state.zones.has(cin.zone)) continue;
      if (state.chains.size && !state.chains.has(cin.chain)) continue;
      if (state.lang && lang !== state.lang) continue;
      const fm = DATA.formats[f];
      if (state.fmt === '2D' && fm.dim !== '2D') continue;
      if (state.fmt === '3D' && fm.dim !== '3D') continue;
      if (state.fmt === 'premium' && !isPremium(fm)) continue;
      if (q && !DATA.movies[m]._q.includes(q) && !cin._q.includes(q)) continue;
      out.push(s);
    }
    return out;
  }

  // ---------- render: cabecera ----------
  function renderDays() {
    const today = nowAR().date;
    const withShows = new Set(DATA.shows.map((s) => s[2]));
    // Mostramos siempre los 7 días, aunque alguno todavía no tenga horarios.
    const days = DATA.days.filter((d) => d >= today);
    if (!days.includes(state.day)) state.day = days[0] || today;
    $('#days').innerHTML = days
      .map((d) => {
        const l = dayLabel(d, today);
        const empty = !withShows.has(d);
        const partial = !empty && DATA.coverage && DATA.coverage[d];
        const flag = empty ? 'Sin horarios' : partial ? 'Parcial' : '';
        // En pantallas angostas: nombre corto ("Jue") y la etiqueta como punto.
        const short = l.name === 'Hoy' ? 'Hoy' : WD[new Date(d + 'T12:00:00Z').getUTCDay()];
        const flagShort = empty ? 'Sin datos' : 'Parcial';
        return `<button class="day${empty ? ' no-shows' : partial ? ' partial' : ''}" data-day="${d}" aria-pressed="${d === state.day}" aria-label="${l.name} ${l.sub}${flag ? ', ' + flag.toLowerCase() : ''}"><b><span class="full">${l.name}</span><span class="short">${short}</span></b><small>${l.sub.split('/')[0]}<span class="full">/${l.sub.split('/')[1]}</span></small>${flag ? `<i class="day-flag"><span class="full">${flag}</span><span class="short">${flagShort}</span></i>` : ''}</button>`;
      })
      .join('');
  }

  function activeFilterCount() {
    return state.chains.size + (state.fmt ? 1 : 0) + (state.from ? 1 : 0);
  }

  function hasFilters() {
    return state.zones.size > 0 || state.chains.size > 0 || !!state.lang || !!state.fmt || !!state.from;
  }
  function clearFilters() {
    state.zones.clear();
    state.chains.clear();
    state.fmt = state.from = state.lang = '';
  }

  function renderFilters() {
    const n = activeFilterCount();
    const zones = ZONE_ORDER.filter((z) => DATA.cinemas.some((c) => c.zone === z));
    $('#filters').innerHTML = [
      `<button class="chip" data-act="sheet" aria-pressed="${n > 0}"><svg viewBox="0 0 24 24"><path d="M3 5h18v2H3zm4 6h10v2H7zm3 6h4v2h-4z"/></svg>Filtros${n ? `<span class="n">${n}</span>` : ''}</button>`,
      ...zones.map((z) => `<button class="chip" data-zone="${z}" aria-pressed="${state.zones.has(z)}">${z === 'CABA' ? 'CABA' : 'Zona ' + z}</button>`),
      `<button class="chip" data-lang="SUB" aria-pressed="${state.lang === 'SUB'}">Subtitulada</button>`,
      `<button class="chip" data-lang="CAST" aria-pressed="${state.lang === 'CAST'}">Castellano</button>`,
      hasFilters() ? `<button class="chip clear" data-act="clear" aria-label="Limpiar todos los filtros"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4Z"/></svg>Limpiar</button>` : '',
    ].join('');
  }

  function renderSheet() {
    const chains = [...new Set(DATA.cinemas.map((c) => c.chain))];
    const opt = (attr, val, label, on) => `<button class="chip" ${attr}="${esc(val)}" aria-pressed="${on}">${esc(label)}</button>`;
    $('#sheet-body').innerHTML = `
      <div class="group"><h3>Cadena</h3><div class="opts">${chains.map((c) => opt('data-chain', c, c, state.chains.has(c))).join('')}</div></div>
      <div class="group"><h3>Formato</h3><div class="opts">${FMT_OPTS.map(([v, l]) => opt('data-fmt', v, l, state.fmt === v)).join('')}</div></div>
      <div class="group"><h3>Horario</h3><div class="opts">${FROM_OPTS.map(([v, l]) => opt('data-from', v, l, state.from === v)).join('')}</div></div>
      <div class="group"><h3>Idioma</h3><div class="opts">${[['', 'Todos'], ['SUB', 'Subtitulada'], ['CAST', 'Castellano']].map(([v, l]) => opt('data-lang', v, l, state.lang === v)).join('')}</div></div>`;
  }

  // ---------- render: listas ----------
  const shortName = (cin) => cin.name.replace(cin.chain + ' ', '');
  function chainMark(chain) {
    const c = CHAINS[chain] || { abbr: chain.slice(0, 2).toUpperCase(), color: '#555' };
    return `<span class="mark" style="--c:${c.color}" title="${esc(chain)}" aria-hidden="true">${esc(c.abbr)}</span>`;
  }
  function whereText(cin) {
    const area = norm(cin.area) === norm(shortName(cin)) ? '' : cin.area;
    const zone = cin.zone === 'CABA' ? 'CABA' : cin.zone === 'Otros' ? '' : 'Zona ' + cin.zone;
    return [area, zone].filter(Boolean).join(' · ');
  }
  // Cines cuyos horarios vienen de una corrida anterior (el sitio falló).
  function staleTag(cin) {
    if (!cin.stale) return '';
    const a = cin.stale === 'desconocida' || cin.stale === true ? '' : ago(cin.stale);
    const when = a && a !== 'recién' ? ` (${a})` : '';
    return `<em class="tag stale" title="El sitio del cine no respondió bien; se muestran los últimos horarios conocidos. Confirmá en la página de compra.">Sin datos nuevos${esc(when)}</em>`;
  }
  // Aclaración de butacas debajo del encabezado de cada cine.
  function seatNote(cin, list) {
    const hasSeats = list.some((s) => s[7] != null);
    if (hasSeats) {
      const when = cin.stale && cin.stale !== 'desconocida' ? ago(cin.stale) : ago(DATA.updatedAt);
      return `<p class="seat-note"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Zm1 5h-2v6l5 3 1-1.7-4-2.4V7Z"/></svg><span>Las butacas (“Pocas butacas”, “Agotada”) son las que mostraba el sitio de ${esc(cin.chain)} en la última actualización (${esc(when)}). Pueden haber cambiado: confirmalas al comprar.</span></p>`;
    }
    return `<p class="seat-note"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Zm1 8h-2v7h2v-7Zm0-3h-2v2h2V7Z"/></svg><span>${esc(cin.chain)} no publica las butacas disponibles. Para verlas, tocá un horario o <a href="${esc(cin.url)}" target="_blank" rel="noopener">entrá a la página del cine</a>.</span></p>`;
  }
  const byTime = (a, b) => tkey(a[3]).localeCompare(tkey(b[3]));
  const zoneSort = (a, b) => {
    const A = DATA.cinemas[a], B = DATA.cinemas[b];
    return ZONE_ORDER.indexOf(A.zone) - ZONE_ORDER.indexOf(B.zone) || A.name.localeCompare(B.name);
  };

  function timeChip(s) {
    const [, , , time, , , url, seats, soldOut] = s;
    const out = soldOut || seats === 0;
    const low = !out && seats != null && seats <= LOW_SEATS;
    const tag = out ? '<em class="tag out">Agotada</em>' : low ? '<em class="tag low">Pocas butacas</em>' : isLate(time) ? '<em class="tag late">Trasnoche</em>' : '';
    const title = out ? 'Agotada' : seats != null ? `${seats} butacas libres` : 'Ir a comprar';
    return `<a class="time${out ? ' is-out' : ''}" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(title)}"><b>${time}</b>${tag}</a>`;
  }

  // Funciones agrupadas por formato e idioma: "2D · Subtitulada  20:30 21:10 …"
  function groupedTimes(list) {
    const groups = new Map();
    for (const s of list.slice().sort(byTime)) {
      const fm = DATA.formats[s[4]];
      const key = `${fm.label}|${s[5]}`;
      if (!groups.has(key)) groups.set(key, { fm, lang: s[5], shows: [] });
      groups.get(key).shows.push(s);
    }
    return [...groups.values()]
      .sort((a, b) => a.fm.tags.length - b.fm.tags.length || a.fm.label.localeCompare(b.fm.label) || a.lang.localeCompare(b.lang))
      .map(
        (g) => `<div class="grp"><p class="grp-label"><span class="fmt${g.fm.tags.length ? ' premium' : ''}">${esc(g.fm.label)}</span>${esc(LANG_LONG[g.lang] || g.lang)}</p><div class="times">${g.shows.map(timeChip).join('')}</div></div>`,
      )
      .join('');
  }

  // Pestañas horizontales. items: [{id, label, sub, mark, group}]
  function tabStrip(key, items, selected, variant = '') {
    let lastGroup = null;
    const html = items
      .map((it) => {
        const sep = it.group && it.group !== lastGroup ? `<span class="tab-sep" data-group="${esc(it.group)}">${esc(it.group)}</span>` : '';
        lastGroup = it.group;
        const on = it.id === selected;
        return `${sep}<button class="tab" role="tab" aria-selected="${on}" data-tab="${esc(key)}" data-tab-id="${esc(it.id)}"${it.q ? ` data-q="${esc(it.q)}"` : ''}>${it.mark || ''}<span class="tab-txt"><b>${esc(it.label)}</b><small>${esc(it.sub)}</small></span></button>`;
      })
      .join('');
    return `<div class="tabs${variant ? ' ' + variant : ''}" role="tablist" data-strip="${esc(key)}">${html}</div>`;
  }

  const chevron = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.5 5.5 9l1.4-1.4 5.1 5.1 5.1-5.1L18.5 9z"/></svg>';
  const shareIcon = '<svg viewBox="0 0 24 24"><path d="M18 16a3 3 0 0 0-2.4 1.2l-6.7-3.4a3 3 0 0 0 0-1.6l6.7-3.4A3 3 0 1 0 15 7l-6.7 3.4a3 3 0 1 0 0 3.2L15 17a3 3 0 1 0 3-1Z"/></svg>';
  const extIcon = '<svg viewBox="0 0 24 24"><path d="M14 3h7v7h-2V6.4l-9.3 9.3-1.4-1.4L17.6 5H14V3ZM5 5h6v2H5v12h12v-6h2v8H3V5h2Z"/></svg>';

  function posterHTML(mv, cls = 'poster') {
    const initials = esc(mv.title.split(/\s+/).slice(0, 2).map((w) => w[0]).join(''));
    if (!mv.poster) return `<div class="${cls} ph" aria-hidden="true">${initials}</div>`;
    return `<img class="${cls}" src="${esc(mv.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'${cls} ph',textContent:'${initials}'}))" />`;
  }

  function groupBy(list, idx) {
    const m = new Map();
    for (const s of list) {
      if (!m.has(s[idx])) m.set(s[idx], []);
      m.get(s[idx]).push(s);
    }
    return m;
  }

  function renderMovies(shows) {
    const items = [...groupBy(shows, 0).entries()].sort((a, b) => b[1].length - a[1].length);
    $('#count').textContent = `${items.length} películas · ${shows.length} funciones`;
    if (!items.length) return emptyHTML();
    return items
      .map(([mi, list]) => {
        const mv = DATA.movies[mi];
        const open = state.open.has(mv.id);
        const byCin = groupBy(list, 1);
        const nextTimes = [...new Set(list.map((s) => s[3]))].sort(byKey).slice(0, 6);
        const meta = [mv.runtime ? `${mv.runtime} min` : '', mv.rating, mv.genre].filter(Boolean).join(' · ');
        const few = list.length <= FEW_SHOWS ? '<em class="tag low">Pocas funciones</em>' : '';
        let body = '';
        if (open) {
          const cinOrder = [...byCin.keys()].sort(zoneSort);
          // Nivel 1: cadenas (las que tienen más funciones primero).
          const chainCount = new Map();
          for (const ci of cinOrder) {
            const ch = DATA.cinemas[ci].chain;
            chainCount.set(ch, (chainCount.get(ch) || 0) + byCin.get(ci).length);
          }
          const chains = [...chainCount.keys()].sort((a, b) => chainCount.get(b) - chainCount.get(a));
          let chain = state.chainTab[mv.id];
          if (!chains.includes(chain)) chain = chains[0];
          // Nivel 2: cines de esa cadena.
          const inChain = cinOrder.filter((ci) => DATA.cinemas[ci].chain === chain);
          let sel = state.tabs[mv.id];
          if (!inChain.some((ci) => DATA.cinemas[ci].id === sel)) sel = DATA.cinemas[inChain[0]].id;
          const chainTabs = chains.map((ch) => {
            const n = cinOrder.filter((ci) => DATA.cinemas[ci].chain === ch).length;
            return { id: ch, label: ch, sub: `${n} ${n === 1 ? 'cine' : 'cines'} · ${chainCount.get(ch)} func.`, mark: chainMark(ch) };
          });
          const tabs = inChain.map((ci) => {
            const c = DATA.cinemas[ci];
            const l = byCin.get(ci);
            return { id: c.id, label: shortName(c), sub: `desde ${l.map((s) => s[3]).sort(byKey)[0]}`, group: c.zone === 'CABA' ? 'CABA' : c.zone, q: norm(`${shortName(c)} ${c.area} ${c.zone}`) };
          });
          const ci = cinOrder.find((i) => DATA.cinemas[i].id === sel);
          const cin = DATA.cinemas[ci];
          body = `<div class="card-body">
            ${mv.synopsis ? `<p class="synopsis">${esc(mv.synopsis)}</p>` : ''}
            <div class="card-actions"><button class="ghost" data-share="${esc(mv.id)}">${shareIcon}Compartir</button><span class="hint">${byCin.size} ${byCin.size === 1 ? 'cine' : 'cines'}</span></div>
            ${tabStrip(mv.id + '::chain', chainTabs, chain)}
            ${inChain.length > 3 ? `<label class="cin-search"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 3a7.5 7.5 0 0 1 5.9 12.1l4.2 4.2-1.4 1.4-4.2-4.2A7.5 7.5 0 1 1 10.5 3Zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z"/></svg><input type="search" data-cin-search="${esc(mv.id)}" value="${esc(state.cinQ[mv.id] || '')}" placeholder="Buscar cine o barrio en ${esc(chain)}" autocomplete="off" enterkeyhint="go" /></label>` : ''}
            ${tabStrip(mv.id, tabs, sel, 'sub')}
            <p class="cin-empty" data-cin-empty="${esc(mv.id)}" hidden>Ningún cine de ${esc(chain)} coincide.</p>
            <div class="panel" role="tabpanel">
              <div class="panel-head">
                <div>${chainMark(cin.chain)}<b>${esc(cin.chain)} ${esc(shortName(cin))}</b><small>${esc(whereText(cin))} ${staleTag(cin)}</small></div>
                <a class="ext" href="${esc(cin.url)}" target="_blank" rel="noopener">Ver cine ${extIcon}</a>
              </div>
              ${seatNote(cin, byCin.get(ci))}
              ${groupedTimes(byCin.get(ci))}
            </div>
          </div>`;
        }
        return `<article class="card" ${open ? 'open' : ''}>
          <button class="card-head" data-toggle="${esc(mv.id)}" aria-expanded="${open}">
            ${posterHTML(mv)}
            <div>
              <h2>${esc(mv.title)}</h2>
              <p class="meta">${esc(meta)}</p>
              <p class="meta">${list.length} funciones en ${byCin.size} ${byCin.size === 1 ? 'cine' : 'cines'} ${few}</p>
              <div class="next">${nextTimes.map((t) => `<span>${t}</span>`).join('')}</div>
            </div>
            ${chevron}
          </button>${body}
        </article>`;
      })
      .join('');
  }

  function renderCinemas(shows) {
    const items = [...groupBy(shows, 1).entries()].sort((a, b) => zoneSort(a[0], b[0]));
    $('#count').textContent = `${items.length} cines · ${shows.length} funciones`;
    if (!items.length) return emptyHTML();
    let lastZone = null;
    return items
      .map(([ci, list]) => {
        const cin = DATA.cinemas[ci];
        const key = 'c-' + cin.id;
        const open = state.open.has(key);
        const byMovie = groupBy(list, 0);
        const zoneHead = cin.zone !== lastZone ? `<h3 class="zone-head">${cin.zone === 'CABA' ? 'CABA' : 'Zona ' + esc(cin.zone)}</h3>` : '';
        lastZone = cin.zone;
        let body = '';
        if (open) {
          const order = [...byMovie.keys()].sort((a, b) => byMovie.get(b).length - byMovie.get(a).length);
          let sel = state.tabs[key];
          if (!order.some((mi) => DATA.movies[mi].id === sel)) sel = DATA.movies[order[0]].id;
          const tabs = order.map((mi) => {
            const l = byMovie.get(mi);
            return { id: DATA.movies[mi].id, label: DATA.movies[mi].title, sub: `${l.length} · desde ${l.map((s) => s[3]).sort(byKey)[0]}`, mark: posterHTML(DATA.movies[mi], 'tab-poster') };
          });
          const mi = order.find((i) => DATA.movies[i].id === sel);
          const mv = DATA.movies[mi];
          body = `<div class="card-body">
            ${cin.address ? `<p class="synopsis">${esc(cin.address)}</p>` : ''}
            ${tabStrip(key, tabs, sel)}
            <div class="panel" role="tabpanel">
              <div class="panel-head"><div class="nomark"><b>${esc(mv.title)}</b><small>${esc([mv.runtime ? mv.runtime + ' min' : '', mv.rating].filter(Boolean).join(' · '))}</small></div>
              <a class="ext" href="${esc(cin.url)}" target="_blank" rel="noopener">Ver cine ${extIcon}</a></div>
              ${seatNote(cin, byMovie.get(mi))}
              ${groupedTimes(byMovie.get(mi))}
            </div>
          </div>`;
        }
        const nextTimes = [...new Set(list.map((s) => s[3]))].sort(byKey).slice(0, 6);
        return `${zoneHead}<article class="card" ${open ? 'open' : ''}>
          <button class="card-head cin-card" data-toggle="${esc(key)}" aria-expanded="${open}">
            ${chainMark(cin.chain)}
            <div>
              <h2>${esc(shortName(cin))} <span class="chain-name">${esc(cin.chain)}</span></h2>
              <p class="meta">${esc(whereText(cin))} ${staleTag(cin)}</p>
              <p class="meta">${byMovie.size} películas · ${list.length} funciones</p>
              <div class="next">${nextTimes.map((t) => `<span>${t}</span>`).join('')}</div>
            </div>
            ${chevron}
          </button>${body}
        </article>`;
      })
      .join('');
  }

  // Aviso de día incompleto: qué cadenas faltan o vienen flojas, y por qué.
  const listJoin = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1]);
  function coverageHTML() {
    const l0 = dayLabel(state.day, nowAR().date);
    const dayName = l0.name === 'Mañana' ? 'mañana' : l0.name + ' ' + l0.sub;
    if (!DATA.shows.some((s) => s[2] === state.day)) {
      return `<div class="coverage" role="note">
        <b>Todavía no hay horarios para ${esc(dayName)}</b>
        <p>Ningún cine publicó funciones para este día todavía. Los cines cargan la programación con pocos días de anticipación (los estrenos son los jueves) y en feriados algunos cierran. Erizo se actualiza cada 30 minutos: cuando los publiquen, van a aparecer acá solos.</p>
      </div>`;
    }
    const cov = DATA.coverage && DATA.coverage[state.day];
    if (!cov) return '';
    const inFilter = (c) => !state.chains.size || state.chains.has(c);
    const missing = cov.missing.filter(inFilter);
    const low = cov.low.filter((x) => inFilter(x.chain));
    if (!missing.length && !low.length) return '';
    const lines = [];
    if (missing.length)
      lines.push(`${listJoin(missing)} ${missing.length === 1 ? 'todavía no publicó' : 'todavía no publicaron'} horarios para este día, o ese día no ${missing.length === 1 ? 'abre' : 'abren'}.`);
    for (const x of low) lines.push(`${x.chain} cargó menos funciones que de costumbre: ${x.n}, contra unas ${x.usual} en su mejor día de la semana.`);
    return `<div class="coverage" role="note">
      <b>Cartelera parcial para ${esc(dayName)}</b>
      <ul>${lines.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      <p>Los cines publican la programación con pocos días de anticipación (los estrenos son los jueves) y en feriados algunos cierran o abren menos salas. Erizo se actualiza cada 30 minutos, así que este día se va a completar solo cuando lo carguen.</p>
    </div>`;
  }

  function emptyHTML() {
    if (!DATA.shows.some((s) => s[2] === state.day)) return '';
    const today = nowAR();
    const late = state.day === today.date && today.hm > '23:30';
    return `<div class="empty"><b>${late ? 'Ya no quedan funciones hoy' : 'No hay funciones con estos filtros'}</b>${late ? 'Probá con mañana.' : 'Probá sacar algún filtro o cambiar de día.'}</div>`;
  }

  function renderFoot() {
    const s = DATA.sources || {};
    $('#foot').innerHTML = `
      <p>${Object.entries(s)
        .map(([k, v]) => `<span class="src ${v.ok ? '' : 'bad'}" title="${esc(v.ok ? `${v.shows} funciones` : `Falló: ${v.error || ''}${v.at ? ' · datos de ' + ago(v.at) : ''}`)}"><i></i>${esc(k)}</span>`)
        .join('')}</p>
      <p>Horarios tomados de los sitios oficiales de cada cadena. Pueden cambiar: confirmá en la página de compra.
      En Cinemark el link abre la película en ese cine, ese día y esa versión, y ahí tocás el horario: su sitio no permite abrir una función ya elegida. En el resto, el link abre esa función.
      Solo Cinemark publica butacas disponibles; se actualizan cada 30 minutos entre las 10 y las 23 h.</p>`;
  }

  function render() {
    renderDays();
    renderFilters();
    document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === state.view)));
    const shows = filtered();
    $('#list').innerHTML = coverageHTML() + (state.view === 'movies' ? renderMovies(shows) : renderCinemas(shows));
    Object.keys(state.cinQ).forEach(filterCinemaTabs);
    writeHash();
  }

  // ---------- interacción ----------
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), 2200);
  }

  async function share(movieId) {
    const mv = DATA.movies.find((m) => m.id === movieId);
    const p = new URLSearchParams(location.hash.slice(1));
    p.set('m', movieId);
    p.set('d', state.day);
    const url = location.origin + location.pathname + '#' + p.toString();
    const text = `${mv.title}: horarios en todos los cines (Erizo)`;
    if (navigator.share) {
      try {
        return await navigator.share({ title: mv.title, text, url });
      } catch (e) {
        if (e && e.name === 'AbortError') return; // la persona canceló
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copiado');
    } catch {
      toast('No se pudo copiar el link');
    }
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const d = t.dataset;
    const inSheet = !!t.closest('#sheet');
    if (d.day) state.day = d.day;
    else if (d.zone) state.zones.has(d.zone) ? state.zones.delete(d.zone) : state.zones.add(d.zone);
    else if (d.lang !== undefined) state.lang = state.lang === d.lang && !inSheet ? '' : d.lang;
    else if (d.chain) state.chains.has(d.chain) ? state.chains.delete(d.chain) : state.chains.add(d.chain);
    else if (d.fmt !== undefined) state.fmt = d.fmt;
    else if (d.from !== undefined) state.from = d.from;
    else if (d.view) {
      state.view = d.view;
    } else if (d.tab) {
      if (d.tab.endsWith('::chain')) {
        state.chainTab[d.tab.slice(0, -7)] = d.tabId;
        delete state.cinQ[d.tab.slice(0, -7)];
      }
      else state.tabs[d.tab] = d.tabId;
      const strip = t.closest('.tabs');
      const left = strip ? strip.scrollLeft : 0;
      render();
      const again = document.querySelector(`.tabs[data-strip="${CSS.escape(d.tab)}"]`);
      if (again) again.scrollLeft = left;
      return;
    } else if (d.toggle) {
      state.open.has(d.toggle) ? state.open.delete(d.toggle) : state.open.add(d.toggle);
    } else if (d.share) return share(d.share);
    else if (d.act === 'sheet') {
      renderSheet();
      $('#sheet').hidden = false;
      return;
    } else if (t.id === 'sheet-done') {
      $('#sheet').hidden = true;
    } else if (t.id === 'reset' || d.act === 'clear') {
      clearFilters();
    } else return;
    if (inSheet && t.id !== 'sheet-done') renderSheet();
    render();
  });
  $('#sheet').addEventListener('click', (e) => {
    if (e.target.id === 'sheet') $('#sheet').hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('#sheet').hidden = true;
  });
  // Filtra las subpestañas de cines sin volver a dibujar la tarjeta.
  function filterCinemaTabs(movieId) {
    const strip = document.querySelector(`.tabs.sub[data-strip="${CSS.escape(movieId)}"]`);
    if (!strip) return;
    const q = norm(state.cinQ[movieId] || '').trim();
    let visible = 0;
    const groupsShown = new Set();
    strip.querySelectorAll('.tab').forEach((t) => {
      const show = !q || (t.dataset.q || '').includes(q);
      t.hidden = !show;
      if (show) {
        visible++;
        let prev = t.previousElementSibling;
        while (prev && !prev.classList.contains('tab-sep')) prev = prev.previousElementSibling;
        if (prev) groupsShown.add(prev);
      }
    });
    strip.querySelectorAll('.tab-sep').forEach((sep) => (sep.hidden = !groupsShown.has(sep)));
    strip.scrollLeft = 0;
    const empty = document.querySelector(`[data-cin-empty="${CSS.escape(movieId)}"]`);
    if (empty) empty.hidden = visible > 0;
  }
  document.addEventListener('input', (e) => {
    const id = e.target.dataset && e.target.dataset.cinSearch;
    if (!id) return;
    state.cinQ[id] = e.target.value;
    filterCinemaTabs(id);
  });
  document.addEventListener('keydown', (e) => {
    const id = e.target.dataset && e.target.dataset.cinSearch;
    if (!id || e.key !== 'Enter') return;
    e.preventDefault();
    const first = document.querySelector(`.tabs.sub[data-strip="${CSS.escape(id)}"] .tab:not([hidden])`);
    if (first) first.click();
  });

  let qTimer;
  $('#q').addEventListener('input', (e) => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      state.q = e.target.value;
      render();
    }, 120);
  });

  // ---------- carga ----------
  async function load() {
    readHash();
    $('#q').value = state.q;
    try {
      const res = await fetch('data.json', { cache: 'no-cache' });
      DATA = await res.json();
    } catch (e) {
      $('#list').innerHTML = '<div class="empty"><b>No se pudo cargar la cartelera</b>Probá recargar en un rato.</div>';
      $('#updated').textContent = '';
      return;
    }
    DATA.today = nowAR().date;
    DATA.movies.forEach((m) => (m._q = norm(m.title + ' ' + (m.original || ''))));
    DATA.cinemas.forEach((c) => (c._q = norm(c.name + ' ' + c.area)));
    $('#updated').textContent = `Actualizado ${ago(DATA.updatedAt)}`;
    if (DATA.notice) $('.viewbar').insertAdjacentHTML('beforebegin', `<p class="notice">${esc(DATA.notice)}</p>`);
    renderFoot();
    render();
  }
  load();
})();
