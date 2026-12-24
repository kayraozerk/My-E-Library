"""Run the local application on the first available loopback port."""

import argparse
import asyncio
import errno
import os
import signal
import socket
import sys
import webbrowser
from contextlib import suppress
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn

from .demo import populate_demo
from .server import create_app


class LocalServer(uvicorn.Server):
    def __init__(self, config, open_browser):
        super().__init__(config)
        self.open_browser = open_browser

    def handle_exit(self, sig, frame):
        # Let open event streams finish so shutdown is quick and quiet.
        self.config.app.state.closing = True
        super().handle_exit(sig, frame)

    async def startup(self, sockets=None):
        await super().startup(sockets)
        if self.started:
            url = f"http://127.0.0.1:{self.config.port}"
            print(f"Kütüphane: {url}", flush=True)
            if self.open_browser:
                await asyncio.to_thread(webbrowser.open, url)


def bind_port(start):
    for port in range(start, 65536):
        listener = socket.socket()
        try:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind(("127.0.0.1", port))
            listener.listen(socket.SOMAXCONN)
        except OSError as exc:
            listener.close()
            if exc.errno != errno.EADDRINUSE:
                raise
        else:
            return listener
    raise OSError("Kullanılabilir bağlantı noktası bulunamadı.")


def data_directory():
    if sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    return Path(
        os.environ.get("MY_E_LIBRARY_DATA") or base / "My-E-Library"
    ).expanduser()


def serve(books_dir, data_dir, args):
    with bind_port(args.port) as listener:
        port = listener.getsockname()[1]
        config = uvicorn.Config(
            create_app(books_dir, data_dir, port),
            host="127.0.0.1",
            port=port,
            log_level="warning",
            timeout_graceful_shutdown=3,
        )
        with suppress(KeyboardInterrupt):
            LocalServer(config, not args.no_browser).run(sockets=[listener])


def main():
    parser = argparse.ArgumentParser(description="Yerel e-kitap kütüphanesini aç.")
    parser._positionals.title = "konumsal bağımsız değişkenler"
    parser._optionals.title = "seçenekler"
    parser.add_argument("--books", type=Path, help="Kitap klasörü")
    parser.add_argument(
        "--port", type=int, default=8765, help="İlk denenecek bağlantı noktası"
    )
    parser.add_argument("--no-browser", action="store_true", help="Tarayıcıyı açma")
    parser.add_argument(
        "--demo", action="store_true", help="Geçici örnek kütüphaneyi aç"
    )
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Bağlantı noktası 1 ile 65535 arasında olmalı.")
    if args.demo:
        # Exit normally so the temporary directory is removed.
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
        with TemporaryDirectory(prefix="my-e-library-") as directory:
            root = Path(directory)
            books = root / "books"
            populate_demo(books)
            serve(books, root / "data", args)
    else:
        default = Path.home() / "Desktop" / "Kitaplarım"
        books = args.books or Path(os.environ.get("MY_E_LIBRARY_BOOKS") or default)
        serve(books.expanduser().absolute(), data_directory(), args)
