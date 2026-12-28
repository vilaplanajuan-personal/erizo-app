// Normalización compartida: títulos, formatos e idiomas de todas las cadenas
// a un mismo vocabulario. Sin dependencias, también corre en el navegador.

const strip = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

// Palabras de formato que algunas cadenas meten en el título.
const FORMAT_WORDS =
  /\b(infinity vision|imax|4dx|4d e-?motion|4d|3d|2d|xd|d-?box|premier|comfort( plus)?|platinum|superseat|xtremo|dolby( atmos)?|subtitulada|doblada|castellano|espanol)\b/g;

export function titleKey(title) {
  return strip(title)
    .replace(FORMAT_WORDS, ' ')
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/^\s*(los|las|el|la|the)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanTitle(title) {
  // Saca sufijos de formato ("Avengers: Doomsday Infinity Vision").
  return String(title || '')
    .replace(/\s+(infinity vision|imax|4dx|3d|2d)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const EXPERIENCES = [
  [/imax/i, 'IMAX'],
  [/infinity|\biv\b/i, 'Infinity'],
  [/4dx|4d|e-?motion/i, '4D'],
  [/\bxd\b/i, 'XD'],
  [/d-?box/i, 'D-BOX'],
  [/platinum/i, 'Platinum'],
  [/premier|\bpre\b/i, 'Premier'],
  [/comfort/i, 'Comfort'],
  [/superseat/i, 'Superseat'],
  [/xtremo/i, 'Xtremo'],
];

export function normFormat(raw) {
  const s = String(raw || '');
  const dim = /3d/i.test(s) ? '3D' : '2D';
  const tags = [];
  for (const [re, name] of EXPERIENCES) if (re.test(s) && !tags.includes(name)) tags.push(name);
  return { dim, tags, label: [...tags, dim].join(' ') };
}

export function normLang(raw) {
  const s = strip(raw);
  if (/sub/.test(s)) return 'SUB';
  if (/dob|cast|esp|spa/.test(s)) return 'CAST';
  if (/ing|eng|orig|vo/.test(s)) return 'SUB';
  return s ? s.toUpperCase().slice(0, 4) : '';
}

const isAllCaps = (s) => s === s.toUpperCase() && /[A-Z]/.test(s);

export function bestTitle(candidates) {
  const list = [...candidates].map(cleanTitle).filter(Boolean);
  const nice = list.filter((t) => !isAllCaps(t));
  const pool = nice.length ? nice : list.map((t) => t.charAt(0) + t.slice(1).toLowerCase());
  // El más largo suele ser el completo (algunas cadenas truncan).
  return pool.sort((a, b) => b.length - a.length)[0] || '';
}

// Junta claves que son la misma película con el título truncado
// ("juegos del hambre amanecer" ⊂ "juegos del hambre amanecer en la cosecha").
export function mergeKeys(keys) {
  const sorted = [...new Set(keys)].sort((a, b) => b.length - a.length);
  const map = {};
  for (const k of sorted) {
    const target = sorted.find(
      (o) =>
        o.length > k.length &&
        map[o] === o &&
        k.split(' ').length >= 2 &&
        k.length >= o.length * 0.5 &&
        (o + ' ').startsWith(k + ' ') &&
        !/^\s*(\d|[ivx]+\b|parte|part)/.test(o.slice(k.length)),
    );
    map[k] = target || k;
  }
  return map;
}
