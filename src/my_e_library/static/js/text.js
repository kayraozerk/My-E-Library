// Türkçe metin yardımcıları.
export const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'variant', ignorePunctuation: false });

/** Aramada "cagri" yazınca "Çağrı" da bulunsun diye harfleri sadeleştirir. */
export function fold(text) {
  return text.toLocaleLowerCase('tr').replace(/ı/g, 'i')
    .normalize('NFD').replace(/\p{M}/gu, '').replace(/[’'`´]/g, '').replace(/\s+/g, ' ').trim();
}

export const UNKNOWN_AUTHOR = 'Yazarı bilinmiyor';
export const authorLine = (book) => book.authors.length ? book.authors.join(', ') : UNKNOWN_AUTHOR;
export const surname = (book) => (book.author_sort || '').split(',')[0].trim() || book.authors[0] || '';

const number = new Intl.NumberFormat('tr');
export const formatNumber = (n) => number.format(n);

export function languageName(code) {
  if (!code) return null;
  try {
    const name = new Intl.DisplayNames('tr', { type: 'language' }).of(code);
    return name.charAt(0).toLocaleUpperCase('tr') + name.slice(1);
  } catch { return code; }
}

export function formatDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null
    : new Intl.DateTimeFormat('tr', { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

/** Kısa yoldan öğe kurar. Metin her zaman textContent ile yazılır. */
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
