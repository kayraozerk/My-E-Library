import asyncio
import time

from fastapi.testclient import TestClient
from test_azw3 import PNG

from my_e_library.demo import fake_book
from my_e_library.server import CSP, create_app, revision_events

BASE_URL = "http://127.0.0.1:8765"
ORIGIN = {"Origin": BASE_URL}


def test_http_contract_and_security(tmp_path, monkeypatch):
    books = tmp_path / "books"
    static = tmp_path / "static"
    static.mkdir()
    (static / "script.js").write_text("void 0")
    app = create_app(books, tmp_path / "data", static_dir=static)
    with TestClient(app, base_url=BASE_URL) as client:
        assert client.get("/").status_code == 404
        (static / "index.html").write_text("<h1>Raf</h1>")
        assert client.get("/").text == "<h1>Raf</h1>"
        assert client.get("/static/script.js").text == "void 0"
        assert client.get("/script.js").status_code == 404
        invalid = client.get("/api/library", headers={"Host": "evil.example"})
        assert invalid.status_code == 400
        assert invalid.headers["Content-Security-Policy"] == CSP
        assert invalid.headers["X-Content-Type-Options"] == "nosniff"

        (books / "a.azw3").write_bytes(
            fake_book("Bir", ["Ada Önal"], "<p>Bir</p>", cover=PNG)
        )
        app.state.library.scan()
        app.state.library.scan()
        result = client.get("/api/library").json()
        assert set(result) == {"books", "errors", "books_dir", "scanning", "revision"}
        book = result["books"][0]
        assert set(book) == {
            "id",
            "title",
            "authors",
            "publisher",
            "language",
            "pages",
            "length_estimated",
            "author_key",
            "author_sort",
            "author_letter",
            "title_letter",
            "edited",
            "cover_url",
            "color",
            "cover_aspect",
            "added_at",
            "file",
        }
        cover = client.get(book["cover_url"])
        assert cover.headers["content-type"] == "image/jpeg"
        assert cover.content.startswith(b"\xff\xd8")
        assert client.get("/api/covers/unknown.jpg").status_code == 404

        path = f"/api/books/{book['id']}"
        assert client.patch(path, json={"title": "İki"}).status_code == 403
        assert (
            client.patch(
                path, headers={"Origin": "http://localhost:8765"}, json={}
            ).status_code
            == 403
        )
        for payload in [
            {"bad": None},
            {"title": " "},
            {"authors": [" "]},
            {"authors": [7]},
        ]:
            assert client.patch(path, headers=ORIGIN, json=payload).status_code == 422
        assert (
            client.patch("/api/books/unknown", headers=ORIGIN, json={}).status_code
            == 404
        )
        edited = client.patch(
            path, headers=ORIGIN, json={"title": "İki", "authors": []}
        ).json()
        assert edited["edited"] and edited["title"] == "İki" and edited["authors"] == []
        assert client.get("/api/library").json()["revision"] == result["revision"] + 1
        lone = client.patch(
            path,
            headers=ORIGIN | {"Content-Type": "application/json"},
            content=b'{"title": "\\ud800"}',
        )
        assert lone.status_code == 422
        assert client.get("/api/library").status_code == 200
        reverted = client.patch(path, headers=ORIGIN, json={"title": None}).json()
        assert (
            reverted["edited"]
            and reverted["title"] == "Bir"
            and reverted["authors"] == []
        )

        class Connected:
            async def is_disconnected(self):
                return False

        async def check_events():
            events = revision_events(app.state.library, Connected())
            current = result["revision"] + 2
            assert (
                await anext(events)
                == f'event: library\ndata: {{"revision":{current}}}\n\n'
            )
            app.state.library.patch(book["id"], {"authors": None})
            assert (
                await anext(events)
                == f'event: library\ndata: {{"revision":{current + 1}}}\n\n'
            )
            await events.aclose()

        asyncio.run(check_events())
        commands = []
        monkeypatch.setattr(
            "my_e_library.server.subprocess.Popen",
            lambda argv, **kw: commands.append(argv),
        )
        assert client.post("/api/open-folder", headers=ORIGIN).json() == {"ok": True}
        assert commands[0][-1] == str(books)


def test_300_books_appear_within_five_seconds(tmp_path):
    books = tmp_path / "books"
    app = create_app(books, tmp_path / "data", static_dir=tmp_path / "no-ui")
    with TestClient(app, base_url=BASE_URL) as client:
        for i in range(299):
            (books / f"{i}.azw3").write_bytes(
                fake_book(f"Kitap {i}", ["Ada Önal"], "<p>Metin</p>")
            )
        app.state.library.scan()
        app.state.library.scan()
        assert len(client.get("/api/library").json()["books"]) == 299
        started = time.monotonic()
        (books / "new.azw3").write_bytes(
            fake_book("Kitap 299", ["Ada Önal"], "<p>Metin</p>")
        )
        while time.monotonic() - started < 5:
            result = client.get("/api/library").json()
            if len(result["books"]) == 300:
                assert time.monotonic() - started < 5
                assert result["books"][-1]["title"] == "Kitap 299"
                return
            time.sleep(0.05)
        raise AssertionError("New book did not appear within five seconds.")
