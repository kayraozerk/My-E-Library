// Ayrıntı: kitap raftan çekilir, dönüp kapağını gösterir; yanında kütüphane fişi açılır.
import { patchBook } from './api.js';
import { buildCover, buildSpine, describe } from './spine.js';
import { authorLine, el, formatDate, formatNumber, languageName, UNKNOWN_AUTHOR } from './text.js';

const $ = (id) => document.getElementById(id);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const PERSPECTIVE = 1700;
const REST = 'rotateX(3deg) rotateY(31deg)';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class Detail {
  constructor({ shelf, onSaved }) {
    this.shelf = shelf;
    this.onSaved = onSaved;
    this.dialog = $('detail');
    this.book = null;
    $('dClose').addEventListener('click', () => this.close());
    this.dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (!$('dForm').hidden) this.showCard(true); else this.close();
    });
    this.dialog.addEventListener('click', (e) => {
      // Boşluğa tıklamak kitabı rafa koyar; düzeltme açıkken yazılanlar kaybolmasın.
      if ((e.target === this.dialog || e.target === $('stage')) && $('dForm').hidden) this.close();
    });
    $('dEdit').addEventListener('click', () => this.showForm());
    $('fCancel').addEventListener('click', () => this.showCard(true));
    $('fReset').addEventListener('click', () => this.save({ title: null, authors: null, author_sort: null }));
    $('fTitle').addEventListener('input', () => this.titleError(''));
    $('dForm').addEventListener('submit', (e) => { e.preventDefault(); this.submit(); });
    addEventListener('resize', () => { if (this.book && this.dialog.open) this.buildVolume(); });
  }

  get openId() { return this.dialog.open ? this.book?.id : null; }

  open(book) {
    if (this.dialog.open) return;
    this.book = book;
    this.closing = false;
    this.fill();
    this.showCard(false);
    this.dialog.classList.remove('closing');
    this.dialog.showModal();
    this.dialog.scrollTop = 0;
    document.documentElement.classList.add('locked');
    this.buildVolume();
    const from = this.shelfPose();
    this.shelf.setOut(book.id);
    $('dTitle').focus({ preventScroll: true });
    if (reduced.matches || !from) return;
    this.flight = this.volume.animate([
      { transform: from },
      { transform: this.pose(from, 0.55), offset: 0.3, easing: 'cubic-bezier(.3,0,.15,1)' },
      { transform: `translate(0px, 0px) scale(1) ${REST}` },
    ], { duration: 950, easing: 'ease-out' });
  }

  async close() {
    if (!this.dialog.open || this.closing) return;
    this.closing = true;
    const { id } = this.book;
    this.dialog.classList.add('closing');
    const to = this.shelfPose();
    if (!reduced.matches && to) {
      try {
        await this.volume.animate([
          { transform: getComputedStyle(this.volume).transform === 'none' ? to : `translate(0px, 0px) scale(1) ${REST}` },
          { transform: to },
        ], { duration: 520, easing: 'cubic-bezier(.5,0,.25,1)', fill: 'forwards' }).finished;
      } catch { /* animasyon kesildiyse doğrudan kapat */ }
    }
    this.shelf.setOut(null);
    this.dialog.close();
    document.documentElement.classList.remove('locked');
    $('stage').replaceChildren();
    this.book = null;
    if (!this.shelf.focus(id, { preventScroll: true })) $('search').focus({ preventScroll: true });
  }

  /** Raf yenilendiğinde: açık kitap yerinde kalır, yazılmakta olan form ezilmez. */
  sync(book) {
    if (!this.dialog.open || !this.book || this.closing) return;
    if (!book) { this.close(); return; }
    const changed = !same(book, this.book);
    this.book = book;
    this.shelf.setOut(book.id);
    if (!changed) return;
    this.fill();
    this.buildVolume();
  }

  fill() {
    const b = this.book;
    $('dSort').textContent = b.author_sort || authorLine(b);
    $('dTitle').textContent = b.title;
    if (b.language) $('dTitle').lang = b.language; else $('dTitle').removeAttribute('lang');
    const facts = [
      [b.authors.length > 1 ? 'Yazarlar' : 'Yazar', authorLine(b)],
      ['Uzunluk', `Yaklaşık ${formatNumber(b.pages)} sayfa${b.length_estimated ? ' (kaba tahmin)' : ''}`],
      ['Dil', languageName(b.language)],
      ['Yayınevi', b.publisher],
      ['Rafa girişi', formatDate(b.added_at)],
      ['Dosya', b.file],
    ];
    $('dFacts').replaceChildren(...facts.filter(([, value]) => value).map(([name, value]) => {
      const row = el('div');
      row.append(el('dt', '', name), el('dd', '', value));
      return row;
    }));
  }

  /* ---------- Üç boyutlu kitap ---------- */

  buildVolume() {
    const entry = this.shelf.entry(this.book.id);
    // Aramaya uymayan kitap rafta yoktur; son bilgileriyle yeniden tarif edilir.
    const last = this.lastD;
    const d = entry?.d ?? (last && describe(this.book, last.shelfHeight, last.unit));
    if (!d) return;
    this.lastD = d;
    const stage = $('stage');
    const small = innerWidth < 860;
    const natural = this.book.cover_aspect;
    let aspect = natural ? Math.min(0.95, Math.max(0.5, natural > 1.05 ? 1 / natural : natural)) : 0.66;
    const H = Math.round(small ? Math.min(250, innerHeight * 0.33) : Math.min(470, innerHeight * 0.6));
    const T = (d.w * H) / d.h;
    const volume = el('div', 'volume');
    const size = () => {
      const W = Math.round(H * aspect);
      this.W = W;
      volume.style.width = `${W}px`;
      volume.style.height = `${H}px`;
      volume.style.setProperty('--t', `${T}px`);
      volume.style.setProperty('--w', `${W}px`);
      volume.style.setProperty('--h', `${H}px`);
      // Sırt solda yer kapladığı için kitabı görsel ortasına çek.
      volume.style.setProperty('--shift', `${T * 0.22}px`);
    };
    size();
    this.H = H;
    this.T = T;
    this.d = d;
    volume.style.setProperty('--c', `rgb(${d.base.map(Math.round).join(' ')})`);

    const front = el('div', 'face front');
    const made = () => front.replaceChildren(buildCover(d, this.W, H), el('i', 'shine'));
    if (this.book.cover_url) {
      const img = el('img');
      img.alt = '';
      img.addEventListener('error', made);
      img.addEventListener('load', () => {
        const real = img.naturalWidth / img.naturalHeight;
        if (Math.abs(real - aspect) > 0.015) { aspect = Math.min(1, Math.max(0.5, real)); size(); }
      });
      img.src = this.book.cover_url;
      front.append(img, el('i', 'shine'));
    } else made();

    const side = el('div', 'face side');
    const spine = buildSpine(d);
    spine.style.transform = `scale(${H / d.h})`;
    side.append(spine, el('i', 'side-shade'));
    volume.append(el('div', 'face back'), el('div', 'face pages-top'), side, front, el('div', 'ground'));
    stage.replaceChildren(volume);
    this.volume = volume;
  }

  /** Üç boyutlu kitabı raftaki sırtın tam üstüne oturtan dönüşüm. */
  shelfPose() {
    const entry = this.shelf.entry(this.book.id);
    if (!entry || !this.volume) return null;
    const stage = $('stage').getBoundingClientRect();
    const box = this.shelf.booksNode.getBoundingClientRect();
    const m = this.shelf.m;
    const cx = box.left + entry.x + entry.d.w / 2;
    const cy = box.top + entry.row * m.row + m.headroom + m.height - entry.d.h / 2;
    if (cy < -400 || cy > innerHeight + 400) return null;
    const near = PERSPECTIVE / (PERSPECTIVE - this.W / 2);
    const s = entry.d.h / this.H;
    const magnify = PERSPECTIVE / (PERSPECTIVE - (this.W / 2) * s) || near;
    const x = (cx - (stage.left + stage.width / 2)) / magnify;
    const y = (cy - (stage.top + stage.height / 2)) / magnify;
    this.offset = { x, y, s: s / magnify };
    return `translate(${x}px, ${y}px) scale(${s / magnify}) rotateX(0deg) rotateY(90deg)`;
  }

  /** Raftan öne çekilmiş, henüz dönmemiş ara konum. */
  pose() {
    const { x, y, s } = this.offset;
    return `translate(${x * 0.86}px, ${y * 0.86 - 14}px) scale(${s * 1.25}) rotateX(0deg) rotateY(88deg)`;
  }

  /* ---------- Düzeltme ---------- */

  showCard(focusEdit) {
    $('dForm').hidden = true;
    $('dView').hidden = false;
    if (focusEdit) $('dEdit').focus();
  }

  showForm() {
    const b = this.book;
    // Yazarsız kitapta sunucunun koyduğu yer tutucu, kullanıcının yazdığı bir ad değildir.
    const sort = !b.authors.length && b.author_sort === UNKNOWN_AUTHOR ? '' : b.author_sort || '';
    this.start = { title: b.title, authors: b.authors, author_sort: sort };
    $('fTitle').value = b.title;
    $('fAuthors').value = b.authors.join('\n');
    $('fAuthors').rows = Math.min(4, Math.max(2, b.authors.length));
    $('fSort').value = sort;
    $('fReset').hidden = !b.edited;
    this.titleError('');
    this.formError('');
    $('dView').hidden = true;
    $('dForm').hidden = false;
    $('fTitle').focus();
  }

  titleError(text) {
    $('fTitleError').textContent = text;
    $('fTitleError').hidden = !text;
    $('fTitle').toggleAttribute('aria-invalid', Boolean(text));
    if (text) $('fTitle').setAttribute('aria-describedby', 'fTitleError'); else $('fTitle').removeAttribute('aria-describedby');
  }

  formError(text) {
    $('fError').textContent = text;
    $('fError').hidden = !text;
  }

  submit() {
    const title = $('fTitle').value.trim();
    const authors = $('fAuthors').value.split('\n').map((s) => s.trim()).filter(Boolean);
    const sort = $('fSort').value.trim();
    if (!title) { this.titleError('Kitabın adını yaz.'); $('fTitle').focus(); return; }
    const changes = {};
    if (title !== this.start.title) changes.title = title;
    if (!same(authors, this.start.authors)) changes.authors = authors;
    if (sort !== this.start.author_sort) changes.author_sort = sort || null;
    if (!Object.keys(changes).length) { this.showCard(true); return; }
    this.save(changes);
  }

  async save(changes) {
    const buttons = [$('fSave'), $('fReset')];
    const { id } = this.book;
    buttons.forEach((b) => { b.disabled = true; });
    this.formError('');
    try {
      const book = await patchBook(id, changes);
      if (this.book?.id === id) {
        this.showCard(true);
        this.onSaved(book);
      }
    } catch (error) {
      this.formError(error.status === 404 ? 'Bu kitap artık klasörde yok, bu yüzden kaydedilemedi.'
        : error.status ? 'Kaydedilemedi. Bilgileri kontrol edip yeniden dene.'
          : 'Uygulamaya ulaşılamadı. Çalıştığından emin olup yeniden dene.');
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  }
}
