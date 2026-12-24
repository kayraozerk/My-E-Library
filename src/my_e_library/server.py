"""Serve the local library, bundled UI, and revision events."""

import asyncio
import logging
import re
import subprocess
import sys
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, field_validator

from .library import Library

CSP = (
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
    "script-src 'self'; frame-ancestors 'none'"
)
SCAN_INTERVAL = 2
log = logging.getLogger(__name__)
STATIC = Path(__file__).with_name("static")


class BookPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    title: str | None = None
    authors: list[str] | None = None
    author_sort: str | None = None

    @field_validator("title", "author_sort")
    @classmethod
    def strip_text(cls, value):
        if value is not None:
            value = value.strip()
            if not value or len(value) > 4096:
                raise ValueError("Metin uzunluğu geçersiz.")
            # A lone surrogate could be stored but never sent back as JSON.
            value.encode()
        return value

    @field_validator("authors")
    @classmethod
    def strip_authors(cls, value):
        if value is None:
            return value
        if len(value) > 100:
            raise ValueError("Yazar sayısı sınırı aşıldı.")
        return [cls.strip_text(author) for author in value]


async def scan_loop(library, stop):
    while not stop.is_set():
        start = asyncio.get_running_loop().time()
        try:
            await asyncio.to_thread(library.scan)
        except Exception:
            log.exception("Kitap klasörü taranamadı.")
        elapsed = asyncio.get_running_loop().time() - start
        with suppress(TimeoutError):
            await asyncio.wait_for(stop.wait(), timeout=max(0, SCAN_INTERVAL - elapsed))


async def revision_events(library, request, closing=lambda: False):
    previous = None
    loop = asyncio.get_running_loop()
    heartbeat = loop.time()
    while not closing() and not await request.is_disconnected():
        revision = library.current_revision()
        if revision != previous:
            previous = revision
            heartbeat = loop.time()
            yield f'event: library\ndata: {{"revision":{revision}}}\n\n'
        elif loop.time() - heartbeat >= 15:
            heartbeat = loop.time()
            yield ":\n\n"
        await asyncio.sleep(0.2)


def create_app(books_dir, data_dir, port=8765, static_dir=STATIC):
    @asynccontextmanager
    async def lifespan(app):
        books_dir.mkdir(parents=True, exist_ok=True)
        library = Library(books_dir, data_dir)
        app.state.library = library
        stop = asyncio.Event()
        task = asyncio.create_task(scan_loop(library, stop))
        try:
            yield
        finally:
            stop.set()
            try:
                await task
            finally:
                await asyncio.to_thread(library.close)

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    hosts = {"127.0.0.1", "localhost", f"127.0.0.1:{port}", f"localhost:{port}"}

    @app.middleware("http")
    async def local_only(request, call_next):
        values = request.headers.getlist("host")
        if len(values) != 1 or values[0].lower() not in hosts:
            response = JSONResponse(
                {"detail": "Geçersiz Host başlığı."}, status_code=400
            )
        elif request.method not in {
            "GET",
            "HEAD",
            "OPTIONS",
        } and request.headers.getlist("origin") != [f"http://{values[0].lower()}"]:
            response = JSONResponse(
                {"detail": "İstek kaynağına izin verilmedi."}, status_code=403
            )
        else:
            response = await call_next(request)
        response.headers["Content-Security-Policy"] = CSP
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        return JSONResponse({"detail": "İstek alanları geçersiz."}, status_code=422)

    @app.get("/")
    def index():
        path = static_dir / "index.html"
        if not path.is_file():
            raise HTTPException(404, "Arayüz dosyası bulunamadı.")
        return FileResponse(path)

    if static_dir.is_dir():
        app.mount("/static", StaticFiles(directory=static_dir), name="static")

    @app.get("/api/library")
    def get_library(request: Request):
        return request.app.state.library.snapshot()

    @app.get("/api/covers/{book_id}.jpg")
    def get_cover(book_id: str, request: Request):
        if re.fullmatch(r"[0-9a-f]{16}", book_id):
            cover = request.app.state.library.cover(book_id)
            if cover:
                return Response(
                    cover,
                    media_type="image/jpeg",
                    headers={"Cache-Control": "no-cache"},
                )
        raise HTTPException(404, "Kapak bulunamadı.")

    @app.patch("/api/books/{book_id}")
    def edit_book(book_id: str, patch: BookPatch, request: Request):
        book = request.app.state.library.patch(
            book_id, patch.model_dump(exclude_unset=True)
        )
        if book is None:
            raise HTTPException(404, "Kitap bulunamadı.")
        return book

    @app.get("/api/events")
    async def events(request: Request):
        return StreamingResponse(
            revision_events(
                request.app.state.library,
                request,
                lambda: getattr(request.app.state, "closing", False),
            ),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache"},
        )

    @app.post("/api/open-folder")
    def open_folder():
        command = ["open", "-a", "Finder"] if sys.platform == "darwin" else ["xdg-open"]
        try:
            subprocess.Popen(
                [*command, str(books_dir)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except OSError:
            raise HTTPException(503, "Kitap klasörü açılamadı.") from None
        return {"ok": True}

    return app
