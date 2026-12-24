"""Scan read-only book files and publish consistent SQLite-backed snapshots."""

import hashlib
import json
import os
import sqlite3
import stat
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path
from threading import Lock

from .azw3 import MAX_FILE, BookError, parse_book
from .sorting import letter, normalize, sort_key, sort_name

PARSER_VERSION = 1
EXTENSIONS = {".azw3", ".azw", ".mobi"}
UNKNOWN_AUTHOR = "Yazarı bilinmiyor"


def signature(info):
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def read_book(path, expected):
    if expected[2] > MAX_FILE:
        raise BookError("Dosya boyutu sınırı aşıldı.")
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(path, flags), "rb") as source:
        before = os.fstat(source.fileno())
        if not stat.S_ISREG(before.st_mode) or signature(before) != expected:
            raise BookError("Dosya kopyalanıyor.")
        data = source.read(MAX_FILE + 1)
        if (
            len(data) != before.st_size
            or signature(os.fstat(source.fileno())) != expected
            or signature(path.lstat()) != expected
        ):
            raise BookError("Dosya kopyalanıyor.")
    return data


class Library:
    def __init__(self, books_dir, data_dir):
        self.books_dir = books_dir
        data_dir.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(data_dir / "library.sqlite3", check_same_thread=False)
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS files (
                name TEXT PRIMARY KEY, signature TEXT NOT NULL, version INTEGER NOT NULL,
                book_id TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS metadata (
                id TEXT PRIMARY KEY, payload TEXT NOT NULL, cover BLOB
            );
            CREATE TABLE IF NOT EXISTS edits (
                id TEXT PRIMARY KEY, payload TEXT NOT NULL
            );
        """)
        self.lock = Lock()
        self.scan_lock = Lock()
        self.observed = {}
        self.active = {}
        self.raw_books = {}
        self.books = []
        self.errors = []
        self.revision = 0
        self.scanning = False

    def close(self):
        with self.lock:
            self.db.close()

    def _refresh(self):
        edits = dict(self.db.execute("SELECT id, payload FROM edits"))
        books = []
        for book_id, name in self.active.items():
            raw = self.raw_books[book_id]
            overrides = json.loads(edits[book_id]) if book_id in edits else {}
            book = {
                **raw,
                **overrides,
                "id": book_id,
                "file": name,
                "title": overrides.get("title")
                or raw["title"]
                or name.rsplit(".", 1)[0],
                "edited": bool(overrides),
            }
            name = next(iter(book["authors"]), "")
            author_sort = (
                overrides.get("author_sort") or sort_name(name) or UNKNOWN_AUTHOR
            )
            book.update(
                author_key=normalize(sort_name(name)),
                author_sort=author_sort,
                author_letter=letter(author_sort)
                if name or "author_sort" in overrides
                else "#",
                title_letter=letter(book["title"]),
            )
            books.append(book)
        books.sort(
            key=lambda book: (
                book["author_sort"] == UNKNOWN_AUTHOR,
                tuple(sort_key(part) for part in book["author_sort"].split(",")),
                sort_key(book["title"]),
                book["author_key"],
                book["id"],
            )
        )
        changed = self.books != books
        self.books = books
        return changed

    def snapshot(self):
        with self.lock:
            return {
                "books": self.books,
                "errors": self.errors,
                "books_dir": str(self.books_dir),
                "scanning": self.scanning,
                "revision": self.revision,
            }

    def current_revision(self):
        with self.lock:
            return self.revision

    def cover(self, book_id):
        with self.lock:
            if book_id not in self.active:
                return None
            return self.db.execute(
                "SELECT cover FROM metadata WHERE id = ?", (book_id,)
            ).fetchone()[0]

    def patch(self, book_id, updates):
        with self.lock:
            if book_id not in self.active:
                return None
            row = self.db.execute(
                "SELECT payload FROM edits WHERE id = ?", (book_id,)
            ).fetchone()
            previous = json.loads(row[0]) if row else {}
            edits = {
                key: value
                for key, value in (previous | updates).items()
                if value is not None
            }
            if edits != previous:
                with self.db:
                    if edits:
                        self.db.execute(
                            "INSERT OR REPLACE INTO edits VALUES (?, ?)",
                            (book_id, json.dumps(edits)),
                        )
                    else:
                        self.db.execute("DELETE FROM edits WHERE id = ?", (book_id,))
                self._refresh()
                self.revision += 1
            return next(book for book in self.books if book["id"] == book_id)

    def scan(self):
        with self.scan_lock:
            with self.lock:
                self.scanning = True
            try:
                self._scan()
            finally:
                with self.lock:
                    self.scanning = False

    def _scan(self):
        with self.lock:
            cached = {
                name: (sig, book_id)
                for name, sig, book_id in self.db.execute(
                    "SELECT name, signature, book_id FROM files WHERE version = ?",
                    (PARSER_VERSION,),
                )
            }
            raw_books = self.raw_books.copy()
        # A rename keeps everything but the name and ctime.
        moved = {tuple(json.loads(sig)[:4]): key for sig, key in cached.values()}
        observed = {}
        active = {}
        errors = []
        file_updates = []
        book_updates = {}
        try:
            with os.scandir(self.books_dir) as entries:
                paths = sorted(entries, key=lambda entry: entry.name)
        except OSError:
            errors.append(
                {"file": self.books_dir.name, "reason": "Kitap klasörü okunamadı."}
            )
            self._publish(
                self.active, raw_books, errors, file_updates, book_updates, None
            )
            return
        for entry in paths:
            path = Path(entry.path)
            name = entry.name
            if name.startswith(".") or path.suffix.lower() not in EXTENSIONS:
                continue
            try:
                name.encode()
            except UnicodeEncodeError:
                shown = name.encode(errors="replace").decode()
                errors.append({"file": shown, "reason": "Dosya adı okunamadı."})
                continue
            try:
                info = entry.stat(follow_symlinks=False)
                if not stat.S_ISREG(info.st_mode):
                    continue
                current = signature(info)
                observed[name] = current
                encoded = json.dumps(current)
                old_sig, book_id = cached.get(name, (None, moved.get(current[:4])))
                if encoded != old_sig and self.observed.get(name) == current:
                    data = read_book(path, current)
                    book_id = hashlib.sha256(data).hexdigest()[:16]
                    book = parse_book(data, "")
                    cover = book.cover
                    book.cover = None
                    raw = asdict(book)
                    raw.pop("cover")
                    raw.update(
                        cover_url=f"/api/covers/{book_id}.jpg" if cover else None,
                        color=cover.color if cover else None,
                        cover_aspect=cover.aspect if cover else None,
                        added_at=datetime.now(UTC).isoformat(),
                    )
                    raw_books[book_id] = raw
                    book_updates[book_id] = (raw, cover.jpeg if cover else None)
                    file_updates.append((name, encoded, PARSER_VERSION, book_id))
                if book_id:
                    active.setdefault(book_id, name)
            except (BookError, OSError) as exc:
                reason = str(exc) if isinstance(exc, BookError) else "Dosya okunamadı."
                errors.append({"file": name, "reason": reason})
        self._publish(
            active, raw_books, errors, file_updates, book_updates, set(observed)
        )
        self.observed = observed

    def _publish(
        self, active, raw_books, errors, file_updates, book_updates, filenames
    ):
        with self.lock:
            with self.db:
                for book_id in active:
                    if book_id not in raw_books or book_id in book_updates:
                        row = self.db.execute(
                            "SELECT payload FROM metadata WHERE id = ?", (book_id,)
                        ).fetchone()
                        if book_id not in raw_books:
                            raw_books[book_id] = json.loads(row[0])
                        elif row:
                            raw_books[book_id]["added_at"] = json.loads(row[0])[
                                "added_at"
                            ]
                self.db.executemany(
                    "INSERT OR REPLACE INTO metadata VALUES (?, ?, ?)",
                    [
                        (key, json.dumps(raw), cover)
                        for key, (raw, cover) in book_updates.items()
                    ],
                )
                self.db.executemany(
                    "INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?)", file_updates
                )
                if filenames is not None:
                    obsolete = {
                        name for (name,) in self.db.execute("SELECT name FROM files")
                    } - filenames
                    self.db.executemany(
                        "DELETE FROM files WHERE name = ?",
                        ((name,) for name in obsolete),
                    )
            self.active = active
            self.raw_books = {key: raw_books[key] for key in active}
            if self._refresh() or self.errors != errors:
                self.revision += 1
            self.errors = errors
