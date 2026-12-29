/* Erizo — front estático. Lee data.json (lo genera el scraper). */
(() => {
  'use strict';

  const TZ = 'America/Argentina/Buenos_Aires';
  const ZONE_ORDER = ['CABA', 'Norte', 'Oeste', 'Sur', 'Otros'];
  const LANG_LONG = { SUB: 'Subtitulada', CAST: 'Castellano' };
  // Marcas propias (monogramas), no son los logos oficiales de cada cadena.
  // `ink` es el color del texto sobre cada fondo (contraste ≥ 4.5:1).
  const CHAINS = {
    Cinemark: { abbr: 'CK', color: '#e4002b', ink: '#ffffff' },
    'Cinépolis': { abbr: 'CP', color: '#1f6fd6', ink: '#ffffff' },
    Showcase: { abbr: 'SC', color: '#7b4fd6', ink: '#ffffff' },
    Atlas: { abbr: 'AT', color: '#0f9e94', ink: '#04201d' },
    Multiplex: { abbr: 'MX', color: '#e09b12', ink: '#1f1400' },
  };
  const LOW_SEATS = 20;
  const FEW_SHOWS = 3;
  const ROW_LIMIT = 8; // cines visibles por película antes de "ver el resto"
  const SOON_MIN = 15; // "Empieza pronto"
  const NOW_WINDOW = 90; // modo "Ahora": próximos 90 minutos
  const STALE_AFTER_MIN = 90; // más viejo que esto, avisamos
  const REFETCH_AFTER_MS = 5 * 60 * 1000;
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
  const LANG_OPTS = [
    ['', 'Todos'],
    ['SUB', 'Subtitulada'],
    ['CAST', 'Castellano'],
  ];

  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const slug = (s) => String(s).replace(/[^\w-]/g, '_');
  const toMin = (t) => {
    const [h, m] = t.split(':');
    return +h * 60 + +m;
  };
  // Las funciones de trasnoche (00:00–04:59) van al final del día.
  const isLate = (t) => parseInt(t, 10) < 5;
  const tkey = (t) => (isLate(t) ? '2' : '1') + t;
  const byKey = (a, b) => tkey(a).localeCompare(tkey(b));

  let DATA = null;
  let NOW = null;
  let lastFetch = 0;
  let lastShows = [];
  let pushNext = false;
  let sheetPopPending = false; // cerramos la hoja con history.back(): el popstate no debe releer la URL vieja
  let offline = false;
  const state = {
    day: '',
    q: '',
    zones: new Set(),
    chains: new Set(),
    lang: '',
    fmt: '',
    from: '',
    now: false,
    view: 'movies',
    open: new Set(),
    chainTab: {},
    cinQ: {},
    rowZone: {}, // película → zona filtrada en la lista de cines
    crowOpen: {}, // cine → película abierta dentro de su tarjeta (sin dato o '': todas cerradas)
    rowOpen: {}, // película → cine abierto (sin dato o -1: todos cerrados)
    moreRows: new Set(),
    restored: false, // los filtros vienen de la visita anterior (localStorage)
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
  NOW = nowAR();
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
    state.now = p.get('n') === '1';
    state.view = p.get('v') === 'cinemas' ? 'cinemas' : 'movies';
    state.open = new Set((p.get('m') || '').split(',').filter(Boolean).slice(0, 1));
    state.restored = false;
    if (!location.hash) {
      try {
        const saved = JSON.parse(localStorage.getItem('erizo-prefs') || '{}');
        if (saved.z) state.zones = new Set(saved.z);
        if (saved.c) state.chains = new Set(saved.c);
        if (saved.l) state.lang = saved.l;
        state.restored = state.zones.size > 0 || state.chains.size > 0 || !!state.lang;
      } catch { /* storage no disponible */ }
    }
  }
  function writeHash(push) {
    const p = new URLSearchParams();
    if (state.day && state.day !== NOW.date) p.set('d', state.day);
    if (state.q) p.set('q', state.q);
    if (state.zones.size) p.set('z', [...state.zones].join(','));
    if (state.chains.size) p.set('c', [...state.chains].join(','));
    if (state.lang) p.set('l', state.lang);
    if (state.fmt) p.set('f', state.fmt);
    if (state.from) p.set('h', state.from);
    if (state.now) p.set('n', '1');
    if (state.view !== 'movies') p.set('v', state.view);
    if (state.open.size) p.set('m', [...state.open].join(','));
    const h = p.toString();
    try {
      const url = h ? '#' + h : location.pathname + location.search;
      // Día y vista suman una entrada al historial (el botón Atrás las deshace); el resto la reemplaza.
      if (push && location.hash.slice(1) !== h) history.pushState(null, '', url);
      else history.replaceState(history.state, '', url);
    } catch { /* algunos visores no permiten cambiar la URL */ }
  }
  // Solo cuando la persona cambia un filtro: abrir un link compartido no pisa sus preferencias.
  function savePrefs() {
    try {
      localStorage.setItem('erizo-prefs', JSON.stringify({ z: [...state.zones], c: [...state.chains], l: state.lang }));
    } catch { /* storage no disponible */ }
  }

  // ---------- filtrado ----------
  function isPremium(f) {
    return f.tags.length > 0;
  }
  // `o` pisa campos del estado: sirve para contar "qué pasaría si…" sin tocarlo.
  function filtered(o = {}) {
    const S = { ...state, ...o };
    const now = NOW;
    const nowMin = toMin(now.hm);
    const q = norm(S.q).trim();
    const out = [];
    for (const s of DATA.shows) {
      const [m, c, date, time, f, lang] = s;
      if (date !== S.day) continue;
      // Hoy: se descarta lo que ya empezó (las trasnoches cuentan recién pasada la medianoche).
      if (date === now.date && time < now.hm && (!isLate(time) || nowMin < 300)) continue;
      if (S.now && date === now.date) {
        let t = toMin(time);
        if (isLate(time) && nowMin >= 300) t += 1440;
        if (t < nowMin || t > nowMin + NOW_WINDOW) continue;
      }
      // "Desde N h" no corta las trasnoches (00:00–04:59).
      if (S.from && time < S.from.padStart(2, '0') + ':00' && parseInt(time, 10) >= 5) continue;
      const cin = DATA.cinemas[c];
      if (S.zones.size && !S.zones.has(cin.zone)) continue;
      if (S.chains.size && !S.chains.has(cin.chain)) continue;
      if (S.lang && lang !== S.lang) continue;
      const fm = DATA.formats[f];
      if (S.fmt === '2D' && fm.dim !== '2D') continue;
      if (S.fmt === '3D' && fm.dim !== '3D') continue;
      if (S.fmt === 'premium' && !isPremium(fm)) continue;
      if (q && !DATA.movies[m]._q.includes(q) && !cin._q.includes(q)) continue;
      out.push(s);
    }
    return out;
  }

  // ---------- foco: los re-render no deben tirar a nadie al inicio ----------
  const FOCUS_ATTRS = ['data-day', 'data-zone', 'data-lang', 'data-chain', 'data-fmt', 'data-from', 'data-goto', 'data-row', 'data-crow', 'data-toggle', 'data-share', 'data-card-chain', 'data-drop', 'data-act'];
  function focusSel(el) {
    if (!el || el === document.body) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    for (const a of FOCUS_ATTRS) {
      if (!el.hasAttribute(a)) continue;
      let sel = `${el.tagName.toLowerCase()}[${a}="${CSS.escape(el.getAttribute(a))}"]`;
      if (a === 'data-card-chain') sel += `[data-val="${CSS.escape(el.dataset.val || '')}"]`;
      return sel;
    }
    return null;
  }
  function restoreFocus(sel) {
    if (!sel || document.activeElement !== document.body) return;
    const el = document.querySelector(sel);
    if (el && !el.disabled) el.focus({ preventScroll: true });
  }

  // ---------- iconos ----------
  const calIcon = '<svg class="cal" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 2h2v2h6V2h2v2h3a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3Zm-2 8v9h14v-9Zm0-4v2h14V6Z"/></svg>';
  const chevron = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.5 5.5 9l1.4-1.4 5.1 5.1 5.1-5.1L18.5 9z"/></svg>';
  const shareIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16a3 3 0 0 0-2.4 1.2l-6.7-3.4a3 3 0 0 0 0-1.6l6.7-3.4A3 3 0 1 0 15 7l-6.7 3.4a3 3 0 1 0 0 3.2L15 17a3 3 0 1 0 3-1Z"/></svg>';
  const extIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v7h-2V6.4l-9.3 9.3-1.4-1.4L17.6 5H14V3ZM5 5h6v2H5v12h12v-6h2v8H3V5h2Z"/></svg>';
  // Cinemark: el link abre una lista de funciones, no la compra directa.
  const listIcon = '<svg class="go" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v2H4zm0 6h16v2H4zm0 6h10v2H4z"/></svg>';
  const goIcon = '<svg class="go" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v7h-2V6.4l-9.3 9.3-1.4-1.4L17.6 5H14V3Z"/></svg>';
  const warnIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 1 21h22L12 2Zm1 14h-2v-5h2v5Zm0 3h-2v-2h2v2Z"/></svg>';
  const checkIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 17.5-5-5 1.4-1.4 3.6 3.6 8.6-8.6 1.4 1.4-10 10Z"/></svg>';

  // ---------- render: cabecera ----------
  function renderDays() {
    const today = NOW.date;
    const withShows = new Set(DATA.shows.map((s) => s[2]));
    // Mostramos siempre los días que el scraper trae, aunque alguno todavía no tenga horarios.
    const days = DATA.days.filter((d) => d >= today);
    if (!state.day) {
      // Sin día elegido: si hoy ya no queda nada, abrimos mañana.
      const leftToday = DATA.shows.some((s) => s[2] === today && (isLate(s[3]) || s[3] >= NOW.hm));
      state.day = leftToday || !days[1] ? days[0] || today : days[1];
    }
    if (!days.includes(state.day)) state.day = days[0] || today;
    let anyEmpty = false;
    $('#days').style.setProperty('--n', Math.max(days.length, 1));
    $('#days').innerHTML = days
      .map((d) => {
        const l = dayLabel(d, today);
        const empty = !withShows.has(d);
        const partial = !empty && DATA.coverage && DATA.coverage[d];
        if (empty) anyEmpty = true;
        const flag = empty ? 'sin horarios' : partial ? 'cartelera parcial' : '';
        // En pantallas angostas: nombre corto ("Jue").
        const short = l.name === 'Hoy' ? 'Hoy' : l.name === 'Mañana' ? '<span class="m-full">Mañana</span><span class="m-abbr">Mañ</span>' : WD[new Date(d + 'T12:00:00Z').getUTCDay()];
        return `<button class="day${l.name === 'Hoy' ? ' today' : ''}${empty ? ' no-shows' : partial ? ' partial' : ''}"${partial ? ' data-tip-t="Cartelera parcial" data-tip="Alguna cadena todavía no cargó este día. Entrá para ver el detalle."' : ''} data-day="${d}" aria-pressed="${d === state.day}" aria-label="${l.name} ${l.sub}${flag ? ', ' + flag : ''}"><b><span class="full">${l.name}</span><span class="short">${short}</span></b><small>${calIcon}${l.sub}</small>${empty ? '<i class="day-dot" aria-hidden="true"></i>' : partial ? '<i class="day-q" aria-hidden="true">?</i>' : ''}</button>`;
      })
      .join('');
    $('#days-legend').innerHTML =
      (anyEmpty ? '<span><i class="day-dot lg hollow" aria-hidden="true"></i>Sin horarios</span>' : '');
    // En pantallas angostas la fila se desliza de a tres: el elegido queda a la vista y los bordes avisan que hay más.
    const strip = $('#days');
    const sel = strip.querySelector('[aria-pressed="true"]');
    if (sel && strip.scrollWidth > strip.clientWidth) {
      const want = sel.offsetLeft - (strip.clientWidth - sel.offsetWidth) / 2;
      strip.scrollTo({ left: Math.max(0, want), behavior: 'instant' });
    }
    daysEdges();
  }
  function daysEdges() { edges($('#days')); }
  // Filas que se deslizan de lado: un borde difuminado y un chevrón avisan hacia dónde hay más.
  function edges(sc) {
    const wrap = sc.parentElement;
    const max = sc.scrollWidth - sc.clientWidth;
    wrap.classList.toggle('more-l', sc.scrollLeft > 4);
    wrap.classList.toggle('more-r', max > 4 && sc.scrollLeft < max - 4);
  }
  function edgesAll() {
    document.querySelectorAll('.xs').forEach((sc) => {
      if (!sc._seen && sc.children.length) {
        sc._seen = true; // fila nueva: deja a la vista la opción elegida
        const p = sc.querySelector('[aria-pressed="true"]');
        if (p && p !== sc.firstElementChild && sc.scrollWidth > sc.clientWidth) sc.scrollTo({ left: Math.max(0, p.offsetLeft - (sc.clientWidth - p.offsetWidth) / 2), behavior: 'instant' });
      }
      edges(sc);
    });
  }
  document.addEventListener('scroll', (e) => { if (e.target.classList && e.target.classList.contains('xs')) edges(e.target); }, { capture: true, passive: true });
  addEventListener('resize', edgesAll);
  let edgesQ = 0;
  new MutationObserver(() => { if (!edgesQ) edgesQ = requestAnimationFrame(() => { edgesQ = 0; edgesAll(); }); }).observe(document.body, { childList: true, subtree: true });

  function activeFilterCount() {
    return state.chains.size + (state.fmt ? 1 : 0) + (state.from ? 1 : 0) + (state.lang ? 1 : 0);
  }
  function hasFilters() {
    return state.zones.size > 0 || state.chains.size > 0 || !!state.lang || !!state.fmt || !!state.from || state.now;
  }
  // La hoja solo tiene cadena, formato, horario e idioma; "Limpiar" de los chips borra todo.
  function clearSheetFilters() {
    state.chains.clear();
    state.fmt = state.from = state.lang = '';
    state.restored = false;
  }
  function clearFilters() {
    clearSheetFilters();
    state.zones.clear();
    state.now = false;
  }

  function renderFilters() {
    const n = activeFilterCount();
    const fb = $('#filter-btn');
    fb.dataset.active = String(n > 0);
    fb.setAttribute('aria-label', n ? `Filtros, ${n} ${n === 1 ? 'activo' : 'activos'}` : 'Filtros');
    const badge = $('#filter-n');
    badge.hidden = n === 0;
    badge.textContent = n || '';
  }

  function renderSheet() {
    const fk = focusSel(document.activeElement);
    const chains = [...new Set(DATA.cinemas.map((c) => c.chain))];
    const cnt = (o) => filtered(o).length;
    // Cada opción muestra cuántas funciones daría; las que no darían ninguna se apagan.
    const opt = (attr, val, label, on, n, always) => {
      const off = n === 0 && !on && !always;
      return `<button class="chip" ${attr}="${esc(val)}" aria-pressed="${on}"${off ? ' disabled title="Sin funciones con esta opción"' : ''}>${esc(label)}<small class="cnt">${n}</small></button>`;
    };
    const zones = ZONE_ORDER.filter((z) => DATA.cinemas.some((c) => c.zone === z));
    $('#sheet-body').innerHTML = `
      <div class="group" role="group" aria-labelledby="g-zone"><h3 id="g-zone">Zona</h3><div class="opts">${zones.map((z) => opt('data-zone', z, z, state.zones.has(z), cnt({ zones: new Set([z]) }))).join('')}</div></div>
      <div class="group" role="group" aria-labelledby="g-chain"><h3 id="g-chain">Cadena</h3><div class="opts">${chains.map((c) => opt('data-chain', c, c, state.chains.has(c), cnt({ chains: new Set([c]) }))).join('')}</div></div>
      <div class="group" role="group" aria-labelledby="g-fmt"><h3 id="g-fmt">Formato</h3><div class="opts">${FMT_OPTS.map(([v, l]) => opt('data-fmt', v, l, state.fmt === v, cnt({ fmt: v }), v === '')).join('')}</div></div>
      <div class="group" role="group" aria-labelledby="g-from"><h3 id="g-from">Horario</h3><div class="opts">${FROM_OPTS.map(([v, l]) => opt('data-from', v, l, state.from === v, cnt({ from: v }), v === '')).join('')}</div></div>
      <div class="group" role="group" aria-labelledby="g-lang"><h3 id="g-lang">Idioma</h3><div class="opts">${LANG_OPTS.map(([v, l]) => opt('data-lang', v, l, state.lang === v, cnt({ lang: v }), v === '')).join('')}</div></div>`;
    const total = filtered().length;
    const done = $('#sheet-done');
    const prev = done.dataset.n;
    done.innerHTML = total ? `Ver <b>${total}</b> ${total === 1 ? 'función' : 'funciones'}` : activeFilterCount() ? 'Sin funciones · Quitar filtros' : 'Sin funciones';
    done.dataset.n = String(total);
    const num = done.querySelector('b');
    if (num && prev !== undefined && prev !== String(total)) num.classList.add('tick'); // el número se acomoda al cambiar
    done.dataset.zero = !total && activeFilterCount() ? '1' : '';
    restoreFocus(fk);
  }

  let covOpener = null;
  function openCov() {
    if (!covModal) return;
    covOpener = document.activeElement;
    $('#cov-body').innerHTML = `${covModal.detail}<h3 class="cov-why">Por qué</h3><p class="cov-why-t">${esc(covWhy)}</p>`;
    $('#cov-title').innerHTML = covModal.title;
    $('#covmodal').hidden = false;
    document.body.classList.add('lock');
    INERT_SEL.forEach((x) => { const el = $(x); if (el) el.inert = true; });
    $('#cov-title').focus();
  }
  function closeCov() {
    const m = $('#covmodal');
    if (m.hidden) return;
    m.hidden = true;
    document.body.classList.remove('lock');
    INERT_SEL.forEach((x) => { const el = $(x); if (el) el.inert = false; });
    const back = document.querySelector('[data-act="cov"]') || covOpener;
    if (back) back.focus({ preventScroll: true });
  }
  let sheetOpener = null;
  const INERT_SEL = ['.top', '.searchbar', '.controls', 'main', '#foot'];
  function openSheet() {
    sheetOpener = document.activeElement;
    renderSheet();
    $('#sheet').hidden = false;
    document.body.classList.add('lock');
    INERT_SEL.forEach((s) => { const el = $(s); if (el) el.inert = true; });
    try { history.pushState({ sheet: 1 }, ''); } catch { /* sin historial */ }
    $('#sheet-title').focus();
  }
  function closeSheet(viaHistory) {
    const sh = $('#sheet');
    if (sh.hidden) return;
    sh.hidden = true;
    document.body.classList.remove('lock');
    INERT_SEL.forEach((s) => { const el = $(s); if (el) el.inert = false; });
    if (!viaHistory && history.state && history.state.sheet) {
      sheetPopPending = true;
      try { history.back(); } catch { sheetPopPending = false; }
    }
    const back = $('[data-act="sheet"]') || sheetOpener;
    if (back) back.focus({ preventScroll: true });
  }

  // ---------- render: listas ----------
  const shortName = (cin) => cin.name.replace(cin.chain + ' ', '');
  function chainMark(chain) {
    const c = CHAINS[chain] || { abbr: chain.slice(0, 2).toUpperCase(), color: '#555', ink: '#fff' };
    return `<span class="mark" style="--c:${c.color};--ink:${c.ink}" title="${esc(chain)}" aria-hidden="true">${esc(c.abbr)}</span>`;
  }
  // Logo de la cadena en monocromo (máscara: toma el color del texto que lo rodea).
  const LOGOS = { Atlas: ['atlas', 14], Cinemark: ['cinemark', 10], 'Cinépolis': ['cinepolis', 12], Multiplex: ['multiplex', 15], Showcase: ['showcase', 6.5] };
  const LOGO_AR = { atlas: 409 / 110, cinemark: 408 / 58, cinepolis: 408 / 93, multiplex: 408 / 105, showcase: 408 / 25 };
  function chainLogo(chain, inline) {
    const l = LOGOS[chain];
    if (!l) return `<span class="logo-txt">${esc(chain)}</span>`;
    // En el cartel del encabezado Atlas se ve más grande que el resto: su SVG tiene aire arriba y letras altas
    // de punta a punta. 12px de caja dejan unos 9.5px de tinta, la altura de las mayúsculas del nombre.
    const h = inline && chain === 'Atlas' ? 12 : l[1];
    const w = Math.round(h * LOGO_AR[l[0]]);
    return `<span class="logo-mark" role="img" aria-label="${esc(chain)}" style="--logo:url(logos/${l[0]}.svg);--lh:${h}px;--lw:${w}px"></span>`;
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
  // Una sola aclaración de butacas por tarjeta, al final (los horarios van primero).
  function seatNote(lists) {
    if (!lists.some((l) => l.some((s) => s[7] != null))) return '';
    return `<p class="seat-note"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Zm1 5h-2v6l5 3 1-1.7-4-2.4V7Z"/></svg><span>Solo Cinemark publica butacas. Las que ves (“Pocas butacas”, “Agotada”) son las de la última actualización, ${esc(ago(DATA.updatedAt))}, y pueden haber cambiado: confirmalas al comprar.</span></p>`;
  }
  function ckNote(cinemas) {
    if (!cinemas.some((c) => c.chain === 'Cinemark')) return '';
    return `<p class="ck-note">${extIcon}<span>En Cinemark el horario abre la película en su sitio, con el cine, el día y la versión ya elegidos; ahí elegís la función.</span></p>`;
  }
  // Otros días en que esta película tiene funciones (con los mismos filtros).
  function alsoDays(mi) {
    const btns = DATA.days
      .filter((d) => d >= NOW.date && d !== state.day)
      .map((d) => ({ d, n: filtered({ day: d }).filter((s) => s[0] === mi).length }))
      .filter((x) => x.n > 0)
      .slice(0, 3)
      .map((x) => {
        const l = dayLabel(x.d, NOW.date);
        return `<button class="ghost" data-day="${x.d}">${esc(l.name === 'Hoy' || l.name === 'Mañana' ? l.name : l.name + ' ' + l.sub)} · ${x.n}</button>`;
      })
      .join('');
    return btns ? `<p class="also"><span>También en</span>${btns}</p>` : '';
  }
  const ckTag = (cin) => (cin.chain === 'Cinemark' ? ' <em class="tag ckhint" title="Cinemark no permite abrir una función ya elegida">Elegís el horario en su sitio</em>' : '');
  const byTime = (a, b) => tkey(a[3]).localeCompare(tkey(b[3]));
  // Por zona y nombre.
  const cinSort = (a, b) => {
    const A = DATA.cinemas[a], B = DATA.cinemas[b];
    return ZONE_ORDER.indexOf(A.zone) - ZONE_ORDER.indexOf(B.zone) || A.name.localeCompare(B.name);
  };
  const groupKey = (cin) => cin.zone;
  const groupLabel = (g) => (g === 'CABA' ? 'CABA' : 'Zona ' + g);

  // `sub`: segunda línea de la chapa (nombre del cine o de la película); `mini`: chapa de resumen en la tarjeta.
  // `mini`: clave de la tarjeta; la chapa de resumen no sale al cine, lleva a esa misma función dentro de la lista.
  const showKey = (s) => `${s[0]}|${s[1]}|${s[3]}|${s[4]}|${s[5]}`;
  function timeChip(s, sub = '', mini = '') {
    const [, ci, date, time, , , url, seats, soldOut] = s;
    const cin = DATA.cinemas[ci];
    const out = soldOut || seats === 0;
    const low = !out && seats != null && seats <= LOW_SEATS;
    const diff = date === NOW.date && !isLate(time) ? toMin(time) - toMin(NOW.hm) : -1;
    const soon = !out && diff >= 0 && diff <= SOON_MIN;
    const tag = mini
      ? ''
      : out
      ? '<em class="tag out">Agotada</em>'
      : soon
        ? `<em class="tag soon">${diff === 0 ? 'Empieza ya' : `Empieza en ${diff} min`}</em>`
        : low
          ? `<em class="tag low">Quedan ${seats}</em>`
          : isLate(time)
            ? '<em class="tag late">Trasnoche</em>'
            : '';
    const ck = cin.chain === 'Cinemark';
    const sk = esc(showKey(s));
    const cls = ['time', mini ? 'mini' : '', out ? 'is-out' : '', cin.stale ? 'stale' : '', ck ? 'ck' : ''].filter(Boolean).join(' ');
    // Chapa de resumen: lleva la insignia "Próxima función" con un punto que titila.
    const nx = mini ? '<span class="nx"><i aria-hidden="true"></i><span>Próxima<span class="nx-more"> función</span></span></span>' : '';
    const inner = `<b>${time}</b>${sub ? `<small>${esc(sub)}</small>` : ''}${nx}${tag}`;
    if (mini) return `<button type="button" class="${cls}" data-goto="${sk}" data-card="${esc(mini)}" title="Ver esta función en la lista" aria-label="${esc(`${time}${sub ? ' en ' + sub : ''}: ver en la lista`)}">${inner}</button>`;
    if (out) return `<span class="${cls}" data-sk="${sk}" aria-disabled="true">${inner}</span>`;
    const title = ck ? 'Abre la película en Cinemark; ahí elegís el horario' : seats != null ? `${seats} butacas libres` : 'Ir a comprar';
    return `<a class="${cls}" data-sk="${sk}" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(title)}">${inner}${ck ? listIcon : goIcon}</a>`;
  }

  // Las próximas funciones, con el lugar o la película al lado.
  function nextLinks(list, label, cardKey) {
    let pool = list.filter((s) => !(s[8] || s[7] === 0));
    if (!pool.length) pool = list;
    const seen = new Set();
    const picked = [];
    for (const s of pool.slice().sort(byTime)) {
      const k = `${s[3]}|${s[1]}|${s[0]}`;
      if (seen.has(k)) continue;
      seen.add(k);
      picked.push(s);
      if (picked.length === 3) break;
    }
    let html = picked.map((s) => timeChip(s, label(s), cardKey)).join('');
    return html;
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
        (g) => `<div class="grp"><p class="grp-label"><span class="fmt${g.fm.tags.length ? ' premium' : ''}">${esc(g.fm.label)}</span>${esc(LANG_LONG[g.lang] || g.lang)}</p><div class="times">${g.shows.map((s) => timeChip(s)).join('')}</div></div>`,
      )
      .join('');
  }

  function posterHTML(mv, cls = 'poster') {
    const initials = mv.title.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('');
    if (!mv.poster) return `<div class="${cls} ph" aria-hidden="true">${esc(initials)}</div>`;
    return `<img class="${cls}" src="${esc(mv.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-initials="${esc(initials)}" />`;
  }

  const synHTML = (mv) => (mv.synopsis ? `<div class="syn"><p class="syn-label">Sinopsis</p><p class="synopsis">${esc(mv.synopsis)}</p></div>` : '');

  function groupBy(list, idx) {
    const m = new Map();
    for (const s of list) {
      if (!m.has(s[idx])) m.set(s[idx], []);
      m.get(s[idx]).push(s);
    }
    return m;
  }

  // Enlaces del cine: su página y, aparte, Google Maps con el lugar.
  const mapsUrl = (cin) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([cin.name, cin.address || cin.area, 'Buenos Aires, Argentina'].filter(Boolean).join(', '));
  const pinIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7Zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Z"/></svg>';
  const cinLinks = (cin) =>
    `<a class="ext" href="${esc(cin.url)}" target="_blank" rel="noopener">Ver cine ${extIcon}</a><a class="ext ext2" href="${esc(mapsUrl(cin))}" target="_blank" rel="noopener" aria-label="¿Dónde queda ${esc(cin.name)}? Abre Google Maps">${pinIcon}¿Dónde queda?</a>`;

  function movieCard([mi, list]) {
      const mv = DATA.movies[mi];
      const open = state.open.has(mv.id);
      const byCin = groupBy(list, 1);
      const nCin = byCin.size;
      const meta = [mv.runtime ? `${mv.runtime} min` : '', mv.rating, mv.genre].filter(Boolean).join(' · ');
      const few = list.length <= FEW_SHOWS ? '<em class="tag few" title="Pocos horarios en este día">3 horarios o menos</em>' : '';
      const anyStale = [...byCin.keys()].some((ci) => DATA.cinemas[ci].stale);
      const stale = anyStale ? '<em class="tag stale" title="Algún cine no respondió: se muestran sus últimos horarios conocidos">Sin datos nuevos en algún cine</em>' : '';
      const bodyId = 'b-' + slug(mv.id);
      let body = '';
      if (open) {
        const cinOrder = [...byCin.keys()].sort(cinSort);
        const chainCount = new Map();
        for (const ci of cinOrder) chainCount.set(DATA.cinemas[ci].chain, (chainCount.get(DATA.cinemas[ci].chain) || 0) + 1);
        const chainList = [...chainCount.keys()].sort((a, b) => chainCount.get(b) - chainCount.get(a));
        let chainSel = state.chainTab[mv.id] || '';
        if (chainSel && !chainCount.has(chainSel)) chainSel = '';
        const chainChips =
          chainList.length > 1
            ? `<div class="xs-wrap chain-wrap"><div class="chain-chips xs" role="group" aria-label="Cadena"><button class="chip" data-card-chain="${esc(mv.id)}" data-val="" aria-pressed="${chainSel === ''}">Todas</button>${chainList
                .map((ch) => `<button class="chip" data-card-chain="${esc(mv.id)}" data-val="${esc(ch)}" aria-pressed="${chainSel === ch}">${chainMark(ch)}${esc(ch)}<small class="cnt">${chainCount.get(ch)}</small></button>`)
                .join('')}</div><i class="l" aria-hidden="true"></i><i class="r" aria-hidden="true"></i></div>`
            : '';
        const rowsOrder = cinOrder.filter((ci) => !chainSel || DATA.cinemas[ci].chain === chainSel);
        let lastG = null;
        const rows = rowsOrder
          .map((ci) => {
            const cin = DATA.cinemas[ci];
            const g = groupKey(cin);
            const head = g !== lastG ? `<h3 class="zone-sub" data-zs="${esc(g)}">${esc(groupLabel(g))}</h3>` : '';
            lastG = g;
            const list = byCin.get(ci);
            const isOpen = state.rowOpen[mv.id] === ci;
            const rid = `r-${mv.id}-${ci}`;
            const first = list.reduce((m, x) => (x[3] < m ? x[3] : m), list[0][3]);
            return `${head}<section class="cin-row acc"${isOpen ? ' data-open' : ''} data-z="${esc(g)}" data-q="${esc(norm(`${cin.name} ${cin.area} ${cin.zone}`))}">
              <h4 class="row-h"><button class="row-toggle" data-row="${esc(mv.id)}|${ci}" aria-expanded="${isOpen}" aria-controls="${esc(rid)}">
                <span class="row-txt">${chainLogo(cin.chain)}<span class="row-name">${esc(shortName(cin))}</span><span class="meta">${esc(whereText(cin))} ${staleTag(cin)}${ckTag(cin)}</span><span class="meta row-sum">${list.length} ${list.length === 1 ? 'función' : 'funciones'} · desde ${esc(first)}</span></span>
                ${chevron}
              </button></h4>
              ${isOpen ? `<div class="row-body" id="${esc(rid)}"><div class="row-links">${cinLinks(cin)}</div>${groupedTimes(list)}</div>` : ''}
            </section>`;
          })
          .join('');
        // Saltos por zona: solo si la lista cruza más de una.
        const zoneCount = new Map();
        for (const ci of rowsOrder) zoneCount.set(groupKey(DATA.cinemas[ci]), (zoneCount.get(groupKey(DATA.cinemas[ci])) || 0) + 1);
        const zoneJump =
          zoneCount.size > 1
            ? `<div class="xs-wrap zone-wrap"><div class="zone-jump xs" role="group" aria-label="Filtrar cines por zona">${[...zoneCount].map(([g, n]) => `<button class="ghost" data-zf="${esc(mv.id)}" data-jz="${esc(g)}" aria-pressed="${state.rowZone[mv.id] === g}">${esc(groupLabel(g))}<small class="cnt">${n}</small></button>`).join('')}</div><i class="l" aria-hidden="true"></i><i class="r" aria-hidden="true"></i></div>`
            : '';
        body = `<div class="card-body" id="${bodyId}">
          <div class="card-pin"><button class="pin-bar" data-toggle="${esc(mv.id)}" tabindex="-1" aria-label="Cerrar ${esc(mv.title)}"><span class="pin-ttl">${esc(mv.title)}</span><span class="pin-sub">${nCin} ${nCin === 1 ? 'cine' : 'cines'}</span>${chevron}</button></div>
          ${mv.synopsis ? `<div class="syn"><p class="syn-label">Sinopsis</p><p class="synopsis">${esc(mv.synopsis)}</p></div>` : ''}
          <div class="card-tools">
          ${chainChips}
          ${`<label class="cin-search"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 3a7.5 7.5 0 0 1 5.9 12.1l4.2 4.2-1.4 1.4-4.2-4.2A7.5 7.5 0 1 1 10.5 3Zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11Z"/></svg><input type="search" data-cin-search="${esc(mv.id)}" value="${esc(state.cinQ[mv.id] || '')}" placeholder="Buscar cine o barrio" aria-label="Buscar cine o barrio para ${esc(mv.title)}" autocomplete="off" enterkeyhint="go" /></label>`}
          ${zoneJump}
          </div>
          <p class="cin-empty" data-cin-empty="${esc(mv.id)}" hidden>Ningún cine coincide.</p>
          <div class="cin-rows" data-rows="${esc(mv.id)}">${rows}</div>
          ${rowsOrder.length > ROW_LIMIT ? `<button class="ghost more-rows" data-more="${esc(mv.id)}" hidden>Ver los ${rowsOrder.length - ROW_LIMIT} cines restantes</button>` : ''}
          ${alsoDays(mi)}
          ${ckNote(rowsOrder.map((ci) => DATA.cinemas[ci]))}
          ${seatNote(rowsOrder.map((ci) => byCin.get(ci)))}
        </div>`;
      }
      return `<article class="card"${open ? ' data-open' : ''}>
      <div class="card-head" data-head="${esc(mv.id)}">
        ${posterHTML(mv)}
        <div class="card-info">
          <h2><button class="card-toggle" data-toggle="${esc(mv.id)}" aria-expanded="${open}"${open ? ` aria-controls="${bodyId}"` : ''}><span class="tw"><span class="ttl">${esc(mv.title)}</span><i class="ul" aria-hidden="true"></i></span>${chevron}</button></h2>
          <p class="meta">${esc(meta)}</p>
          <p class="meta">En ${nCin} ${nCin === 1 ? 'cine' : 'cines'} ${few} ${stale}</p>
          <button class="share-mini" data-share="${esc(mv.id)}">${shareIcon}Compartir</button>
          <div class="next-wrap"><div class="next">${nextLinks(list, (s) => `${DATA.cinemas[s[1]].chain}: ${shortName(DATA.cinemas[s[1]])}`, mv.id)}</div></div>
          <span class="chev-side" aria-hidden="true">${chevron}</span>
        </div>
      </div>${body}
    </article>`;
  }
  function renderMovies(shows) {
    const items = [...groupBy(shows, 0).entries()];
    const earliest = (list) => list.map((s) => tkey(s[3])).sort()[0];
    items.sort(state.now ? (a, b) => earliest(a[1]).localeCompare(earliest(b[1])) || b[1].length - a[1].length : (a, b) => b[1].length - a[1].length);
    $('#count').textContent = `${items.length} ${items.length === 1 ? 'película' : 'películas'}`;
    $('#count').title = state.now ? 'Las que empiezan antes, primero' : 'Más funciones primero';
    // Un link compartido puede apuntar a una película sin funciones en este día o con estos filtros.
    const missNote = [...state.open]
      .map((id) => DATA.movies.find((m) => m.id === id))
      .filter((mv) => mv && !items.some(([mi]) => DATA.movies[mi].id === mv.id))
      .map((mv) => `<div class="notice">No hay funciones de «${esc(mv.title)}» ${state.day === NOW.date ? 'hoy' : 'este día'} con estos filtros. ${hasFilters() ? '<button class="link" data-act="clear">Limpiar filtros</button>' : 'Probá otro día.'}</div>`)
      .join('');
    if (!items.length) return missNote + emptyHTML();
    return (
      missNote +
      items.map(movieCard).join('')
    );
  }

  function renderCinemas(shows) {
    const items = [...groupBy(shows, 1).entries()].sort((a, b) => cinSort(a[0], b[0]));
    $('#count').textContent = `${items.length} ${items.length === 1 ? 'cine' : 'cines'}`;
    $('#count').title = 'Agrupados por zona';
    if (!items.length) return emptyHTML();
    let lastG = null;
    // En cuántos cines se da cada película (con los filtros de hoy): va en su cabecera, como en la pestaña de películas.
    const cinOf = new Map();
    for (const s of shows) (cinOf.get(s[0]) || cinOf.set(s[0], new Set()).get(s[0])).add(s[1]);
    return items
      .map(([ci, list]) => {
        const cin = DATA.cinemas[ci];
        const key = 'c-' + cin.id;
        const open = state.open.has(key);
        const byMovie = groupBy(list, 0);
        const g = groupKey(cin);
        const zoneHead = g !== lastG ? `<h2 class="zone-head">${esc(groupLabel(g))}</h2>` : '';
        lastG = g;
        const bodyId = 'b-' + slug(key);
        let body = '';
        if (open) {
          const earliest = (l) => l.map((s) => tkey(s[3])).sort()[0];
          const order = [...byMovie.keys()].sort((a, b) => (state.now ? earliest(byMovie.get(a)).localeCompare(earliest(byMovie.get(b))) : 0) || byMovie.get(b).length - byMovie.get(a).length);
          const openMv = state.crowOpen[key];
          const rows = order
            .map((mi) => {
              const mv = DATA.movies[mi];
              const isOpen = mv.id === openMv;
              const rid = `m-${slug(key)}-${slug(mv.id)}`;
              const nCin = cinOf.get(mi).size;
              const meta = [mv.runtime ? `${mv.runtime} min` : '', mv.rating, mv.genre].filter(Boolean).join(' · ');
              return `<section class="cin-row acc mv-row"${isOpen ? ' data-open' : ''}>
                <h4 class="row-h"><button class="row-toggle" data-crow="${esc(key)}|${esc(mv.id)}" aria-expanded="${isOpen}" aria-controls="${esc(rid)}">
                  ${posterHTML(mv, 'tab-poster')}
                  <span class="row-txt"><span class="row-name">${esc(mv.title)}</span><span class="meta mv-meta">${esc(meta)}</span><span class="meta row-sum">En ${nCin} ${nCin === 1 ? 'cine' : 'cines'}</span></span>
                  ${chevron}
                </button></h4>
                ${isOpen ? `<div class="row-body" id="${esc(rid)}">${synHTML(mv)}${groupedTimes(byMovie.get(mi))}</div>` : ''}
              </section>`;
            })
            .join('');
          body = `<div class="card-body" id="${bodyId}">
            ${cin.address ? `<p class="synopsis">${esc(cin.address)}</p>` : ''}
            <div class="card-actions">${cinLinks(cin)}</div>
            <div class="cin-rows">${rows}</div>
            ${ckNote([cin])}
            ${seatNote(order.map((mi) => byMovie.get(mi)))}
          </div>`;
        }
        return `${zoneHead}<article class="card"${open ? ' data-open' : ''}>
          <div class="card-head cin-card" data-head="${esc(key)}">
            <div class="card-info">
              ${chainLogo(cin.chain)}
              <h3><button class="card-toggle" data-toggle="${esc(key)}" aria-expanded="${open}"${open ? ` aria-controls="${bodyId}"` : ''}><span class="tw"><span class="ttl">${esc(shortName(cin))}</span><i class="ul" aria-hidden="true"></i></span>${chevron}</button></h3>
              <p class="meta">${esc(whereText(cin))} ${staleTag(cin)}${ckTag(cin)}</p>
              <p class="meta">${byMovie.size} ${byMovie.size === 1 ? 'película' : 'películas'}</p>
              <div class="next-wrap"><div class="next">${nextLinks(list, (s) => DATA.movies[s[0]].title, key)}</div></div>${open ? '' : `<button class="ghost show-all" data-toggle="${esc(key)}" aria-label="Ver las ${byMovie.size} películas de ${esc(cin.name)}">Ver las ${byMovie.size} ${byMovie.size === 1 ? 'película' : 'películas'}</button>`}
              <span class="chev-side" aria-hidden="true">${chevron}</span>
            </div>
          </div>${body}
        </article>`;
      })
      .join('');
  }

  // Aviso de día incompleto: una línea, con el porqué a pedido.
  const listJoin = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1]);
  let covModal = null; // contenido de la ventana del aviso, armado en cada render
  let covWhy = '';
  function coverageHTML() {
    covModal = null;
    const l0 = dayLabel(state.day, NOW.date);
    const dayName = l0.name === 'Mañana' ? 'mañana' : l0.name + ' ' + l0.sub;
    covWhy = 'Los cines publican la programación con pocos días de anticipación (los estrenos son los jueves) y en feriados algunos cierran o abren menos salas. Erizo se actualiza cada 30 minutos: este día se completa solo cuando lo carguen.';
    // En la lista solo va el aviso (signo, título y un botón); el detalle completo se abre en una ventana.
    const bar = (title, detail) => {
      covModal = { title, detail };
      return `<div class="coverage" role="note"><i class="day-q" aria-hidden="true">?</i><p class="cov-title">${title}</p><button class="ghost cov-cta" data-act="cov" aria-haspopup="dialog">Ver detalles</button></div>`;
    };
    if (!DATA.shows.some((s) => s[2] === state.day)) {
      return bar(`Todavía no hay horarios para ${esc(dayName)}`, `<p class="cov-sub">Ningún cine publicó funciones para este día.</p>`) + '';
    }
    const cov = DATA.coverage && DATA.coverage[state.day];
    if (!cov) return '';
    const inFilter = (c) => !state.chains.size || state.chains.has(c);
    const missing = cov.missing.filter(inFilter);
    const low = cov.low.filter((x) => inFilter(x.chain));
    if (!missing.length && !low.length) return '';
    // Una línea por cadena: la marca a la izquierda y qué le pasa a la derecha.
    const li = (chain, state_, note) => `<li>${chainLogo(chain)}<span class="cov-state">${esc(state_)}${note ? `<small>${esc(note)}</small>` : ''}</span></li>`;
    const rows = [
      ...missing.map((c) => li(c, 'Todavía no publicó horarios')),
      ...low.map((x) => li(x.chain, 'Cargó pocas funciones', `${x.n} cargadas; lo habitual son unas ${x.usual}`)),
    ].join('');
    return bar(`Cartelera parcial para ${esc(dayName)}`, `<ul class="cov-list">${rows}</ul>`);
  }

  // ---------- estado vacío: qué filtro lo causa y cómo salir ----------
  const DROPS = [
    ['q', () => !!state.q, () => `“${state.q}”`, { q: '' }],
    ['now', () => state.now, () => 'Ahora', { now: false }],
    ['zones', () => state.zones.size > 0, () => [...state.zones].join(', '), { zones: new Set() }],
    ['chains', () => state.chains.size > 0, () => [...state.chains].join(', '), { chains: new Set() }],
    ['lang', () => !!state.lang, () => LANG_LONG[state.lang] || state.lang, { lang: '' }],
    ['fmt', () => !!state.fmt, () => (FMT_OPTS.find((o) => o[0] === state.fmt) || [, state.fmt])[1], { fmt: '' }],
    ['from', () => !!state.from, () => (FROM_OPTS.find((o) => o[0] === state.from) || [, state.from])[1], { from: '' }],
  ];
  function applyDrop(k) {
    const d = DROPS.find((x) => x[0] === k);
    if (!d) return;
    Object.assign(state, d[3], k === 'zones' ? { zones: new Set() } : k === 'chains' ? { chains: new Set() } : {});
    state.restored = false;
    if (k === 'q') $('#q').value = '';
  }
  function emptyHTML() {
    if (!DATA.shows.some((s) => s[2] === state.day)) return '';
    const late = state.day === NOW.date && NOW.hm > '23:30';
    const drops = DROPS.filter((d) => d[1]())
      .map((d) => ({ k: d[0], label: d[2](), n: filtered(d[3]).length }))
      .filter((d) => d.n > 0)
      .slice(0, 3)
      .map((d) => `<button class="ghost" data-drop="${d.k}">Quitar ${esc(d.label)} · ${d.n} ${d.n === 1 ? 'función' : 'funciones'}</button>`)
      .join('');
    const days = DATA.days
      .filter((d) => d >= NOW.date && d !== state.day)
      .map((d) => ({ d, n: filtered({ day: d }).length }))
      .filter((x) => x.n > 0)
      .slice(0, 3)
      .map((x) => {
        const l = dayLabel(x.d, NOW.date);
        return `<button class="ghost" data-day="${x.d}">Ver ${esc(l.name === 'Hoy' || l.name === 'Mañana' ? l.name.toLowerCase() : l.name + ' ' + l.sub)} · ${x.n} ${x.n === 1 ? 'función' : 'funciones'}</button>`;
      })
      .join('');
    const title = late ? 'Ya no quedan funciones hoy' : 'No hay funciones con estos filtros';
    const hint = late ? 'Mirá otro día.' : 'Quitá un filtro o cambiá de día.';
    return `<div class="empty"><b>${title}</b><p>${hint}</p><div class="empty-actions">${days}${drops}${hasFilters() ? '<button class="ghost" data-act="clear">Limpiar filtros</button>' : ''}</div></div>`;
  }
  function savedHTML() {
    if (!state.restored || !hasFilters()) return '';
    const parts = [...state.zones, ...state.chains, state.lang ? LANG_LONG[state.lang] : ''].filter(Boolean);
    return `<div class="notice">Mostrando tus filtros de la última visita: ${esc(parts.join(' · '))}. <button class="link" data-act="clear">Limpiar</button></div>`;
  }

  // ---------- frescura de los datos ----------
  function renderFresh(shows) {
    if (!DATA) return;
    lastShows = shows;
    const mins = Math.round((Date.now() - new Date(DATA.updatedAt)) / 60000);
    const old = mins > STALE_AFTER_MIN;
    const upd = $('#updated');
    const when = ago(DATA.updatedAt);
    upd.innerHTML = `<i class="u-dot" aria-hidden="true"></i><span class="u-txt"><small>Actualizado</small><b>${esc(when)}</b></span>`;
    upd.classList.toggle('old', old);
    $('#status').classList.toggle('old', old);
    let html = offline ? '<p class="offline-note" role="status">Sin conexión: mostrando la última cartelera guardada en este dispositivo.</p>' : '';
    html += DATA.notice ? `<p class="notice">${esc(DATA.notice)}</p>` : '';
    // Datos viejos: aviso chico junto al contador, con el porqué en un globo (antes era una franja entera).
    const chip = $('#fresh-chip');
    chip.hidden = !old;
    chip.dataset.tip = `La última actualización fue ${when}. Los horarios pueden haber cambiado: confirmalos en la página de compra.`;
    const staleChains = [...new Set(shows.map((s) => DATA.cinemas[s[1]]).filter((c) => c.stale).map((c) => c.chain))];
    if (staleChains.length) html += `<p class="stale-note">${warnIcon}Sin datos nuevos de ${esc(listJoin(staleChains))}: se muestran sus últimos horarios conocidos y pueden haber cambiado.</p>`;
    $('#fresh').innerHTML = html;
  }

  // Estado de cada cadena, arriba: dónde buscamos. Punto verde que late = se consultó bien; rojo = quedó con datos viejos.
  function renderStatus() {
    const entries = Object.entries(DATA.sources || {});
    const okN = entries.reduce((a, [, v]) => a + (v.cinemas || 0), 0);
    const bad = new Set(entries.filter(([, v]) => !v.ok).map(([k]) => k));
    const head = `Buscamos en ${okN} cines${bad.size ? ` · ${bad.size} ${bad.size === 1 ? 'cadena' : 'cadenas'} con datos viejos` : ''}`;
    // Los cines de todas las cadenas, intercalados para que el cartel varíe: marca y después el lugar.
    const byChain = new Map();
    for (const c of DATA.cinemas) (byChain.get(c.chain) || byChain.set(c.chain, []).get(c.chain)).push(c);
    const lists = [...byChain.values()];
    const mixed = [];
    for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) mixed.push(l[i]);
    const item = (c) => `<span class="mq-i${bad.has(c.chain) ? ' bad' : ''}">${chainLogo(c.chain, true)}<span>${esc(shortName(c))}</span></span>`;
    const set = mixed.map(item).join('');
    $('#status').innerHTML = `<span class="vh">${esc(head)}</span><div class="mq" aria-hidden="true"><div class="mq-set">${set}</div><div class="mq-set" aria-hidden="true">${set}</div></div>`;
    // Velocidad constante (~18 px/s) sin importar cuántos cines haya.
    requestAnimationFrame(() => {
      const w = $('#status .mq-set');
      if (w && w.offsetWidth) $('#status .mq').style.setProperty('--dur', Math.round(w.offsetWidth / 18) + 's');
    });
  }
  function renderFoot() {
    renderStatus();
    $('#foot').innerHTML = `
      <section class="foot-sec" aria-labelledby="f-src">
        <h3 id="f-src">De dónde salen</h3>
        <p>Horarios tomados de los sitios oficiales de Cinemark Hoyts, Cinépolis, Showcase, Atlas y Multiplex. Pueden cambiar: confirmá en la página de compra.</p>
        <p>En Cinemark el link abre la película en ese cine, ese día y esa versión, y ahí tocás el horario: su sitio no permite abrir una función ya elegida. En el resto, el link abre esa función.</p>
        <p>Solo Cinemark publica butacas disponibles; se actualizan cada 30 minutos entre las 10 y las 23 h.</p>
      </section>
      <section class="foot-sec" aria-labelledby="f-leg">
        <h3 id="f-leg">Qué significa</h3>
        <dl class="legend">
          <div><dt>? en un día</dt><dd>cartelera parcial: alguna cadena todavía no cargó ese día. Un círculo vacío es un día sin horarios.</dd></div>
          <div><dt>3 horarios o menos</dt><dd>la película tiene muy pocas funciones ese día.</dd></div>
          <div><dt>Quedan N</dt><dd>butacas libres en esa función: son 20 o menos.</dd></div>
          <div><dt>Empieza en N min</dt><dd>arranca en 15 minutos o menos.</dd></div>
          <div><dt>Trasnoche</dt><dd>función entre las 0 y las 5 h.</dd></div>
          <div><dt>Sin datos nuevos</dt><dd>el sitio del cine no respondió y se muestran sus últimos horarios conocidos.</dd></div>
        </dl>
      </section>`;
  }

  function render() {
    const fk = focusSel(document.activeElement);
    NOW = nowAR();
    renderDays();
    if (state.now && state.day !== NOW.date) state.now = false;
    renderFilters();
    document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
    const shows = filtered();
    $('#list').innerHTML = savedHTML() + coverageHTML() + (state.view === 'movies' ? renderMovies(shows) : renderCinemas(shows));
    $('#list').removeAttribute('aria-busy');
    renderFresh(shows);
    state.open.forEach(filterRows);
    writeHash(pushNext);
    pushNext = false;
    restoreFocus(fk);
    setCtrlH();
    placeUnderlines();
  }
  // Subrayado del título al apuntarlo: solo bajo la última línea, del largo exacto de esa línea.
  function placeUnderlines() {
    document.querySelectorAll('.tw').forEach((tw) => {
      const ul = tw.querySelector('.ul');
      const rects = tw.querySelector('.ttl').getClientRects();
      if (!ul || !rects.length) return;
      const last = rects[rects.length - 1];
      const base = tw.getBoundingClientRect();
      ul.style.left = last.left - base.left + 'px';
      ul.style.width = last.width + 'px';
      ul.style.top = last.bottom - base.top - 1 + 'px';
    });
  }
  function safeRender() {
    try {
      render();
    } catch (err) {
      console.error(err);
      $('#list').removeAttribute('aria-busy');
      $('#list').innerHTML = '<div class="empty"><b>No se pudo mostrar la cartelera</b><p>Algo falló al armar la lista.</p><div class="empty-actions"><button class="ghost" data-act="retry">Reintentar</button></div></div>';
    }
  }
  // Globo del signo "?" de un día con cartelera parcial: al apuntarlo (o enfocarlo con teclado) explica qué significa.
  const dayTip = document.createElement('div');
  dayTip.className = 'daytip';
  dayTip.hidden = true;
  dayTip.setAttribute('aria-hidden', 'true');
  document.body.append(dayTip);
  // Cualquier elemento con data-tip (y data-tip-t de título) muestra este globo; data-tip-kind="err" lo pinta de rojo.
  function showDayTip(btn) {
    dayTip.innerHTML = `<b>${esc(btn.dataset.tipT || '')}</b>${esc(btn.dataset.tip || '')}`;
    dayTip.classList.toggle('err', btn.dataset.tipKind === 'err');
    dayTip.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = dayTip.offsetWidth;
    const left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    dayTip.style.left = left + 'px';
    dayTip.style.top = r.bottom + 8 + 'px';
    dayTip.style.setProperty('--ax', r.left + r.width / 2 - left + 'px');
  }
  const hideDayTip = () => { dayTip.hidden = true; };
  const partialDay = (e) => e.target.closest && e.target.closest('[data-tip]');
  document.addEventListener('pointerover', (e) => { if (e.pointerType === 'touch') return; const b = partialDay(e); if (b) showDayTip(b); });
  document.addEventListener('pointerout', (e) => { if (partialDay(e)) hideDayTip(); });
  document.addEventListener('focusin', (e) => { const b = partialDay(e); if (b && b.matches(':focus-visible')) showDayTip(b); });
  document.addEventListener('focusout', (e) => { if (partialDay(e)) hideDayTip(); });
  window.addEventListener('scroll', hideDayTip, { passive: true });
  // Sin mouse no hay hover: el aviso de datos viejos se muestra y se oculta al tocarlo.
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('[data-tip]')) hideDayTip(); });
  // Abrir y cerrar acordeones con un deslizamiento: la lista se redibuja, así que el cuerpo que se abre crece desde 0 y
  // el que se cierra se repone como "fantasma" que se encoge hasta desaparecer. Sin fundido: solo altura.
  const SLIDE_MS = 480;
  const SLIDE_EASE = 'cubic-bezier(.4, 0, .2, 1)';
  const SLIDE_EASE_BACK = 'cubic-bezier(.8, 0, .6, 1)'; // la curva anterior invertida: cerrar es exactamente abrir al revés
  const slideOk = () => !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let sliding = 0; // mientras algo se desliza no se recalculan los subrayados en cada cuadro (sería medir el layout 60 veces por segundo)
  function slideStart() { sliding++; }
  function slideEnd() { if (--sliding <= 0) { sliding = 0; placeUnderlines(); } }
  function snapshotBody(el) {
    if (!el) return null;
    const h = el.offsetHeight;
    const g = el.cloneNode(true);
    g.removeAttribute('id');
    g.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    g.inert = true;
    g.setAttribute('aria-hidden', 'true');
    // Solo se ve la parte de arriba mientras se encoge: se recortan los cines de más abajo para que el fantasma sea liviano.
    const rows = g.querySelector('.cin-rows');
    if (rows) {
      [...rows.children].slice(14).forEach((n) => n.remove());
      while (rows.nextElementSibling) rows.nextElementSibling.remove();
    }
    return { g, h };
  }
  // Contención: el interior no vuelve a calcular su layout mientras cambia solo la altura de la caja.
  function slide(el, from, to, easing, done) {
    el.style.overflow = 'hidden';
    el.style.contain = 'layout paint';
    slideStart();
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      done();
      slideEnd();
    };
    const an = el.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: SLIDE_MS, easing });
    an.onfinish = an.oncancel = end;
    setTimeout(end, SLIDE_MS + 400); // por si el navegador no llega a terminar la animación (pestaña oculta)
  }
  // Mantiene quieta en pantalla la cabecera tocada mientras el contenido de arriba se encoge o el de abajo crece (sin saltos ni scroll final).
  function holdAnchor(find, y0) {
    if (!slideOk()) return;
    const root = document.documentElement;
    root.classList.add('sliding');
    const t0 = performance.now();
    const step = () => {
      const el = find();
      if (el) {
        const dy = el.getBoundingClientRect().top - y0;
        if (Math.abs(dy) > 0.5) window.scrollBy({ top: dy, left: 0, behavior: 'instant' });
      }
      if (performance.now() - t0 < SLIDE_MS + 60) requestAnimationFrame(step);
      else root.classList.remove('sliding');
    };
    step();
  }
  function slideOpen(el) {
    if (!el || !slideOk()) return;
    slide(el, 0, el.offsetHeight, SLIDE_EASE, () => { el.style.overflow = ''; el.style.contain = ''; });
  }
  function slideClose(snap, after) {
    if (!snap || !after || !slideOk()) return;
    const g = snap.g;
    after.after(g);
    slide(g, snap.h, 0, SLIDE_EASE_BACK, () => g.remove());
  }
  // Reemplaza solo las tarjetas indicadas por su versión recién armada. false si no se pudo (se redibuja todo).
  function swapCards(keys) {
    try {
      const byMovie = groupBy(filtered(), 0);
      const fk = focusSel(document.activeElement);
      const swaps = [];
      for (const key of keys) {
        const mi = DATA.movies.findIndex((m) => m.id === key);
        const old = cardOf(key);
        const list = byMovie.get(mi);
        if (mi < 0 || !old || !list) return false;
        swaps.push([old, movieCard([mi, list]), key]);
      }
      swaps.forEach(([old, html]) => {
        const t = document.createElement('template');
        t.innerHTML = html.trim();
        old.replaceWith(t.content.firstElementChild);
      });
      state.open.forEach(filterRows);
      writeHash(false);
      restoreFocus(fk);
      if (!slideOk()) placeUnderlines();
      return true;
    } catch (err) {
      console.error(err);
      return false;
    }
  }
  const cardOf = (key) => { const h = document.querySelector(`[data-head="${CSS.escape(key)}"]`); return h && h.closest('.card'); };

  // ---------- interacción ----------
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 3500);
  }

  // El botón confirma en su lugar: "Link copiado" con un tilde, y vuelve solo.
  function shareDone(movieId) {
    const b = document.querySelector(`[data-share="${CSS.escape(movieId)}"]`);
    if (!b || b.classList.contains('done')) return;
    const html = b.innerHTML;
    b.classList.add('done');
    b.innerHTML = `${checkIcon}Link copiado`;
    setTimeout(() => {
      b.classList.remove('done');
      b.innerHTML = html;
    }, 2200);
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
        await navigator.share({ title: mv.title, text, url });
        return shareDone(movieId);
      } catch (e) {
        if (e && e.name === 'AbortError') return; // la persona canceló
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copiado');
      shareDone(movieId);
    } catch {
      toast('No se pudo copiar el link');
    }
  }

  // Filtro por zona dentro de la lista de cines de la película (tocar la activa la quita).
  function filterZone(movieId, zone) {
    state.rowZone[movieId] = state.rowZone[movieId] === zone ? '' : zone;
    document.querySelectorAll(`[data-zf="${CSS.escape(movieId)}"]`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.jz === state.rowZone[movieId])));
    filterRows(movieId);
  }

  // Las chapas del resumen abren la tarjeta y llevan a esa misma función dentro de la lista.
  function gotoShow(sk, cardKey) {
    state.open.forEach((x) => { if (!x.startsWith('c-')) state.open.delete(x); });
    state.open.add(cardKey);
    const rci = +sk.split('|')[1];
    if (DATA.movies.some((m) => m.id === cardKey)) state.rowOpen[cardKey] = rci;
    else if (cardKey.startsWith('c-')) { const mv = DATA.movies[+sk.split('|')[2]]; if (mv) state.crowOpen[cardKey] = mv.id; }
    safeRender();
    const find = () => {
      const head = document.querySelector(`[data-head="${CSS.escape(cardKey)}"]`);
      const body = head && head.closest('.card').querySelector('.card-body');
      return body && body.querySelector(`[data-sk="${CSS.escape(sk)}"]`);
    };
    let el = find();
    if (!el) {
      // La cadena elegida en la tarjeta la dejaba afuera: volvemos a "Todas".
      state.chainTab[cardKey] = '';
      state.rowZone[cardKey] = '';
      safeRender();
      el = find();
    }
    if (!el) return;
    const row = el.closest('.cin-row');
    if (row && row.hidden) {
      // Cine fuera de los primeros de la lista, o filtrado por la búsqueda de la tarjeta.
      state.moreRows.add(cardKey);
      state.cinQ[cardKey] = '';
      state.rowZone[cardKey] = '';
      safeRender();
      el = find() || el;
    }
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1800);
  }

  document.addEventListener('click', (e) => {
    const zf = e.target.closest('[data-zf]');
    if (zf) return filterZone(zf.dataset.zf, zf.dataset.jz);
    const rw = e.target.closest('[data-row]');
    if (rw) {
      const [mid, ci] = rw.dataset.row.split('|');
      const wasOpen = rw.getAttribute('aria-expanded') === 'true';
      const oldRow = document.querySelector(`[data-rows="${CSS.escape(mid)}"] .cin-row[data-open]`);
      const oldKey = oldRow && oldRow.querySelector('.row-toggle').dataset.row;
      const snap = oldRow && snapshotBody(oldRow.querySelector('.row-body'));
      const y0 = rw.getBoundingClientRect().top;
      state.rowOpen[mid] = wasOpen ? -1 : +ci;
      // Camino rápido: solo se tocan las dos filas involucradas, sin redibujar la lista entera.
      const sec = (k) => { const b = document.querySelector(`[data-row="${CSS.escape(k)}"]`); return b && b.closest('.cin-row'); };
      const newRow = rw.closest('.cin-row');
      let list = null;
      if (!wasOpen && newRow) list = filtered().filter((s) => DATA.movies[s[0]].id === mid && s[1] === +ci);
      if (newRow && (wasOpen || (list && list.length))) {
        const setOpen = (row, on) => {
          row.toggleAttribute('data-open', on);
          row.querySelector('.row-toggle').setAttribute('aria-expanded', String(on));
          const b = row.querySelector('.row-body');
          if (!on && b) b.remove();
        };
        if (oldRow) setOpen(oldRow, false);
        if (!wasOpen) {
          setOpen(newRow, true);
          const cin = DATA.cinemas[+ci];
          newRow.querySelector('.row-h').insertAdjacentHTML('afterend', `<div class="row-body" id="r-${esc(mid)}-${ci}"><div class="row-links">${cinLinks(cin)}</div>${groupedTimes(list)}</div>`);
        }
      } else safeRender();
      if (snap && oldKey) { const s = sec(oldKey); slideClose(snap, s && s.querySelector('.row-h')); }
      if (!wasOpen) { const s = sec(rw.dataset.row); slideOpen(s && s.querySelector('.row-body')); }
      holdAnchor(() => document.querySelector(`[data-row="${CSS.escape(rw.dataset.row)}"]`), y0);
      return;
    }
    const cr = e.target.closest('[data-crow]');
    if (cr) {
      // Película dentro de la tarjeta de un cine: mismo acordeón que los cines dentro de una película (uno abierto a la vez).
      const [ck, mid] = cr.dataset.crow.split('|');
      const wasOpen = cr.getAttribute('aria-expanded') === 'true';
      const wrap = cr.closest('.cin-rows');
      const oldRow = wrap && wrap.querySelector('.cin-row[data-open]');
      const oldKey = oldRow && oldRow.querySelector('.row-toggle').dataset.crow;
      const snap = oldRow && snapshotBody(oldRow.querySelector('.row-body'));
      const y0 = cr.getBoundingClientRect().top;
      state.crowOpen[ck] = wasOpen ? '' : mid;
      const newRow = cr.closest('.cin-row');
      const cin = DATA.cinemas.find((c) => 'c-' + c.id === ck);
      let list = null;
      if (!wasOpen && cin) list = filtered().filter((s) => DATA.cinemas[s[1]] === cin && DATA.movies[s[0]].id === mid);
      if (newRow && (wasOpen || (list && list.length))) {
        const setOpen = (row, on) => {
          row.toggleAttribute('data-open', on);
          row.querySelector('.row-toggle').setAttribute('aria-expanded', String(on));
          const b = row.querySelector('.row-body');
          if (!on && b) b.remove();
        };
        if (oldRow) setOpen(oldRow, false);
        if (!wasOpen) {
          setOpen(newRow, true);
          newRow.querySelector('.row-h').insertAdjacentHTML('afterend', `<div class="row-body" id="${esc(cr.getAttribute('aria-controls'))}">${synHTML(DATA.movies.find((m) => m.id === mid))}${groupedTimes(list)}</div>`);
        }
      } else safeRender();
      const sec = (k) => { const b = document.querySelector(`[data-crow="${CSS.escape(k)}"]`); return b && b.closest('.cin-row'); };
      if (snap && oldKey) { const o = sec(oldKey); slideClose(snap, o && o.querySelector('.row-h')); }
      if (!wasOpen) { const o = sec(cr.dataset.crow); slideOpen(o && o.querySelector('.row-body')); }
      holdAnchor(() => document.querySelector(`[data-crow="${CSS.escape(cr.dataset.crow)}"]`), y0);
      return;
    }
    const g = e.target.closest('[data-goto]');
    if (g) return gotoShow(g.dataset.goto, g.dataset.card);
    if (e.target.closest('a') || e.target.closest('.next')) return;
    const t = e.target.closest('button, [data-head]');
    if (!t) return;
    const d = t.dataset;
    let reveal = null;
    const closing = []; // cuerpos de tarjetas que se cierran con este clic
    let newKey = null; // tarjeta que se abre con este clic
    let anchor = null; // cabecera tocada: se mantiene quieta en pantalla
    let fast = false; // solo cambian tarjetas de película: se reemplazan esas, no toda la lista
    const inSheet = !!t.closest('#sheet');
    if (d.day) {
      state.day = d.day;
      if (d.day !== NOW.date) state.now = false;
      pushNext = true;
    } else if (d.zone) {
      state.zones.has(d.zone) ? state.zones.delete(d.zone) : state.zones.add(d.zone);
      state.restored = false;
      savePrefs();
    } else if (d.lang !== undefined) {
      state.lang = d.lang;
      state.restored = false;
      savePrefs();
    } else if (d.chain) {
      state.chains.has(d.chain) ? state.chains.delete(d.chain) : state.chains.add(d.chain);
      state.restored = false;
      savePrefs();
    } else if (d.fmt !== undefined) state.fmt = d.fmt;
    else if (d.from !== undefined) state.from = d.from;
    else if (d.view) {
      state.view = d.view;
      pushNext = true;
    } else if (d.cardChain !== undefined) state.chainTab[d.cardChain] = d.val;
    else if (d.more) state.moreRows.add(d.more);
    else if (d.toggle || d.head) {
      const k = d.toggle || d.head;
      fast = state.view === 'movies' && !inSheet && !k.startsWith('c-');
      const isCk = (x) => x.startsWith('c-');
      const oldKeys = [...state.open].filter((x) => isCk(x) === isCk(k));
      oldKeys.forEach((x) => { const c = cardOf(x); if (c) closing.push({ key: x, snap: snapshotBody(c.querySelector(':scope > .card-body')) }); });
      newKey = state.open.has(k) ? null : k;
      if (!t.classList.contains('pin-bar')) { const he = document.querySelector(`[data-head="${CSS.escape(k)}"]`); if (he) anchor = { k, y0: he.getBoundingClientRect().top }; }
      // Una tarjeta abierta a la vez por vista: abrir una cierra la otra.
      if (state.open.has(k)) {
        state.open.delete(k);
        if (t.classList.contains('pin-bar')) reveal = k; // cerrada desde la barra fija: volvemos a su cabecera
      }
      else {
        const isC = (x) => x.startsWith('c-');
        [...state.open].forEach((x) => { if (isC(x) === isC(k)) state.open.delete(x); });
        state.open.add(k);
      }
    } else if (d.share) return share(d.share);
    else if (d.drop) {
      applyDrop(d.drop);
      savePrefs();
    }
    else if (d.act === 'tip') {
      if (dayTip.hidden) showDayTip(t); else hideDayTip();
      return;
    } else if (d.act === 'cov') {
      openCov();
      return;
    } else if (d.act === 'cov-close') {
      closeCov();
      return;
    } else if (d.act === 'sheet') {
      openSheet();
      return;
    } else if (d.act === 'now') {
      state.now = !state.now;
      if (state.now) state.day = NOW.date;
      state.restored = false;
    } else if (d.act === 'retry') {
      if (DATA) refresh().then((ok) => { if (!ok) safeRender(); });
      else load();
      return;
    } else if (t.id === 'updated') {
      toast('Actualizando…');
      refresh().then((ok) => toast(ok ? 'Cartelera al día' : 'No se pudo actualizar: sigo con lo último'));
      return;
    } else if (t.id === 'sheet-done') {
      if (!t.dataset.zero) {
        closeSheet();
        return;
      }
      clearSheetFilters();
      savePrefs();
    } else if (t.id === 'reset') {
      clearSheetFilters();
      savePrefs();
    } else if (d.act === 'clear') {
      clearFilters();
      savePrefs();
    } else return;
    if (inSheet) {
      NOW = nowAR();
      renderSheet();
    }
    if (!(fast && swapCards([...closing.map((c) => c.key), newKey].filter(Boolean)))) safeRender();
    closing.forEach(({ key, snap }) => { const c = cardOf(key); slideClose(snap, c && c.querySelector('.card-head')); });
    if (newKey) { const c = cardOf(newKey); slideOpen(c && c.querySelector(':scope > .card-body')); }
    if (anchor) holdAnchor(() => document.querySelector(`[data-head="${CSS.escape(anchor.k)}"]`), anchor.y0);
    if (reveal) {
      // Cerrada desde la barra fija: con la animación terminada, se vuelve a su cabecera.
      setTimeout(() => {
        const h = document.querySelector(`[data-head="${CSS.escape(reveal)}"]`);
        const c = h && h.closest('.card');
        if (c && c.getBoundingClientRect().top < 80) c.scrollIntoView({ block: 'start', behavior: slideOk() ? 'smooth' : 'auto' });
      }, slideOk() ? SLIDE_MS + 30 : 0);
    }
  });
  $('#sheet').addEventListener('click', (e) => {
    if (e.target.id === 'sheet') closeSheet();
  });
  $('#covmodal').addEventListener('click', (e) => {
    if (e.target.id === 'covmodal') closeCov();
  });
  document.addEventListener('keydown', (e) => {
    const cm = $('#covmodal');
    const sh = cm.hidden ? $('#sheet') : cm;
    if (sh.hidden) return;
    if (e.key === 'Escape') {
      if (sh === cm) closeCov();
      else closeSheet();
      return;
    }
    if (e.key !== 'Tab') return;
    // El foco no sale de la hoja mientras está abierta.
    const f = [...sh.querySelectorAll('button:not([disabled])')];
    if (!f.length) return;
    const a = document.activeElement;
    if (e.shiftKey && (a === f[0] || a === $('#sheet-title') || a === $('#cov-title') || !sh.contains(a))) {
      f[f.length - 1].focus();
      e.preventDefault();
    } else if (!e.shiftKey && (a === f[f.length - 1] || !sh.contains(a))) {
      f[0].focus();
      e.preventDefault();
    }
  });
  // Atrás cierra la hoja o deshace el último cambio de día/vista, en vez de salir del sitio.
  window.addEventListener('popstate', () => {
    // Cerrar la hoja no deshace nada: el estado en memoria es el vigente; la URL se reescribe a ese estado.
    if (!$('#sheet').hidden || sheetPopPending) {
      sheetPopPending = false;
      if (!$('#sheet').hidden) closeSheet(true);
      if (DATA) writeHash(false);
      return;
    }
    if (!DATA) return;
    readHash();
    $('#q').value = state.q;
    safeRender();
  });

  // Filtra los cines de una película sin volver a dibujar la tarjeta.
  function filterRows(movieId) {
    const wrap = document.querySelector(`[data-rows="${CSS.escape(movieId)}"]`);
    if (!wrap) return;
    const q = norm(state.cinQ[movieId] || '').trim();
    const rowEls = [...wrap.children].filter((el) => !el.classList.contains('zone-sub'));
    const zf = state.rowZone[movieId] || '';
    const limited = !q && !zf && !state.moreRows.has(movieId) && rowEls.length > ROW_LIMIT;
    let visible = 0;
    let idx = 0;
    let head = null;
    let headHasRow = false;
    const flush = () => { if (head) head.hidden = !headHasRow; };
    [...wrap.children].forEach((el) => {
      if (el.classList.contains('zone-sub')) {
        flush();
        head = el;
        headHasRow = false;
      } else {
        const show = (!q || (el.dataset.q || '').includes(q)) && (!zf || el.dataset.z === zf) && (!limited || idx < ROW_LIMIT);
        idx++;
        el.hidden = !show;
        if (show) {
          visible++;
          headHasRow = true;
        }
      }
    });
    flush();
    const empty = document.querySelector(`[data-cin-empty="${CSS.escape(movieId)}"]`);
    if (empty) empty.hidden = visible > 0;
    const more = document.querySelector(`[data-more="${CSS.escape(movieId)}"]`);
    if (more) more.hidden = !limited;
  }
  document.addEventListener('input', (e) => {
    const id = e.target.dataset && e.target.dataset.cinSearch;
    if (!id) return;
    state.cinQ[id] = e.target.value;
    filterRows(id);
  });

  let qTimer;
  $('#q').addEventListener('input', (e) => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      state.q = e.target.value;
      if (DATA) safeRender();
    }, 120);
  });

  // Póster que no carga: lo reemplazamos por las iniciales (sin handlers en línea).
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || img.dataset.initials === undefined) return;
      const ph = document.createElement('div');
      ph.className = img.className + ' ph';
      ph.setAttribute('aria-hidden', 'true');
      ph.textContent = img.dataset.initials;
      img.replaceWith(ph);
    },
    true,
  );

  // ---------- barra de controles: siempre fija; al bajar pasa a una versión reducida ----------
  const controls = $('.controls');
  const COMPACT_ON = 160; // scroll a partir del cual se reduce
  const COMPACT_OFF = 70; // y al que vuelve a la versión completa (histéresis: sin parpadeo)
  function setCtrlH() {
    document.documentElement.style.setProperty('--ctrl-h', controls.offsetHeight + 'px');
  }
  // La versión reducida es más baja: el margen inferior compensa la diferencia para que el contenido no salte.
  function setCompact(on) {
    if (controls.classList.contains('compact') === on) return;
    let delta = 0;
    if (on) {
      // Medimos ambas versiones sin animar; después se vuelve a la actual y se anima de verdad.
      controls.classList.add('measuring');
      controls.style.marginBottom = '';
      const full = controls.offsetHeight;
      controls.classList.add('compact');
      delta = Math.max(0, full - controls.offsetHeight);
      controls.classList.remove('compact');
      controls.offsetHeight; // fija el estado completo antes de animar
      controls.classList.remove('measuring');
    }
    controls.classList.toggle('compact', on);
    controls.style.marginBottom = on ? delta + 'px' : '';
    // --ctrl-h se actualiza cuando termina la animación (antes la altura todavía está a mitad de camino).
    clearTimeout(setCompact.t);
    setCompact.t = setTimeout(setCtrlH, 360);
  }
  const syncCompact = () => setCompact(window.scrollY > (controls.classList.contains('compact') ? COMPACT_OFF : COMPACT_ON));
  window.addEventListener('scroll', syncCompact, { passive: true });
  syncCompact();
  // Barra fija de la película abierta: aparece cuando su cabecera ya salió de pantalla.
  let pinRaf = 0;
  const pinnedNow = new Set(); // películas cuya barra estaba fija antes de volver a dibujar la lista
  function updatePins() {
    pinRaf = 0;
    const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ctrl-h')) || 0;
    const seen = new Set();
    document.querySelectorAll('.card[data-open] .pin-bar').forEach((b) => {
      const head = b.closest('.card').querySelector('.card-head');
      const id = head.dataset.head;
      const on = head.getBoundingClientRect().bottom < top + 8;
      // Al redibujar la lista la barra es un elemento nuevo: si ya estaba fija, vuelve fija y sin animar (evita el destello).
      if (on && !b.classList.contains('pinned') && pinnedNow.has(id)) {
        b.style.transition = 'none';
        b.classList.add('pinned');
        b.offsetHeight;
        requestAnimationFrame(() => { b.style.transition = ''; });
      } else b.classList.toggle('pinned', on);
      b.tabIndex = on ? 0 : -1;
      if (on) seen.add(id);
    });
    pinnedNow.clear();
    seen.forEach((id) => pinnedNow.add(id));
  }
  const queuePins = () => { if (!pinRaf) pinRaf = requestAnimationFrame(updatePins); };
  window.addEventListener('scroll', queuePins, { passive: true });
  window.addEventListener('resize', queuePins);
  // Tras redibujar, antes de pintar: la barra no llega a mostrarse apagada ni a hacer fundido.
  new MutationObserver(updatePins).observe($('#list'), { childList: true });
  window.addEventListener('resize', () => {
    setCtrlH();
  });

  // Los saltos de línea cambian con el ancho y cuando llega la tipografía.
  new ResizeObserver(() => { if (!sliding) placeUnderlines(); }).observe($('#list'));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(placeUnderlines);

  // ---------- carga ----------
  async function fetchData() {
    const res = await fetch('data.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    offline = res.headers.get('x-erizo-cache') === '1';
    return res.json();
  }
  function setData(d) {
    DATA = d;
    DATA.today = nowAR().date;
    DATA.movies.forEach((m) => (m._q = norm(m.title + ' ' + (m.original || ''))));
    DATA.cinemas.forEach((c) => (c._q = norm(c.name + ' ' + c.area)));
  }
  async function load() {
    readHash();
    $('#q').value = state.q;
    $('#list').setAttribute('aria-busy', 'true');
    $('#list').innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div>';
    $('#updated').textContent = 'Cargando…';
    try {
      setData(await fetchData());
    } catch (err) {
      const http = err && /^HTTP/.test(err.message);
      $('#list').removeAttribute('aria-busy');
      $('#list').innerHTML = `<div class="empty"><b>No se pudo cargar la cartelera</b><p>${http ? 'El servicio no responde ahora. Probá de nuevo en unos minutos.' : 'Revisá tu conexión y probá de nuevo.'}</p><div class="empty-actions"><button class="ghost" data-act="retry">Reintentar</button></div></div>`;
      $('#updated').textContent = http ? 'Sin servicio' : 'Sin conexión';
      return;
    }
    lastFetch = Date.now();
    renderFoot();
    safeRender();
    // Un link compartido a una película: la mostramos, no la dejamos perdida en la lista.
    const first = state.view === 'movies' && [...state.open][0];
    const card = first && document.querySelector(`[data-head="${CSS.escape(first)}"]`);
    if (card) card.closest('.card').scrollIntoView({ block: 'start' });
  }
  // Una pestaña que quedó abierta muestra datos viejos: al volver, refrescamos.
  async function refresh() {
    try {
      const d = await fetchData();
      setData(d);
      lastFetch = Date.now();
      renderFoot();
      safeRender();
      return true;
    } catch {
      return false; // seguimos con lo que hay; el aviso de antigüedad ya lo dice
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && DATA && Date.now() - lastFetch > REFETCH_AFTER_MS) refresh();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && DATA) refresh();
  });
  setInterval(() => {
    if (DATA && !document.hidden) renderFresh(lastShows);
  }, 60000);

  load();

  // Pantalla de inicio: se muestra siempre; mientras tanto la cartelera ya se carga atrás. El botón (o Enter/Esc) entra.
  (() => {
    const intro = $('#intro');
    if (!intro) return;
    const cta = $('#intro-cta');
    // Las dos frases se escriben letra por letra (cada letra, un <span> con su demora).
    intro.querySelectorAll('.l1, .l2 span').forEach((el) => {
      el.innerHTML = [...el.textContent].map((ch, i) => `<span class="ch" style="--i:${i}">${ch === ' ' ? ' ' : esc(ch)}</span>`).join('');
    });
    const still = INERT_SEL.map((x) => $(x)).filter(Boolean);
    document.body.classList.add('lock');
    still.forEach((el) => { el.inert = true; });
    intro.focus({ preventScroll: true });
    // Fluido: una simulación chica (Stam, "stable fluids") donde el mouse empuja el líquido y le deja tinta ámbar. La tinta se disuelve
    // despacio, así que el movimiento sigue un rato después de soltar. Corre en una grilla de baja resolución que el canvas estira suave.
    const cv = intro.querySelector('.intro-fluid');
    if (cv && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const ctx = cv.getContext('2d');
      let NX = 0, NY = 0, W = 0, K = 1, u, v, u0, v0, d, d0, img, sim, sctx;
      const IX = (i, j) => i + W * j;
      const setup = () => {
        NX = Math.max(24, Math.min(180, Math.round(innerWidth / 6)));
        NY = Math.max(24, Math.min(180, Math.round(innerHeight / 6)));
        W = NX + 2;
        const n = W * (NY + 2);
        u = new Float32Array(n); v = new Float32Array(n); u0 = new Float32Array(n); v0 = new Float32Array(n);
        d = new Float32Array(n); d0 = new Float32Array(n);
        K = (9 * NX) / innerWidth; // el radio y el paso de las salpicaduras se miden en píxeles, no en celdas
        // Se simula en grilla chica pero se dibuja a media resolución con suavizado de calidad: sin pixelado.
        cv.width = Math.round(innerWidth / 2); cv.height = Math.round(innerHeight / 2);
        sim = document.createElement('canvas'); sim.width = NX; sim.height = NY;
        sctx = sim.getContext('2d');
        img = sctx.createImageData(NX, NY);
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      };
      const bounds = (b, x) => {
        for (let i = 1; i <= NX; i++) { x[IX(i, 0)] = b === 2 ? -x[IX(i, 1)] : x[IX(i, 1)]; x[IX(i, NY + 1)] = b === 2 ? -x[IX(i, NY)] : x[IX(i, NY)]; }
        for (let j = 1; j <= NY; j++) { x[IX(0, j)] = b === 1 ? -x[IX(1, j)] : x[IX(1, j)]; x[IX(NX + 1, j)] = b === 1 ? -x[IX(NX, j)] : x[IX(NX, j)]; }
      };
      const advect = (b, dst, src, uu, vv, dt) => {
        const dx = dt * NX, dy = dt * NY;
        for (let j = 1; j <= NY; j++) for (let i = 1; i <= NX; i++) {
          let x = i - dx * uu[IX(i, j)], y = j - dy * vv[IX(i, j)];
          x = Math.max(0.5, Math.min(NX + 0.5, x)); y = Math.max(0.5, Math.min(NY + 0.5, y));
          const i0 = x | 0, j0 = y | 0, s1 = x - i0, s0 = 1 - s1, t1 = y - j0, t0 = 1 - t1;
          dst[IX(i, j)] = s0 * (t0 * src[IX(i0, j0)] + t1 * src[IX(i0, j0 + 1)]) + s1 * (t0 * src[IX(i0 + 1, j0)] + t1 * src[IX(i0 + 1, j0 + 1)]);
        }
        bounds(b, dst);
      };
      const project = (uu, vv, p, div) => {
        const h = 1 / Math.max(NX, NY);
        for (let j = 1; j <= NY; j++) for (let i = 1; i <= NX; i++) {
          div[IX(i, j)] = -0.5 * h * (uu[IX(i + 1, j)] - uu[IX(i - 1, j)] + vv[IX(i, j + 1)] - vv[IX(i, j - 1)]);
          p[IX(i, j)] = 0;
        }
        bounds(0, div); bounds(0, p);
        for (let k = 0; k < 14; k++) {
          for (let j = 1; j <= NY; j++) for (let i = 1; i <= NX; i++) p[IX(i, j)] = (div[IX(i, j)] + p[IX(i - 1, j)] + p[IX(i + 1, j)] + p[IX(i, j - 1)] + p[IX(i, j + 1)]) / 4;
          bounds(0, p);
        }
        for (let j = 1; j <= NY; j++) for (let i = 1; i <= NX; i++) {
          uu[IX(i, j)] -= 0.5 * (p[IX(i + 1, j)] - p[IX(i - 1, j)]) / h;
          vv[IX(i, j)] -= 0.5 * (p[IX(i, j + 1)] - p[IX(i, j - 1)]) / h;
        }
        bounds(1, uu); bounds(2, vv);
      };
      let raf = 0, prevT = 0, last = null, quiet = false;
      const step = (dt, decay) => {
        advect(1, u0, u, u, v, dt); advect(2, v0, v, u, v, dt);
        [u, u0] = [u0, u]; [v, v0] = [v0, v];
        project(u, v, u0, v0);
        advect(0, d0, d, u, v, dt);
        [d, d0] = [d0, d];
        let max = 0;
        for (let k = 0; k < d.length; k++) {
          d[k] *= decay; u[k] *= 0.992; v[k] *= 0.992;
          if (d[k] > max) max = d[k];
        }
        return max;
      };
      const paint = () => {
        const px = img.data;
        for (let j = 1; j <= NY; j++) for (let i = 1; i <= NX; i++) {
          const dd = d[IX(i, j)], o = ((j - 1) * NX + (i - 1)) * 4;
          const a = 1 - Math.exp(-1.5 * dd); // tinta -> opacidad, sin cortes
          const hot = Math.min(1, dd * 0.4); // el centro apenas se aclara
          // mismos tonos ámbar pero bien oscuros y de baja opacidad: se insinúa, no brilla
          px[o] = 150 + 34 * hot; px[o + 1] = 88 + 34 * hot; px[o + 2] = 24 + 16 * hot; px[o + 3] = Math.min(105, a * 140);
        }
        sctx.putImageData(img, 0, 0);
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.drawImage(sim, 0, 0, cv.width, cv.height);
      };
      const frame = (t) => {
        const dtMs = Math.min(40, t - (prevT || t - 16));
        prevT = t;
        // La tinta se disuelve de a poco (vida media de ~1 s) y el tiempo manda: igual de lenta en cualquier pantalla.
        const max = step(0.12 * (dtMs / 16), Math.pow(0.988, dtMs / 16));
        paint();
        if (max < 0.004 && quiet) { ctx.clearRect(0, 0, cv.width, cv.height); raf = 0; prevT = 0; return; }
        raf = requestAnimationFrame(frame);
      };
      setup();
      addEventListener('resize', () => { setup(); });
      const splat = (cx, cy, vx, vy, amount) => {
        const r = 3.2 * K;
        for (let j = Math.max(1, Math.floor(cy - r * 2)); j <= Math.min(NY, Math.ceil(cy + r * 2)); j++) for (let i = Math.max(1, Math.floor(cx - r * 2)); i <= Math.min(NX, Math.ceil(cx + r * 2)); i++) {
          const g = Math.exp(-(((i - cx) ** 2 + (j - cy) ** 2) / (r * r)));
          d[IX(i, j)] += amount * g;
          u[IX(i, j)] += vx * g; v[IX(i, j)] += vy * g;
        }
      };
      intro.addEventListener('pointermove', (e) => {
        const cx = (e.clientX / innerWidth) * NX, cy = (e.clientY / innerHeight) * NY;
        if (last) {
          const dx = cx - last.x, dy = cy - last.y, sp = Math.hypot(dx, dy);
          const n = Math.max(1, Math.ceil(sp / (1.5 * K)));
          for (let k = 1; k <= n; k++) splat(last.x + (dx * k) / n, last.y + (dy * k) / n, (dx / NX) * 9, (dy / NY) * 9, Math.min(0.55, 0.12 + sp * 0.05));
        }
        last = { x: cx, y: cy };
        quiet = false;
        clearTimeout(frame.q);
        frame.q = setTimeout(() => { quiet = true; }, 250);
        if (!raf) raf = requestAnimationFrame(frame);
      });
      intro.addEventListener('pointerleave', () => { last = null; quiet = true; });
    }
    const skip = () => { intro.classList.add('skip'); cta.focus({ preventScroll: true }); };
    const enter = () => {
      if (intro.classList.contains('leaving')) return;
      intro.classList.add('leaving');
      document.body.classList.remove('lock');
      still.forEach((el) => { el.inert = false; });
      setTimeout(() => intro.remove(), 600);
    };
    intro.addEventListener('click', (e) => { if (e.target.closest('#intro-cta')) enter(); else skip(); });
    cta.addEventListener('animationend', (e) => { if (e.animationName === 'i-rise') cta.focus({ preventScroll: true }); });
    document.addEventListener('keydown', (e) => {
      if (!document.body.contains(intro) || intro.classList.contains('leaving')) return;
      if (e.key === 'Escape') enter();
      else if ((e.key === 'Enter' || e.key === ' ') && document.activeElement === intro) { e.preventDefault(); skip(); }
    });
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) cta.focus({ preventScroll: true });
  })();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
