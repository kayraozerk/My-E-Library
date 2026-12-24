"""Generate synthetic books for an isolated demo."""

import struct


def fake_book(title, authors, html, *, cover=None, language="tr"):
    text = html.encode()
    metadata = [(503, title.encode()), (524, language.encode())]
    metadata.extend((100, author.encode()) for author in authors)
    if cover is not None:
        metadata.append((201, b"\0" * 4))
    entries = b"".join(
        struct.pack(">II", kind, 8 + len(raw)) + raw for kind, raw in metadata
    )
    exth = struct.pack(">4sII", b"EXTH", 12 + len(entries), len(metadata)) + entries

    header = bytearray(264)
    struct.pack_into(">H", header, 0, 1)
    struct.pack_into(">IHH", header, 4, len(text), 1, 4096)
    struct.pack_into(">4s5I", header, 16, b"MOBI", 248, 2, 65001, 1, 8)
    struct.pack_into(">I", header, 0x6C, 2 if cover is not None else 0xFFFFFFFF)
    struct.pack_into(">I", header, 0x80, 0x40)
    records = [bytes(header) + exth, text]
    if cover is not None:
        records.append(cover)
    database = bytearray(78 + 8 * len(records) + 2)
    database[60:68] = b"BOOKMOBI"
    struct.pack_into(">H", database, 76, len(records))
    offset = len(database)
    for i, record in enumerate(records):
        struct.pack_into(">II", database, 78 + i * 8, offset, i + 1)
        offset += len(record)
    return bytes(database) + b"".join(records)


# Public domain works; page counts are only plausible, the text is filler.
DEMO_BOOKS = [
    ("Pride and Prejudice", "Jane Austen", 410),
    ("Seyahatname'den Seçmeler", "Evliya Çelebi", 330),
    ("Beyaz Geceler", "Fyodor Dostoyevski", 95),
    ("Karamazov Kardeşler", "Fyodor Dostoyevski", 1060),
    ("Suç ve Ceza", "Fyodor Dostoyevski", 690),
    ("Üç Silahşor", "Alexandre Dumas", 780),
    ("Araba Sevdası", "Recaizade Mahmut Ekrem", 260),
    ("Middlemarch", "George Eliot", 920),
    ("Notre Dame'ın Kamburu", "Victor Hugo", 560),
    ("Sefiller", "Victor Hugo", 1480),
    ("Dava", "Franz Kafka", 270),
    ("Şato", "Franz Kafka", 400),
    ("İntibah", "Namık Kemal", 220),
    ("Eylül", "Mehmet Rauf", 310),
    ("Bomba", "Ömer Seyfettin", 110),
    ("Kaşağı", "Ömer Seyfettin", 80),
    ("Yüksek Ökçeler", "Ömer Seyfettin", 170),
    ("Sergüzeşt", "Samipaşazade Sezai", 140),
    ("Frankenstein", "Mary Shelley", 280),
    ("Kırmızı ve Siyah", "Stendhal", 620),
    ("Şair Evlenmesi", "Şinasi", 60),
    ("Anna Karenina", "Lev Tolstoy", 1010),
    ("İvan İlyiç'in Ölümü", "Lev Tolstoy", 100),
    ("Savaş ve Barış", "Lev Tolstoy", 1400),
    ("Aşk-ı Memnu", "Halit Ziya Uşaklıgil", 510),
    ("Mai ve Siyah", "Halit Ziya Uşaklıgil", 380),
    ("Denizler Altında Yirmi Bin Fersah", "Jules Verne", 480),
    ("Aya Yolculuk", "Jules Verne", 210),
    ("Dorian Gray'in Portresi", "Oscar Wilde", 250),
    ("Binbir Gece Masalları", None, 880),
]


def populate_demo(books_dir):
    """Write books without covers; the interface draws one for each."""
    sentence = "Rüzgâr dinerken kıyıdaki lambalar birer birer yandı. "
    books_dir.mkdir(parents=True)
    for title, author, pages in DEMO_BOOKS:
        text = sentence * (pages * 1800 // len(sentence))
        html = f"<html><body><p>{text}</p></body></html>"
        authors = [author] if author else []
        (books_dir / f"{title}.azw3").write_bytes(fake_book(title, authors, html))
