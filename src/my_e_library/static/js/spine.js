// Bir kitabın sırtı: ölçü, renk, süs ve yazı. Aynı kitap her açılışta aynı görünür.
import { el, surname, UNKNOWN_AUTHOR } from './text.js';

/* ---------- Ölçü ---------- */

/** Sayfa sayısından sırt kalınlığı (px). Sayfayla hep artar; 60 → 25, 200 → 41, 400 → 59, 1000 → 100. */
export function thickness(pages) {
  const raw = 12 + 0.8 * Math.max(1, pages) ** 0.68;
  if (raw < 26) return 20 + 6 * (raw / 26) ** 2;
  return raw <= 150 ? raw : 150 + 40 * (1 - Math.exp(-(raw - 150) / 90));
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function random(seedText) {
  let a = hash(seedText);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- Renk ---------- */

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const css = (c) => `rgb(${c.map((v) => Math.round(v)).join(' ')})`;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function luminance(c) {
  const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

const BLACK = [18, 10, 6];
const INK = [34, 20, 12];
const IVORY = [250, 241, 220];
const GOLD = [238, 208, 138];
// Kapağı ya da rengi olmayan kitaplar için eski cilt bezi renkleri.
const CLOTH = ['#6e2430', '#234b45', '#2a3f63', '#7a4a24', '#54603a', '#5a3550', '#8c3f2a', '#b99a63', '#37474f', '#3f2f28'].map(rgb);
const LEATHER_LABEL = ['#5d1620', '#17342c', '#1c1512', '#1d2947'].map(rgb);

function palette(book, r) {
  let base = /^#[0-9a-f]{6}$/i.test(book.color ?? '') ? rgb(book.color) : CLOTH[Math.floor(r() * CLOTH.length)];
  if (luminance(base) > 0.72) base = mix(base, [205, 184, 146], 0.4);   // bembeyaz sırt parlamasın
  if (luminance(base) < 0.012) base = mix(base, [92, 72, 60], 0.32);    // kapkara sırt rafta kaybolmasın
  base = mix(base, [120, 84, 54], 0.07);                                // hepsi aynı ışıkta dursun
  let ink;
  if (luminance(base) > 0.3) ink = INK;
  else {
    ink = r() < 0.62 ? GOLD : IVORY;
    while (contrast(base, ink) < 6) base = mix(base, BLACK, 0.06);
  }
  return { base, ink };
}

/* ---------- Yazı ölçümü ---------- */

const pen = document.createElement('canvas').getContext('2d');
const widths = new Map();
/** 1px'lik yazı boyuna göre genişlik. */
function measure(text, font) {
  const key = `${font.weight}|${font.family}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    if (widths.size > 20000) widths.clear();
    pen.font = `${font.weight} 100px ${font.family}`;
    w = pen.measureText(text).width / 100;
    widths.set(key, w);
  }
  return w;
}

function wrap(words, limit, font) {
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next, font) > limit) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function clip(text, limit, font) {
  if (measure(text, font) <= limit) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && measure(`${chars.join('').trimEnd()}…`, font) > limit) chars.pop();
  return `${chars.join('').replace(/[\s,;:.]+$/, '')}…`;
}

const LEADING = 1.1;

/** Metni verilen uzunluk × enine sığan en büyük boyda satırlara böler; sığmazsa kısaltır. */
function fit(text, font, length, cross, max, min, maxLines = 4) {
  const words = text.split(/\s+/).filter(Boolean);
  for (let size = max; size >= min; size -= 0.5) {
    const limit = length / size;
    if (words.some((w) => measure(w, font) > limit)) continue;
    const allowed = Math.min(maxLines, Math.floor(cross / (size * LEADING)));
    let lines = wrap(words, limit, font);
    if (lines.length > allowed) continue;
    if (lines.length > 1) { // satırları dengele
      for (let t = 0.95; t > 0.5; t -= 0.05) {
        const tighter = wrap(words, limit * t, font);
        if (tighter.length > lines.length || tighter.some((l) => measure(l, font) > limit * t)) break;
        lines = tighter;
      }
    }
    return { size, lines, whole: true };
  }
  const limit = length / min;
  const allowed = Math.max(1, Math.min(maxLines, Math.floor(cross / (min * LEADING))));
  const all = wrap(words, limit, font);
  const lines = all.slice(0, allowed);
  if (all.length > allowed) lines[allowed - 1] = all.slice(allowed - 1).join(' ');
  return { size: min, lines: lines.map((l) => clip(l, limit, font)), whole: false };
}

/** "Ad: uzun alt başlık" sığmıyorsa önce alt başlıktan vazgeçer. */
function fitTitle(title, font, length, cross, max, min, maxLines) {
  const comfortable = Math.min(max, min + 2.5);
  const full = fit(title, font, length, cross, max, comfortable, maxLines);
  if (full.whole) return full;
  const main = title.split(/\s*[:;(]\s*|\s+[–—-]\s+/)[0].trim();
  if (main.length >= 3 && main !== title) return fit(main, font, length, cross, max, min, maxLines);
  return fit(title, font, length, cross, comfortable, min, maxLines);
}

/* ---------- Biçim ---------- */

const FONTS = {
  baskerville: 'Baskerville, "Libre Baskerville", Georgia, serif',
  hoefler: '"Hoefler Text", Garamond, "EB Garamond", Georgia, serif',
  iowan: '"Iowan Old Style", Palatino, "Palatino Linotype", Georgia, serif',
  cochin: 'Cochin, "Book Antiqua", Georgia, serif',
  didot: '"Bodoni 72", Didot, "Playfair Display", Georgia, serif',
  caslon: '"Big Caslon", "Libre Caslon Text", Georgia, serif',
  rockwell: 'Rockwell, "Roboto Slab", Georgia, serif',
  futura: 'Futura, "Century Gothic", "Trebuchet MS", sans-serif',
  avenir: '"Avenir Next Condensed", "Arial Narrow", "Roboto Condensed", sans-serif',
};
const CLASSIC = ['baskerville', 'hoefler', 'iowan', 'cochin', 'caslon'];
const MODERN = ['futura', 'avenir', 'rockwell', 'didot', 'iowan'];

// Bölgeler sırt boyunun oranıdır: [baş, son].
const STYLES = {
  cloth:   { title: [0.1, 0.68], author: [0.7, 0.9], fonts: CLASSIC, weight: 600 },
  leather: { title: [0.175, 0.585], author: [0.645, 0.86], fonts: CLASSIC, weight: 600 },
  label:   { title: [0.13, 0.59], author: [0.66, 0.92], fonts: CLASSIC, weight: 600 },
  band:    { title: [0.24, 0.7], author: [0.76, 0.95], fonts: MODERN, weight: 600 },
  jacket:  { title: [0.05, 0.6], author: [0.63, 0.87], fonts: MODERN, weight: 700 },
  slim:    { title: [0.06, 0.94], author: null, fonts: ['iowan', 'avenir', 'baskerville', 'futura'], weight: 600 },
};

function chooseStyle(w, book, r) {
  const roll = r();
  if (w < 34) return 'slim';
  if (w < 46) return roll < 0.4 ? 'cloth' : roll < 0.75 ? 'jacket' : 'band';
  if (book.pages > 700) return roll < 0.45 ? 'leather' : roll < 0.65 ? 'cloth' : roll < 0.85 ? 'jacket' : 'label';
  return roll < 0.27 ? 'cloth' : roll < 0.45 ? 'leather' : roll < 0.62 ? 'label' : roll < 0.78 ? 'band' : 'jacket';
}

/** shelfHeight: rafın kitap için ayrılan boyu, unit: dar ekranda küçülme oranı. */
export function describe(book, shelfHeight, unit) {
  const r = random(book.id);
  const w = Math.round(thickness(book.pages) * unit * 10) / 10;
  const style = chooseStyle(thickness(book.pages), book, r);
  const tall = 0.76 + 0.17 * r() + Math.min(0.05, book.pages / 24000);
  const h = Math.round(shelfHeight * Math.min(0.97, tall));
  const { base, ink } = palette(book, r);
  const spec = STYLES[style];
  const family = FONTS[spec.fonts[Math.floor(r() * spec.fonts.length)]];
  return { book, w, h, style, base, ink, family, weight: spec.weight, variant: Math.floor(r() * 3), roll: r(), unit, shelfHeight };
}

function block(className, fitted, font, horizontal, top, bottom, lang) {
  const node = el('span', `ink ${className}${horizontal ? ' flat' : ''}`);
  node.style.top = `${top}px`;
  node.style.height = `${bottom - top}px`;
  node.style.fontFamily = font.family;
  node.style.fontWeight = font.weight;
  node.style.fontSize = `${fitted.size}px`;
  if (lang) node.lang = lang;
  for (const line of fitted.lines) node.append(el('span', 'line', line));
  return node;
}

function authorOptions(book) {
  if (!book.authors.length) return [];
  const all = book.authors.join(', ');
  const options = [all];
  if (book.authors.length > 1) options.push(`${book.authors[0]} vd.`, `${surname(book)} vd.`);
  options.push(surname(book));
  return options;
}

function fitAuthor(book, font, length, cross, max, min, lines) {
  const options = authorOptions(book);
  for (const text of options) {
    const f = fit(text, font, length, cross, max, min, lines);
    if (f.whole) return f;
  }
  return fit(options.at(-1), font, length, cross, max, Math.min(min, 8.5), lines);
}

/** Sırtın DOM'u. Rafta da ayrıntıdaki üç boyutlu kitapta da aynısı kullanılır. */
export function buildSpine(d) {
  const { book, w, h, style, unit } = d;
  const node = el('span', `spine s-${style} v${d.variant}`);
  node.style.width = `${w}px`;
  node.style.height = `${h}px`;
  node.style.setProperty('--c', css(d.base));
  node.style.setProperty('--c-dark', css(mix(d.base, BLACK, 0.45)));
  node.style.setProperty('--c-light', css(mix(d.base, [255, 240, 214], 0.2)));
  let titleInk = d.ink;
  let authorInk = d.ink;
  if (style === 'leather') {
    let hide = d.base;
    while (luminance(hide) > 0.075) hide = mix(hide, BLACK, 0.08);
    node.style.setProperty('--c', css(hide));
    node.style.setProperty('--c-dark', css(mix(hide, BLACK, 0.5)));
    node.style.setProperty('--c-light', css(mix(hide, [255, 226, 180], 0.22)));
    node.style.setProperty('--panel', css(LEATHER_LABEL[Math.floor(d.roll * LEATHER_LABEL.length)]));
    titleInk = authorInk = GOLD;
    for (const at of [0.085, 0.6, 0.875]) {
      const band = el('span', 'raised');
      band.style.top = `${at * h}px`;
      node.append(band);
    }
    node.append(el('span', 'panel'));
  } else if (style === 'label') {
    node.append(el('span', 'panel'));
    titleInk = INK;
  } else if (style === 'band') {
    node.append(el('span', 'panel'));
    titleInk = INK;
  }
  node.style.setProperty('--ink', css(titleInk));
  node.style.setProperty('--ink2', css(authorInk));
  node.style.setProperty('--gilt', css(d.ink));

  const spec = STYLES[style];
  const lang = book.language || undefined;
  const font = { family: d.family, weight: d.weight };
  const light = { family: d.family, weight: style === 'jacket' ? 500 : 400 };
  const margin = style === 'slim' ? 2 : style === 'label' ? Math.max(5, w * 0.13) : Math.max(4, w * 0.1);
  const cross = w - 2 * margin;
  const [t0, t1] = spec.title.map((v) => v * h);
  const length = t1 - t0;

  if (!spec.author) {
    // İnce kitap: tek satırda ad, ardından yazar.
    const max = Math.min(15 * unit + 1, w * 0.62);
    const min = Math.min(max, 10.5);
    const names = book.authors.length ? surname(book) : '';
    const authorSize = Math.max(9, min - 1);
    const authorLength = names ? Math.min(measure(names, light) * authorSize + 2, length * 0.36) : 0;
    const gap = names ? 10 : 0;
    const title = fitTitle(book.title, font, length - authorLength - gap, w, max, min, 1);
    node.append(block('title', title, font, false, t0, t1 - authorLength - gap, lang));
    if (names) {
      const author = { size: authorSize, lines: [clip(names, authorLength / authorSize + 0.01, light)] };
      node.append(block('author end', author, light, false, t1 - authorLength, t1));
    }
    return node;
  }

  // Kalın kitapta ad yatay yazılabilir; okunur boyda sığmıyorsa dikey kalır.
  let title;
  let flat = false;
  if (w >= 74) {
    const across = fit(book.title, font, cross, length * 0.8, Math.min(32, w * 0.24) * Math.max(unit, 0.9), 12.5, 6);
    if (across.whole) { title = across; flat = true; }
  }
  // Tek uzun sözcük yatayda ufacık kalıyorsa dikey ve iri yazmak daha okunur.
  if (!title || title.size < 18) {
    const down = fitTitle(book.title, font, length - 6, cross, Math.min(29 * unit, w * 0.5), 10.5, 4);
    if (!title || (down.whole && down.size > title.size * 1.4)) { title = down; flat = false; }
  }
  node.append(block('title', title, font, flat, t0, t1, lang));

  const [a0, a1] = spec.author.map((v) => v * h);
  if (book.authors.length) {
    const horizontal = authorOptions(book).map((text) => fit(text, light, w - 8, a1 - a0, Math.min(15, w * 0.17), 9.5, 3)).find((f) => f.whole);
    if (horizontal) node.append(block('author', horizontal, light, true, a0, a1));
    else node.append(block('author', fitAuthor(book, light, a1 - a0, cross, Math.min(13, w * 0.34), 9.5, 2), light, false, a0, a1));
  } else if (style === 'cloth' || style === 'leather') node.append(ornament(a0, a1));
  return node;
}

function ornament(top, bottom) {
  const node = el('span', 'ornament');
  node.style.top = `${(top + bottom) / 2 - 5}px`;
  return node;
}

/** Kapağı olmayan kitap için üretilen ön kapak. Ölçüler kapak genişliğine göre. */
export function buildCover(d, width, height) {
  const node = el('span', `made-cover v${d.variant}`);
  node.style.setProperty('--c', css(d.base));
  node.style.setProperty('--c-dark', css(mix(d.base, BLACK, 0.45)));
  node.style.setProperty('--ink', css(d.ink));
  const font = { family: d.family, weight: 600 };
  const title = fitTitle(d.book.title, font, width * 0.68, height * 0.4, width * 0.15, 13, 7);
  node.append(block('title', title, font, true, height * 0.14, height * 0.58, d.book.language || undefined));
  if (d.book.authors.length) {
    const light = { family: d.family, weight: 400 };
    const author = fit(d.book.authors.join(', '), light, width * 0.68, height * 0.16, width * 0.065, 11, 4);
    node.append(block('author', author, light, true, height * 0.7, height * 0.88));
  }
  return node;
}

export const spineLabel = (book) =>
  `${book.title}, ${book.authors.length ? book.authors.join(', ') : UNKNOWN_AUTHOR}, yaklaşık ${book.pages} sayfa`;
