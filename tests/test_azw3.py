import struct

import pytest

from my_e_library.azw3 import BookError, parse_book

# Fixed binary records independent of the demo writer.
PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c02"
    "0000000b4944415478da6364f80f00010501012718e3660000000049454e44ae426082"
)
EXTH_OLD = bytes.fromhex(
    "455854480000002100000002000000790000000c00000003000001f70000000958"
)
EXTH_NEW = bytes.fromhex(
    "455854480000003f00000005"
    "000001f70000000b4b4638"
    "000000640000000941"
    "000000640000000942"
    "0000020c0000000a7472"
    "000000c90000000c00000000"
)


def header(prefix, version, exth, images=0xFFFFFFFF, flags=0, fdst=None):
    raw = bytearray(248)
    raw[:8] = bytes.fromhex("4d4f4249000000f8")
    raw[12:16] = bytes.fromhex("0000fde9")
    raw[20:24] = version.to_bytes(4, "big")
    raw[92:96] = images.to_bytes(4, "big")
    raw[112:116] = bytes.fromhex("00000040")
    raw[226:228] = flags.to_bytes(2, "big")
    if fdst:
        raw[176:184] = struct.pack(">II", fdst, 2)
    return bytes.fromhex(prefix) + raw + exth


def palm(records):
    offset = 80 + 8 * len(records)
    entries = []
    for record in records:
        entries.append(offset.to_bytes(4, "big") + b"\0" * 4)
        offset += len(record)
    return (
        b"\0" * 60
        + b"BOOKMOBI"
        + b"\0" * 8
        + len(records).to_bytes(2, "big")
        + b"".join(entries)
        + b"\0\0"
        + b"".join(records)
    )


def test_joint_palmdoc_cover_and_trailing():
    # A literal A plus 720 distance-1 copies of length 10 makes 7201 letters.
    text = bytes.fromhex("41800f") + bytes.fromhex("800f") * 719
    text += bytes.fromhex("00 5582")
    old = header("00010000000000010001000000000000", 6, EXTH_OLD, images=5)
    new = header("0002000000001c210001000000000000", 8, EXTH_NEW, flags=3)
    book = parse_book(palm([old, b"X", b"BOUNDARY", new, text, PNG]), "fallback")
    assert (book.title, book.authors, book.language) == ("KF8", ["A", "B"], "tr")
    assert book.pages == 4 and not book.length_estimated
    assert book.cover.jpeg.startswith(b"\xff\xd8")
    assert book.cover.aspect == 1


def test_fdst_and_visible_text():
    main = (
        b"<html><head><style>" + b"x" * 8000 + b"</style></head><p>A&nbsp;B</p></html>"
    )
    text = main + b"c" * 9000
    prefix = struct.pack(">HHIHHHH", 1, 0, len(text), 1, 4096, 0, 0).hex()
    h = header(prefix, 8, EXTH_NEW, fdst=2)
    fdst = struct.pack(">4s6I", b"FDST", 12, 2, 0, len(main), len(main), len(text))
    book = parse_book(palm([h, text, fdst]), "fallback")
    assert book.pages == 1 and not book.length_estimated and book.cover is None


@pytest.mark.parametrize("compression, drm", [(17480, 0), (2, 2)])
def test_unsupported_text_is_estimated(compression, drm):
    prefix = struct.pack(">HHIHHHH", compression, 0, 9000, 1, 4096, drm, 0).hex()
    book = parse_book(palm([header(prefix, 8, EXTH_NEW), b"encrypted"]), "fallback")
    assert (book.pages, book.length_estimated) == (5, True)


@pytest.mark.parametrize("record", [b"\x80", b"\x80\x00", b"\x05A", b"\x41"])
def test_bad_palmdoc(record):
    h = header("00020000000000040001000000000000", 8, EXTH_NEW)
    with pytest.raises(BookError, match="PalmDOC|metin uzunluğu"):
        parse_book(palm([h, record]), "fallback")


def test_short_exth_and_bad_boundary():
    h = header("00010000000000000000000000000000", 8, EXTH_NEW[:-1])
    with pytest.raises(BookError, match="EXTH"):
        parse_book(palm([h]), "fallback")
    h = header("00010000000000000000000000000000", 6, EXTH_OLD)
    with pytest.raises(BookError, match="KF8"):
        parse_book(palm([h, b"one", b"two", b"three"]), "fallback")


def test_invalid_cover_keeps_book():
    h = header("00010000000000010001000000000000", 8, EXTH_NEW, images=2)
    book = parse_book(palm([h, b"A", b"bad image"]), "fallback")
    assert book.title == "KF8" and book.cover is None
