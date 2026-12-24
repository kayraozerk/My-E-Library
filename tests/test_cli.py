import sys

from my_e_library import cli
from my_e_library.azw3 import parse_book


def test_demo_is_isolated(tmp_path, monkeypatch):
    user_books = tmp_path / "user-books"
    user_data = tmp_path / "user-data"
    monkeypatch.setenv("MY_E_LIBRARY_BOOKS", str(user_books))
    monkeypatch.setenv("MY_E_LIBRARY_DATA", str(user_data))
    monkeypatch.setattr(sys, "argv", ["my-e-library", "--demo", "--no-browser"])
    roots = []

    def serve(books, data, args):
        roots.append(books.parent)
        assert data.parent == books.parent
        assert args.port == 8765 and args.no_browser
        examples = list(books.glob("*.azw3"))
        assert len(examples) == 30
        lengths = [parse_book(path.read_bytes(), "").pages for path in examples]
        assert min(lengths) < 100 and max(lengths) > 1000

    monkeypatch.setattr(cli, "serve", serve)
    cli.main()
    assert not roots[0].exists()
    assert not user_books.exists() and not user_data.exists()


def test_port_fallback_keeps_the_first_available_socket(monkeypatch):
    import errno

    sockets = []

    class FakeSocket:
        def __init__(self):
            self.closed = False
            self.listening = False
            sockets.append(self)

        def setsockopt(self, level, option, value):
            pass

        def bind(self, address):
            self.address = address
            if address[1] == 8765:
                raise OSError(errno.EADDRINUSE, "occupied")

        def listen(self, backlog):
            self.listening = True

        def close(self):
            self.closed = True

    monkeypatch.setattr(cli.socket, "socket", FakeSocket)
    listener = cli.bind_port(8765)
    assert sockets[0].closed
    assert listener is sockets[1]
    assert listener.address == ("127.0.0.1", 8766)
    assert listener.listening
