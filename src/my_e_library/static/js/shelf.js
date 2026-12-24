// Raf düzeni: kitapları satırlara dizer, yerlerini kaydırarak değiştirir, klavyeyle gezdirir.
import { buildSpine, describe, random, spineLabel } from './spine.js';
import { authorLine, el, formatNumber, surname, UNKNOWN_AUTHOR } from './text.js';

const DIVIDER = 26;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const rad = (deg) => deg * Math.PI / 180;

export class Shelf {
  constructor({ rows, books, tooltip, onOpen }) {
    this.rowsNode = rows;
    this.booksNode = books;
    this.tooltip = tooltip;
    this.nodes = new Map();     // id → { node, signature, d, x, row }
    this.dividers = new Map();
    this.order = [];
    this.current = null;        // sekmeyle odaklanan tek kitap
    this.first = true;
    this.items = [];
    this.out = null;

    books.addEventListener('click', (e) => {
      const node = e.target.closest('.book');
      if (node) { this.hideTooltip(); this.setCurrent(node.dataset.id); onOpen(node.dataset.id); }
    });
    books.addEventListener('keydown', (e) => this.onKey(e));
    books.addEventListener('focusin', (e) => {
      const node = e.target.closest('.book');
      if (!node) return;
      this.setCurrent(node.dataset.id);
      if (node.matches(':focus-visible')) this.showTooltip(node);
    });
    books.addEventListener('focusout', () => this.hideTooltip());
    books.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const node = e.target.closest('.book');
      if (node) this.showTooltip(node); else this.hideTooltip();
    });
    books.addEventListener('pointerleave', () => this.hideTooltip());
    addEventListener('scroll', () => this.hideTooltip(), { passive: true });
  }

  metrics() {
    const width = this.booksNode.clientWidth;
    const small = width < 640;
    const height = small ? 214 : 276;
    return { width, unit: small ? 0.84 : 1, height, pad: small ? 7 : 18, headroom: small ? 22 : 30, lip: small ? 38 : 42 };
  }

  /** books: gösterilecek sıralı liste. letterOf: ayracın harfi. grouped: yazar etiketleri olsun mu. */
  render(books, { letterOf, grouped, minHeight, animate = true, decorate = true }) {
    const m = this.metrics();
    this.m = m;
    m.row = m.headroom + m.height + m.lip;
    const rows = this.arrange(books, letterOf, grouped, m);
    // Az kitapta dolap pencereyi tam doldursun: kalan boşluk raf aralıklarına dağıtılır.
    let total = Math.max(1, Math.floor(minHeight / m.row));
    if (rows.length > total) total = rows.length;
    else {
      const spare = Math.max(0, minHeight - total * m.row) / total;
      if (spare <= 110) { m.headroom += spare; m.row += spare; } else total += 1;
    }
    this.booksNode.style.setProperty('--row', `${m.row}px`);
    this.rowsNode.style.setProperty('--row', `${m.row}px`);
    this.rowsNode.style.setProperty('--lip', `${m.lip}px`);

    this.drawRows(rows, total, grouped, m, decorate);
    this.placeBooks(rows, m, animate && !this.first && !reduced.matches);
    this.placeDividers(rows, m);
    const height = `${total * m.row}px`;
    this.booksNode.style.height = height;
    this.rowsNode.style.height = height;
    this.rows = rows;
    this.order = books.map((b) => b.id);
    if (!this.order.includes(this.current)) this.current = this.order[0] ?? null;
    for (const [id, entry] of this.nodes) entry.node.tabIndex = id === this.current ? 0 : -1;
    if (books.length) this.first = false;
  }

  arrange(books, letterOf, grouped, m) {
    const inner = m.width - 2 * m.pad;
    const rows = [];
    let row = null;
    let letter = null;
    let author = null;
    const open = () => { row = { items: [], dividers: [], x: 0, letters: [] }; rows.push(row); };
    for (const book of books) {
      const d = describe(book, m.height, m.unit);
      const next = letterOf(book);
      const mark = next !== letter;
      const newAuthor = !mark && grouped && book.author_key !== author;
      const lead = (mark ? DIVIDER + 6 + (row?.items.length ? 10 : 0) : 0) + (newAuthor ? 9 : 0);
      if (!row || row.x + lead + d.w > inner) open();
      if (mark) {
        if (row.items.length) row.x += 10;
        row.dividers.push({ letter: next, x: row.x });
        row.x += DIVIDER + 6;
      } else if (newAuthor && row.items.length) row.x += 9;
      row.items.push({ d, x: row.x, tilt: 0 });
      row.x += d.w + 0.6;
      row.letters.push(next);
      letter = next;
      author = book.author_key;
    }
    rows.forEach((r, i) => this.settle(r, inner, i === rows.length - 1));
    return rows;
  }

  /** Satır sonunda yer kaldıysa son kitap komşusuna yaslanır ya da kitap desteği konur. */
  settle(row, inner, last) {
    const free = inner - row.x;
    const item = row.items.at(-1);
    const before = row.items.at(-2);
    const roll = random(`yaslan${item.d.book.id}`)();
    const canLean = before && item.d.w <= 62 && before.d.h > item.d.h * 0.6
      && Math.abs(before.x + before.d.w - item.x) < 2;
    if (canLean && free > 34 && (last || roll < 0.7)) {
      const deg = Math.min(4 + roll * 6, free / 7);
      const { h, w } = item.d;
      const push = Math.min(h * Math.sin(rad(deg)), before.d.h * Math.tan(rad(deg)));
      if (push + w * Math.cos(rad(deg)) - w < free) {
        item.tilt = -deg;
        item.x += push;
        row.x = item.x + w * Math.cos(rad(deg)) + 2;
        row.leaned = true;
      }
    }
    row.free = inner - row.x;
  }

  drawRows(rows, total, grouped, m, decorate) {
    while (this.rowsNode.children.length > total) this.rowsNode.lastChild.remove();
    while (this.rowsNode.children.length < total) {
      const node = el('div', 'row');
      node.append(el('div', 'bay'), el('div', 'lip'));
      this.rowsNode.append(node);
    }
    for (let i = 0; i < total; i++) {
      const node = this.rowsNode.children[i];
      const [bay, lip] = node.children;
      const row = rows[i];
      bay.replaceChildren();
      lip.replaceChildren();
      node.querySelector('.plate')?.remove();
      if (row) {
        const a = row.letters[0];
        const z = row.letters.at(-1);
        node.append(el('span', 'plate', a === z ? a : `${a} – ${z}`));
        if (grouped) this.tags(lip, row, m);
      }
      if (decorate) this.decorate(bay, i, row, m);
    }
  }

  /** Raf kenarındaki yazar kartları; sığmayan ad soyada iner, o da sığmazsa sırtta okunur. */
  tags(lip, row, m) {
    const groups = [];
    for (const item of row.items) {
      const key = item.d.book.author_key;
      const last = groups.at(-1);
      const end = item.x + item.d.w;
      if (last && last.key === key) { last.end = end; last.count++; } else groups.push({ key, book: item.d.book, start: item.x, end, count: 1 });
    }
    const plateSpace = m.unit < 1 ? 58 : 0;
    const limit = m.width - 2 * m.pad - plateSpace;
    const size = m.unit < 1 ? 11 : 12;
    pen.font = `600 ${size}px "Iowan Old Style", Palatino, Georgia, serif`;
    groups.forEach((g, i) => {
      const room = Math.min(limit, groups[i + 1] ? groups[i + 1].start - 7 : limit) - g.start;
      const names = g.book.authors.length ? [g.book.authors[0], surname(g.book)] : [UNKNOWN_AUTHOR, 'Bilinmiyor'];
      const name = names.find((n) => pen.measureText(n).width + 18 <= room);
      if (!name) return;
      const tag = el('span', 'tag', name);
      tag.style.left = `${m.pad + g.start}px`;
      tag.style.minWidth = `${Math.min(room, Math.max(0, Math.min(g.end - g.start, 220)))}px`;
      lip.append(tag);
    });
  }

  decorate(bay, index, row, m) {
    const s = m.unit;
    const add = (name, x, height, ratio) => {
      const node = el('span', `decor ${name}`);
      node.style.left = `${Math.round(x)}px`;
      node.style.height = `${Math.round(height * s)}px`;
      node.style.width = `${Math.round(height * ratio * s)}px`;
      bay.append(node);
    };
    const start = row ? m.pad + row.x : m.pad;
    let from = start;
    if (row && !row.leaned && row.free > 90) { add('bookend', start + 1, 128, 0.618); from += 90 * s; }
    const free = m.width - m.pad - from;
    if (free < 210 * s) return;
    if (row) {
      if (index % 3 === 0) add('vase', m.width - m.pad - (free > 500 ? 190 : 130) * s, 206, 0.533);
      else if (index % 3 === 1) add('jar', m.width - m.pad - 160 * s, 138, 0.832);
      else add('candlestick', m.width - m.pad - 120 * s, 176, 0.48);
      if (free > 640 && index % 3 === 0) add('candlestick', m.width - m.pad - 300, 150, 0.48);
      return;
    }
    // Boş raflar: her birinde az ve farklı eşya.
    if (index % 3 === 1) add('jar', m.width * 0.18, 138, 0.832);
    else if (index % 3 === 2) add('vase', m.width * 0.66, 212, 0.533);
    else add('candlestick', m.width * 0.2, 180, 0.48);
  }

  placeBooks(rows, m, animate) {
    const seen = new Set();
    let anchor = null;
    let stagger = 0;
    rows.forEach((row, rowIndex) => {
      for (const { d, x, tilt } of row.items) {
        const { id } = d.book;
        seen.add(id);
        const signature = JSON.stringify([d.w, d.h, d.book.title, d.book.authors, d.book.author_sort, d.book.color, d.book.language, d.book.pages]);
        let entry = this.nodes.get(id);
        const fresh = !entry;
        if (fresh) {
          const node = el('button', 'book');
          node.type = 'button';
          node.dataset.id = id;
          entry = { node, row: rowIndex, x };
          this.nodes.set(id, entry);
        }
        if (entry.signature !== signature) {
          const body = el('span', 'body');
          const top = el('span', 'top');
          top.style.setProperty('--c', `rgb(${d.base.map(Math.round).join(' ')})`);
          body.append(top, buildSpine(d));
          entry.node.replaceChildren(body);
          entry.node.style.width = `${d.w}px`;
          entry.node.style.height = `${d.h}px`;
          entry.node.setAttribute('aria-label', spineLabel(d.book));
          entry.signature = signature;
        }
        entry.d = d;
        const { node } = entry;
        node.classList.remove('leaving');
        const left = m.pad + x;
        const top = rowIndex * m.row + m.headroom + m.height - d.h;
        const far = Math.abs(entry.row - rowIndex) > 1;
        node.classList.toggle('slides', animate && !fresh && !far);
        node.style.translate = `${left}px ${top}px`;
        node.style.rotate = `${tilt}deg`;
        node.style.zIndex = tilt ? 1 : '';
        if (animate && (fresh || far)) this.enter(node, fresh, stagger++);
        entry.row = rowIndex;
        entry.x = left;
        // DOM sırası raf sırasıyla aynı kalsın (ekran okuyucu ve sekme için).
        const expected = anchor ? anchor.nextSibling : this.booksNode.firstChild;
        if (node !== expected) {
          const focused = document.activeElement === node;
          this.booksNode.insertBefore(node, expected);
          if (focused) node.focus({ preventScroll: true });
        }
        anchor = node;
      }
    });
    for (const [id, { node }] of this.nodes) {
      if (seen.has(id)) continue;
      this.nodes.delete(id);
      node.inert = true;
      if (!animate) { node.remove(); continue; }
      node.classList.add('leaving');
      setTimeout(() => node.remove(), 260);
    }
  }

  /** Yeni kitap önden yaklaşıp boşluğuna girer. */
  enter(node, fresh, index) {
    const body = node.firstChild;
    const delay = Math.min(index, 10) * 45 + (fresh && index === 0 ? 220 : 0);
    if (fresh && index < 12) {
      body.animate([
        { transform: 'translateY(-46px) scale(1.22)', opacity: 0 },
        { transform: 'translateY(-14px) scale(1.12)', opacity: 1, offset: 0.45 },
        { transform: 'none', opacity: 1 },
      ], { duration: 780, delay, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'backwards' });
    } else body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
  }

  placeDividers(rows, m) {
    const seen = new Set();
    rows.forEach((row, rowIndex) => {
      for (const { letter, x } of row.dividers) {
        let key = letter;
        while (seen.has(key)) key += '·';
        seen.add(key);
        let node = this.dividers.get(key);
        if (!node) {
          node = el('span', 'divider');
          node.setAttribute('aria-hidden', 'true');
          node.append(el('b', '', letter));
          this.dividers.set(key, node);
          this.booksNode.append(node);
        }
        node.dataset.letter = letter;
        node.style.height = `${Math.round(m.height * 0.72)}px`;
        node.style.translate = `${m.pad + x}px ${rowIndex * m.row + m.headroom + m.height - Math.round(m.height * 0.72)}px`;
      }
    });
    for (const [key, node] of this.dividers) if (!seen.has(key)) { node.remove(); this.dividers.delete(key); }
  }

  entry(id) { return this.nodes.get(id); }

  /** Kitap elde (ayrıntıda) iken rafta yeri boş durur. */
  setOut(id) {
    if (this.out) this.nodes.get(this.out)?.node.classList.remove('out');
    this.out = id;
    if (id) this.nodes.get(id)?.node.classList.add('out');
  }

  setCurrent(id) {
    if (id === this.current) return;
    const old = this.nodes.get(this.current);
    if (old) old.node.tabIndex = -1;
    this.current = id;
    const entry = this.nodes.get(id);
    if (entry) entry.node.tabIndex = 0;
  }

  focus(id, options) {
    const entry = this.nodes.get(id) ?? this.nodes.get(this.current);
    entry?.node.focus(options);
    return Boolean(entry);
  }

  onKey(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const id = e.target.closest('.book')?.dataset.id;
    const index = this.order.indexOf(id);
    if (index < 0) return;
    let target;
    if (e.key === 'ArrowRight') target = this.order[index + 1];
    else if (e.key === 'ArrowLeft') target = this.order[index - 1];
    else if (e.key === 'Home') target = this.order[0];
    else if (e.key === 'End') target = this.order.at(-1);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const { row, x, d } = this.nodes.get(id);
      const items = this.rows[row + (e.key === 'ArrowDown' ? 1 : -1)]?.items;
      const centre = x + d.w / 2 - this.m.pad;
      target = items?.reduce((best, it) => {
        const gap = Math.abs(it.x + it.d.w / 2 - centre);
        return !best || gap < best.gap ? { gap, id: it.d.book.id } : best;
      }, null)?.id;
    } else return;
    e.preventDefault();
    if (target) this.focus(target);
  }

  /** Harfin ilk kitabına gider. */
  goTo(letter, letterOf) {
    const id = this.order.find((key) => letterOf(this.nodes.get(key).d.book) === letter);
    if (!id) return;
    const { row, node } = this.nodes.get(id);
    const top = this.booksNode.getBoundingClientRect().top + scrollY + row * this.m.row;
    const offset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--stuck')) || 0;
    scrollTo({ top: top - offset, behavior: reduced.matches ? 'auto' : 'smooth' });
    this.setCurrent(id);
    node.focus({ preventScroll: true });
    const mark = [...this.dividers.values()].find((n) => n.dataset.letter === letter);
    if (mark && !reduced.matches) mark.firstChild.animate([{ scale: 1 }, { scale: 1.45 }, { scale: 1 }], { duration: 700, delay: 250, easing: 'ease-in-out' });
  }

  showTooltip(node) {
    const { d } = this.nodes.get(node.dataset.id) ?? {};
    if (!d) return;
    const [title, line] = this.tooltip.children;
    title.textContent = d.book.title;
    line.textContent = `${authorLine(d.book)}, ${formatNumber(d.book.pages)} sayfa`;
    this.tooltip.hidden = false;
    const box = node.getBoundingClientRect();
    const tip = this.tooltip.getBoundingClientRect();
    const x = Math.min(Math.max(8, box.left + box.width / 2 - tip.width / 2), document.documentElement.clientWidth - tip.width - 8);
    const above = box.top - tip.height - 20;
    this.tooltip.style.translate = `${Math.round(x)}px ${Math.round(above > 8 ? above : box.bottom + 10)}px`;
  }

  hideTooltip() { this.tooltip.hidden = true; }
}

const pen = document.createElement('canvas').getContext('2d');
