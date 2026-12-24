import { getLibrary, listen, openFolder } from './api.js';
import { Detail } from './detail.js';
import { Shelf } from './shelf.js';
import { authorLine, collator, el, fold, formatNumber } from './text.js';

const $ = (id) => document.getElementById(id);
const state = { books: [], errors: [], dir: '', scanning: false, view: 'author', query: '', loaded: false };
const letterOf = (book) => (state.view === 'author' ? book.author_letter : book.title_letter) || '#';

const shelf = new Shelf({ rows: $('rows'), books: $('books'), tooltip: $('tooltip'), onOpen: (id) => detail.open(find(id)) });
const detail = new Detail({
  shelf,
  onSaved(book) {
    index(book);
    state.books = state.books.map((b) => (b.id === book.id ? book : b));
    render();
    detail.sync(book);
    say('Kaydedildi');
    refresh();
  },
});
const index = (book) => { book.search = fold(`${book.title} ${book.authors.join(' ')} ${book.author_sort}`); };
const find = (id) => state.books.find((b) => b.id === id);

/* ---------- Görünüm ---------- */

function visible() {
  let list = state.books;
  if (state.view === 'title') {
    const rank = (b) => (b.title_letter === '#' ? 0 : 1);
    list = [...list].sort((a, b) => rank(a) - rank(b)
      || collator.compare(a.title_letter, b.title_letter) || collator.compare(a.title, b.title));
  }
  const words = fold(state.query).split(' ').filter(Boolean);
  if (words.length) list = list.filter((b) => words.every((w) => b.search.includes(w)));
  return list;
}

function render(animate = true) {
  if (!state.loaded) return;
  const list = visible();
  const searching = Boolean(state.query.trim());
  $('cornice').classList.toggle('bare', !state.books.length);
  measureHeader();
  const top = $('kitaplik').getBoundingClientRect().top + scrollY;
  shelf.render(list, {
    letterOf,
    grouped: state.view === 'author',
    minHeight: Math.max(300, innerHeight - top - document.querySelector('.plinth').offsetHeight - 13),
    animate,
    decorate: !(searching && !list.length),
  });
  renderLetters(list);
  renderStats(list, searching);
  renderEmpty(list);
}

let letterKey = '';
function renderLetters(list) {
  const letters = [...new Set(list.map(letterOf))];
  if (letters.join() === letterKey) return;
  letterKey = letters.join();
  const focused = document.activeElement?.closest?.('#letters') ? document.activeElement.textContent : null;
  $('letters').replaceChildren(...letters.map((letter) => {
    const button = el('button', '', letter);
    button.type = 'button';
    button.setAttribute('aria-label', letter === '#' ? 'Harfle başlamayanlara git' : `${letter} harfine git`);
    button.addEventListener('click', () => shelf.goTo(letter, letterOf));
    return button;
  }));
  if (focused) [...$('letters').children].find((b) => b.textContent === focused)?.focus();
}

function renderStats(list, searching) {
  const pages = list.reduce((sum, b) => sum + b.pages, 0);
  $('stats').textContent = searching
    ? (list.length ? `${formatNumber(list.length)} kitap bulundu` : 'Sonuç yok')
    : !state.books.length ? (state.scanning ? 'Klasör taranıyor' : 'Henüz kitap yok')
      : `${formatNumber(list.length)} kitap, ${formatNumber(pages)} sayfa`;
  const n = state.errors.length;
  $('errorsButton').hidden = !n;
  $('errorsButton').textContent = `${n} dosya okunamadı`;
  $('errorsList').replaceChildren(...state.errors.map((e) => {
    const item = el('li');
    item.append(el('strong', '', e.file), el('span', '', e.reason));
    return item;
  }));
  if (!n && $('errorsDialog').open) $('errorsDialog').close();
}

function renderEmpty(list) {
  $('empty').hidden = list.length > 0;
  if (list.length) return;
  const none = !state.books.length;
  const waiting = none && state.scanning;
  $('emptyAction').hidden = waiting;
  $('emptyTitle').textContent = waiting ? 'Klasör taranıyor' : none ? 'Rafın ilk kitabını bekliyor' : 'Bu rafta yok';
  $('emptyText').textContent = waiting ? 'Kitapların birazdan rafa dizilecek.' : none
    ? 'Bitirdiğin kitabın .azw3 dosyasını bu klasöre bırak, birkaç saniye içinde rafa girsin.'
    : `“${state.query.trim()}” ile eşleşen bir kitap ya da yazar bulunamadı.`;
  $('emptyPath').textContent = none ? state.dir : '';
  $('emptyPath').hidden = !none;
  $('emptyAction').textContent = none ? 'Klasörü aç' : 'Aramayı temizle';
}

let toastTimer;
function say(text) {
  const toast = $('toast');
  toast.textContent = text;
  $('status').textContent = text;
  // Yeniden açmak bildirimi, açık bir pencerenin de üstüne taşır.
  if (toast.matches(':popover-open')) toast.hidePopover();
  toast.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.hidePopover(), 4200);
}

function measureHeader() {
  // Dar ekranda yalnız arama ve harfler yapışık kalır; ad satırı kayıp gider.
  const cornice = $('cornice');
  const hide = innerWidth < 860 ? $('tools').offsetTop - 10 : 0;
  const root = document.documentElement.style;
  root.setProperty('--hide', `${Math.max(0, hide)}px`);
  root.setProperty('--stuck', `${cornice.offsetHeight - Math.max(0, hide)}px`);
}

/* ---------- Veri ---------- */

let downTimer;
let scanTimer;
let running = false;
let again = false;
async function refresh() {
  if (running) { again = true; return; }
  running = true;
  try {
    const data = await getLibrary();
    const before = new Set(state.books.map((b) => b.id));
    const wasLoaded = state.loaded;
    data.books.forEach(index);
    Object.assign(state, { books: data.books, errors: data.errors, dir: data.books_dir, scanning: data.scanning, loaded: true });
    $('booksDir').textContent = data.books_dir;
    $('notice').hidden = true;
    clearTimeout(downTimer);
    downTimer = null;
    render();
    clearTimeout(scanTimer);
    if (data.scanning) scanTimer = setTimeout(refresh, 1200); // tarama bitince değişiklik yoksa olay gelmez
    if (detail.openId) detail.sync(find(detail.openId));
    const added = data.books.filter((b) => !before.has(b.id));
    if (wasLoaded && added.length === 1) say(`Rafa girdi: ${added[0].title}, ${authorLine(added[0])}`);
    else if (wasLoaded && added.length) say(`${added.length} kitap rafa girdi`);
  } catch {
    showDown(state.loaded ? 'Uygulamayla bağlantı koptu. Gördüğün raf son bilinen hali.' : 'Kitaplık yüklenemedi. Uygulamanın çalıştığından emin ol.');
  } finally {
    running = false;
    if (again) { again = false; refresh(); }
  }
}

function showDown(text) {
  $('noticeText').textContent = text;
  $('notice').hidden = false;
}

/* ---------- Olaylar ---------- */

function setQuery(value) {
  state.query = value;
  $('clearSearch').hidden = !value;
  render();
  if (scrollY > shelfTop()) scrollTo({ top: shelfTop() });
}
const shelfTop = () => Math.max(0, $('kitaplik').offsetTop - (parseFloat(document.documentElement.style.getPropertyValue('--stuck')) || 0));
function clearQuery() {
  $('search').value = '';
  setQuery('');
  $('search').focus();
}

$('search').addEventListener('input', (e) => setQuery(e.target.value));
$('search').addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.query) { e.preventDefault(); clearQuery(); }
  if ((e.key === 'Enter' || e.key === 'ArrowDown') && shelf.order.length) { e.preventDefault(); shelf.focus(shelf.order[0]); }
});
$('clearSearch').addEventListener('click', clearQuery);
addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.closest('input, textarea, dialog')) { e.preventDefault(); $('search').focus(); $('search').select(); }
});

const store = { // Gizli pencerede depolama kapalı olabilir.
  get: () => { try { return localStorage.getItem('view'); } catch { return null; } },
  set: (v) => { try { localStorage.setItem('view', v); } catch { /* yalnız bu oturum */ } },
};
for (const radio of document.querySelectorAll('input[name=view]')) {
  radio.addEventListener('change', () => {
    state.view = radio.value;
    store.set(radio.value);
    render();
    if (scrollY > shelfTop()) scrollTo({ top: shelfTop() });
  });
  if (radio.value === store.get()) { radio.checked = true; state.view = radio.value; }
}

async function openBooksFolder() {
  try { await openFolder(); } catch { say('Klasör açılamadı. Yolu altta yazıyor, elle açabilirsin.'); }
}
$('openFolder').addEventListener('click', openBooksFolder);
$('emptyAction').addEventListener('click', () => (state.books.length ? clearQuery() : openBooksFolder()));
$('retry').addEventListener('click', refresh);
$('errorsButton').addEventListener('click', () => $('errorsDialog').showModal());
$('errorsClose').addEventListener('click', () => $('errorsDialog').close());

let width = 0;
let resizeTimer;
new ResizeObserver(() => {
  const next = $('books').clientWidth;
  if (next === width) return;
  width = next;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => render(false), 60);
}).observe($('books'));

await document.fonts.ready;
refresh();
listen({
  onChange: refresh,
  onDown() {
    // Kısa kopmada kullanıcıyı telaşlandırma; yeniden deneme hataları sayacı baştan başlatmasın.
    downTimer ??= setTimeout(() => { downTimer = null; refresh(); }, 4000);
  },
});
