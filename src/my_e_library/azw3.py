"""Read bounded PalmDB/MOBI metadata and measure visible text."""

import io
import itertools
import re
import struct
from dataclasses import dataclass
from html.parser import HTMLParser

from PIL import Image

MAX_FILE = 128 * 1024 * 1024
MAX_RECORD = 32 * 1024 * 1024
MAX_TEXT = 32 * 1024 * 1024
MAX_PIXELS = 16_000_000
MISSING = 0xFFFFFFFF


class BookError(ValueError):
    """A book cannot be parsed safely."""


def u16(data, offset):
    return struct.unpack_from(">H", data, offset)[0]


def u32(data, offset):
    return struct.unpack_from(">I", data, offset)[0]


@dataclass
class Cover:
    jpeg: bytes
    color: str
    aspect: float


@dataclass
class BookData:
    title: str
    authors: list[str]
    publisher: str | None
    language: str | None
    pages: int
    length_estimated: bool
    cover: Cover | None


class Header:
    def __init__(self, record):
        if len(record) < 24 or record[16:20] != b"MOBI":
            raise BookError("MOBI başlığı bulunamadı.")
        end = 16 + u32(record, 20)
        if not 0x84 <= end <= len(record):
            raise BookError("MOBI başlığı eksik veya geçersiz.")
        self.record = record
        self.end = end
        self.encoding = {65001: "utf-8", 1252: "cp1252"}.get(u32(record, 28))
        self.version = u32(record, 36)
        self.image_index = u32(record, 0x6C)
        self.trailing = u16(record, 0xF2) if end >= 0xF4 else 0
        self.exth = {}
        if u32(record, 0x80) & 0x40:
            if len(record) < end + 12 or record[end : end + 4] != b"EXTH":
                raise BookError("EXTH başlığı eksik veya geçersiz.")
            limit = end + u32(record, end + 4)
            count = u32(record, end + 8)
            pos = end + 12
            if not pos <= limit <= len(record) or count > (limit - pos) // 8:
                raise BookError("EXTH tablosu eksik veya geçersiz.")
            for _ in range(count):
                if pos + 8 > limit:
                    raise BookError("EXTH kaydı eksik.")
                kind, size = struct.unpack_from(">II", record, pos)
                if size < 8 or pos + size > limit:
                    raise BookError("EXTH kayıt uzunluğu geçersiz.")
                self.exth.setdefault(kind, []).append(record[pos + 8 : pos + size])
                pos += size

    def number(self, kind):
        values = self.exth.get(kind)
        if values and len(values[0]) == 4:
            return u32(values[0], 0)
        return MISSING

    def strings(self, kind):
        return [value for raw in self.exth.get(kind, []) if (value := self.decode(raw))]

    def decode(self, raw):
        return raw.decode(self.encoding or "utf-8", "replace").strip("\x00 \t\r\n")

    def full_title(self):
        start, size = struct.unpack_from(">II", self.record, 0x54)
        if size and self.end <= start <= len(self.record) - size:
            return self.decode(self.record[start : start + size])
        return ""


def trim_trailing(data, flags):
    end = len(data)
    for bit in range(1, flags.bit_length()):
        if not flags & (1 << bit):
            continue
        size = 0
        for shift in range(0, 28, 7):
            pos = end - 1 - shift // 7
            if pos < 0:
                raise BookError("Metin kaydının sonu eksik.")
            byte = data[pos]
            size |= (byte & 127) << shift
            if byte & 128:
                break
        else:
            raise BookError("Metin kaydının sonu geçersiz.")
        if not shift // 7 + 1 <= size <= end:
            raise BookError("Metin kaydının sonu geçersiz.")
        end -= size
    if flags & 1:
        if not end or (size := (data[end - 1] & 3) + 1) > end:
            raise BookError("Metin kaydının karakter örtüşmesi geçersiz.")
        end -= size
    return data[:end]


def palmdoc(data, limit):
    out = bytearray()
    pos = 0
    while pos < len(data):
        byte = data[pos]
        pos += 1
        if 1 <= byte <= 8:
            if pos + byte > len(data):
                raise BookError("PalmDOC komutu eksik.")
            out.extend(data[pos : pos + byte])
            pos += byte
        elif byte <= 127:
            out.append(byte)
        elif byte >= 192:
            out.extend((32, byte ^ 128))
        else:
            if pos == len(data):
                raise BookError("PalmDOC komutu eksik.")
            pair = (byte << 8) | data[pos]
            pos += 1
            distance = (pair >> 3) & 2047
            if not 0 < distance <= len(out):
                raise BookError("PalmDOC geri başvurusu geçersiz.")
            for _ in range((pair & 7) + 3):
                out.append(out[-distance])
        if len(out) > limit:
            raise BookError("Açılmış metin uzunluğu geçersiz.")
    return out


class VisibleText(HTMLParser):
    hidden_tags = frozenset(("head", "script", "style", "template"))
    block_tags = frozenset(
        {
            "address",
            "article",
            "aside",
            "blockquote",
            "br",
            "dd",
            "div",
            "dl",
            "dt",
            "figcaption",
            "figure",
            "footer",
            "h1",
            "h2",
            "h3",
            "h4",
            "h5",
            "h6",
            "header",
            "hr",
            "li",
            "main",
            "nav",
            "ol",
            "p",
            "pre",
            "section",
            "table",
            "td",
            "th",
            "tr",
            "ul",
        }
    )

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.hidden = None
        self.characters = 0
        self.pending_space = False

    def handle_starttag(self, tag, attrs):
        if not self.hidden:
            if tag in self.hidden_tags:
                self.hidden = tag
            elif tag in self.block_tags:
                self.pending_space = True

    def handle_endtag(self, tag):
        if tag == self.hidden:
            self.hidden = None
        elif not self.hidden and tag in self.block_tags:
            self.pending_space = True

    def handle_data(self, data):
        if self.hidden:
            return
        words = re.findall(r"\S+", data)
        if words:
            if self.characters and (self.pending_space or data[0].isspace()):
                self.characters += 1
            self.characters += sum(map(len, words)) + len(words) - 1
            self.pending_space = data[-1].isspace()
        elif data:
            self.pending_space = True


def visible_length(records, base, header):
    raw = header.record
    expected = u32(raw, 4)
    compression, count, encryption = u16(raw, 0), u16(raw, 8), u16(raw, 12)
    if expected > MAX_TEXT:
        raise BookError("Metin boyutu sınırı aşıldı.")
    if base + count >= len(records):
        raise BookError("Metin kayıtları eksik.")
    if encryption or compression == 17480:
        return expected, True
    if compression not in (1, 2):
        raise BookError("MOBI sıkıştırması desteklenmiyor.")
    text = bytearray()
    for number in range(base + 1, base + count + 1):
        record = trim_trailing(records[number], header.trailing)
        remaining = expected - len(text)
        if compression == 2:
            record = palmdoc(record, remaining)
        if len(record) > remaining:
            raise BookError("Açılmış metin uzunluğu geçersiz.")
        text.extend(record)
    if len(text) != expected:
        raise BookError("Açılmış metin uzunluğu eksik.")
    if header.version >= 8 and header.end >= 0xC8:
        fdst, flows = struct.unpack_from(">II", raw, 0xC0)
        if flows > 1 or fdst not in (0, MISSING):
            index = base + fdst
            if not base < index < len(records):
                return expected, True
            flow = records[index]
            if len(flow) < 20 or flow[:4] != b"FDST":
                return expected, True
            pos, count = struct.unpack_from(">II", flow, 4)
            if not 12 <= pos <= len(flow) or not 0 < count <= (len(flow) - pos) // 8:
                return expected, True
            start, end = struct.unpack_from(">II", flow, pos)
            if not 0 <= start <= end <= len(text):
                return expected, True
            text = text[start:end]
    if not header.encoding:
        return expected, True
    parser = VisibleText()
    try:
        # Unclosed markup at the end makes older HTMLParser versions very slow.
        content, closed, tail = text.decode(header.encoding).rpartition(">")
        parser.feed(content + closed + tail.partition("<")[0])
        parser.close()
    except (UnicodeDecodeError, AssertionError):
        return expected, True
    if parser.hidden or (not parser.characters and expected):
        return expected, True
    return parser.characters, False


def make_cover(raw):
    try:
        with Image.open(
            io.BytesIO(raw), formats=("JPEG", "PNG", "GIF", "WEBP", "BMP")
        ) as image:
            if image.width * image.height > MAX_PIXELS:
                return None
            image.thumbnail((900, 900))
            rgba = image.convert("RGBA")
        rgb = Image.new("RGB", rgba.size, "white")
        rgb.paste(rgba, mask=rgba.getchannel("A"))
        colors = rgb.resize((48, 48)).quantize(colors=8).convert("RGB").getcolors()
        color = "#{:02x}{:02x}{:02x}".format(*max(colors)[1])
        output = io.BytesIO()
        rgb.save(output, "JPEG", quality=85)
        return Cover(output.getvalue(), color, rgb.width / rgb.height)
    except (
        OSError,
        ValueError,
        SyntaxError,
        struct.error,
        Image.DecompressionBombError,
    ):
        return None


def parse_book(data, fallback_title):
    if len(data) > MAX_FILE:
        raise BookError("Dosya boyutu sınırı aşıldı.")
    if len(data) < 78 or data[60:68] != b"BOOKMOBI":
        raise BookError("AZW3/MOBI dosya başlığı geçersiz.")
    count = u16(data, 76)
    table_end = 78 + count * 8
    if not count or table_end > len(data):
        raise BookError("PalmDB kayıt tablosu eksik.")
    offsets = [u32(data, 78 + i * 8) for i in range(count)] + [len(data)]
    records = []
    view = memoryview(data)
    for start, end in itertools.pairwise(offsets):
        if not table_end <= start <= end <= len(data) or end - start > MAX_RECORD:
            raise BookError("PalmDB kayıt sınırı geçersiz.")
        records.append(view[start:end])
    initial = Header(bytes(records[0]))
    base = 0
    header = initial
    boundary = initial.number(121)
    if boundary != MISSING:
        if not 0 < boundary < count:
            raise BookError("KF8 başlangıç kaydı geçersiz.")
        base = boundary + (records[boundary] == b"BOUNDARY")
        if base >= count or records[base - 1] != b"BOUNDARY":
            raise BookError("KF8 sınır kaydı geçersiz.")
        header = Header(bytes(records[base]))
        if header.version < 8:
            raise BookError("KF8 başlığı geçersiz.")
    characters, estimated = visible_length(records, base, header)

    def values(kind):
        return header.strings(kind) or initial.strings(kind)

    cover = None
    resources = ((initial, 0), (header, base)) if base else ((header, 0),)
    for metadata in (header, initial) if base else (header,):
        offset = metadata.number(201)
        if offset == MISSING:
            continue
        # Joint books share the resource records of the first section.
        for resource_header, start in resources:
            index = start + resource_header.image_index + offset
            if start < index < count:
                cover = make_cover(records[index])
                if cover:
                    break
        if cover:
            break
    title = next(iter(values(503)), None) or header.full_title() or initial.full_title()
    return BookData(
        title or fallback_title,
        values(100),
        next(iter(values(101)), None),
        next(iter(values(524)), None),
        max(1, round(characters / 1800)),
        estimated,
        cover,
    )
