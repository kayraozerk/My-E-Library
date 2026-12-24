"""Build Turkish sort keys for shelf metadata."""

import re
import unicodedata

# Turkish order, with q, w and x kept in place for foreign names.
ALPHABET = "abcçdefgğhıijklmnoöpqrsştuüvwxyz"
WEIGHTS = {char: i for i, char in enumerate(ALPHABET)}
TURKISH_LOWER = str.maketrans({"I": "ı", "İ": "i"})
TURKISH_UPPER = str.maketrans({"ı": "I", "i": "İ"})
SUFFIXES = {"jr", "sr", "ii", "iii", "iv", "v"}


def normalize(value):
    value = unicodedata.normalize("NFC", value)
    return " ".join(value.translate(TURKISH_LOWER).casefold().split())


def fold(char):
    """Reduce other accented letters (é, â, ñ) to their base letter."""
    return char if char in WEIGHTS else unicodedata.normalize("NFD", char)[0]


def sort_key(value):
    parts = re.split(r"([0-9]+)", normalize(value))
    key = []
    for i, part in enumerate(parts):
        if i % 2:
            number = part.lstrip("0")
            key.append((1, len(number), number))
        else:
            key.append(
                (
                    0,
                    tuple(
                        WEIGHTS.get(char, len(WEIGHTS) + ord(char))
                        for char in map(fold, part)
                    ),
                )
            )
    return tuple(key)


def letter(value):
    char = "".join(map(fold, normalize(value)[:1]))
    return char.translate(TURKISH_UPPER).upper() if char in WEIGHTS else "#"


def sort_name(name):
    pieces = [part.strip() for part in name.split(",")]
    while len(pieces) > 1 and pieces[-1].lower().rstrip(".") in SUFFIXES:
        pieces.pop()
    if len(pieces) > 1:
        return ", ".join(pieces)
    name = pieces[0]
    parts = name.split()
    while len(parts) > 1 and parts[-1].lower().rstrip(".") in SUFFIXES:
        parts.pop()
    return ", ".join(filter(None, (parts[-1], " ".join(parts[:-1])))) if parts else ""
