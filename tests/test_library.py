from pathlib import Path

from my_e_library import library as library_module
from my_e_library.demo import fake_book
from my_e_library.library import Library
from my_e_library.sorting import letter, normalize, sort_key, sort_name


def test_turkish_shelf_order():
    assert sorted(
        ["Ü", "İ", "I", "Ş", "S", "C", "Ç", "G", "Ğ", "O", "Ö"], key=sort_key
    ) == list("CÇGĞIİOÖSŞÜ")
    assert normalize("  IŞIN   İPEK ") == "ışın ipek"
    assert [letter(char) for char in "Iİıi0"] == ["I", "İ", "I", "İ", "#"]
    assert [letter(char) for char in "WqXéÂñ"] == ["W", "Q", "X", "E", "A", "N"]
    names = ["Yücel", "Wilde", "Verne", "Queneau", "Rauf", "Proust", "Âli", "Baki"]
    assert sorted(names, key=sort_key) == [
        "Âli", "Baki", "Proust", "Queneau", "Rauf", "Verne", "Wilde", "Yücel"
    ]  # fmt: skip
    assert sorted(["Kitap 10", "Kitap 2"], key=sort_key) == ["Kitap 2", "Kitap 10"]
    assert sort_name("Bora Yüce Jr. III") == "Yüce, Bora"
    assert sort_name("Yüce, Bora") == "Yüce, Bora"
    assert sort_name("Bora") == "Bora"
    assert sort_name("Bora Yüce, Jr.") == "Yüce, Bora"


def test_rename_keeps_book_on_shelf_and_authors_group(tmp_path):
    books = tmp_path / "books"
    books.mkdir()
    (books / "a.azw3").write_bytes(fake_book("Bir", ["Ece Işın"], "<p>1</p>"))
    (books / "b.azw3").write_bytes(fake_book("İki", ["Işın, Ece"], "<p>2</p>"))
    (books / "c.azw3").write_bytes(fake_book("Üç", [], "<p>3</p>"))
    (books / "._a.azw3").write_bytes(b"resource fork")
    library = Library(books, tmp_path / "data")
    library.scan()
    library.scan()
    shelf = library.snapshot()
    assert not shelf["errors"] and len(shelf["books"]) == 3
    assert shelf["books"][0]["author_key"] == shelf["books"][1]["author_key"]
    unknown = shelf["books"][2]["id"]
    library.patch(unknown, {"author_sort": "Aksoy"})
    assert library.snapshot()["books"][0]["id"] == unknown
    (books / "a.azw3").rename(books / "z.azw3")
    for _ in range(3):
        library.scan()
        assert len(library.snapshot()["books"]) == 3
    assert "z.azw3" in {book["file"] for book in library.snapshot()["books"]}
    library.close()


def test_stability_errors_retry_cache_rename_duplicates_and_edits(
    tmp_path, monkeypatch
):
    books = tmp_path / "books"
    books.mkdir()
    data_dir = tmp_path / "data"
    source = books / "a.azw3"
    broken = books / "broken.AZW3"
    payload = fake_book("Örnek", ["Ece Işın"], "<p>Hello</p>")
    source.write_bytes(payload)
    (books / "link.azw3").symlink_to(source)
    broken.write_bytes(b"partial")
    library = Library(books, data_dir)
    library.scan()
    assert not library.snapshot()["books"]
    library.scan()
    snapshot = library.snapshot()
    assert len(snapshot["books"]) == 1
    assert snapshot["errors"][0]["file"] == broken.name
    book = snapshot["books"][0]
    identifier = book["id"]
    assert book["author_letter"] == "I" and book["title_letter"] == "Ö"
    library.patch(identifier, {"title": "Düzeltilmiş", "author_sort": "İpek, Ece"})
    assert library.snapshot()["revision"] == snapshot["revision"] + 1
    library.close()

    with monkeypatch.context() as patch:

        def unexpected_read(*args):
            raise AssertionError("Unchanged book was read again")

        patch.setattr(library_module, "read_book", unexpected_read)
        library = Library(books, data_dir)
        library.scan()
        updated = library.snapshot()["books"][0]
        assert updated["edited"] and updated["title"] == "Düzeltilmiş"
        assert updated["author_letter"] == "İ"

    renamed = source.rename(books / "renamed.azw3")
    duplicate = books / "z.mobi"
    duplicate.write_bytes(payload)
    broken.write_bytes(fake_book("Kurtarılan", [], "<p>Text</p>"))
    library.scan()
    library.scan()
    snapshot = library.snapshot()
    assert [item["title"] for item in snapshot["books"]] == [
        "Düzeltilmiş",
        "Kurtarılan",
    ]
    assert not snapshot["errors"]
    renamed.unlink()
    library.scan()
    updated = library.snapshot()["books"][0]
    assert updated["file"] == "z.mobi" and updated["added_at"] == book["added_at"]
    assert not library.patch(identifier, {"title": None, "author_sort": None})["edited"]
    duplicate.unlink()
    library.scan()
    assert library.patch(identifier, {"title": "Yok"}) is None
    library.close()


def test_mutating_file_is_retried(tmp_path, monkeypatch):
    path = tmp_path / "copy.azw3"
    path.write_bytes(fake_book("İlk", [], "First"))
    library = Library(tmp_path, tmp_path / "data")
    real_lstat = Path.lstat
    library.scan()

    def change_file(self):
        if self == path:
            self.write_bytes(fake_book("Son", [], "Final"))
        return real_lstat(self)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "lstat", change_file)
        library.scan()
    assert library.snapshot()["errors"] == [
        {"file": path.name, "reason": "Dosya kopyalanıyor."}
    ]
    library.scan()
    library.scan()
    assert library.snapshot()["books"][0]["title"] == "Son"
    library.close()
