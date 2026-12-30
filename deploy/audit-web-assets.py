import html
import json
import re
import struct
import sys
import unicodedata
from pathlib import Path
from urllib.parse import unquote

DIST = Path("apps/web/dist")
FONT_FILES = Path("node_modules/@fontsource/fira-sans/files")
EXTENSIONS = {".html", ".js", ".css", ".png", ".webp", ".woff", ".woff2", ".webmanifest"}
PNG_CHUNKS = {b"IHDR", b"IDAT", b"IEND", b"pHYs", b"sRGB", b"gAMA", b"cHRM", b"PLTE", b"tRNS"}
FIXTURE_MARKERS = {
    "18 Example Avenue",
    "Образец удостоверения",
    "Маркер Альфа",
    "browser-test-challenge",
    "Синтетический адрес Universe",
}


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for key, item in value.items():
            yield key
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)


def normalize(text):
    return unicodedata.normalize("NFC", re.sub(r"\s+", " ", text.strip())).casefold()


def safe_png(raw):
    if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return False
    pos = 8
    while pos + 12 <= len(raw):
        size, tag = struct.unpack_from(">I4s", raw, pos)
        if tag not in PNG_CHUNKS:
            return False
        pos += 12 + size
        if tag == b"IEND":
            return size == 0 and pos == len(raw)
    return False


def safe_webp(raw):
    if len(raw) < 12 or raw[:4] != b"RIFF" or raw[8:12] != b"WEBP":
        return False
    if struct.unpack_from("<I", raw, 4)[0] != len(raw) - 8:
        return False
    pos = 12
    chunks = []
    while pos + 8 <= len(raw):
        tag, size = struct.unpack_from("<4sI", raw, pos)
        end = pos + 8 + size
        pos = end + size % 2
        if pos > len(raw) or (size % 2 and raw[end] != 0):
            return False
        chunks.append(tag)
    return pos == len(raw) and chunks in ([b"VP8 "], [b"VP8L"], [b"VP8X", b"ALPH", b"VP8 "])


sources = ()
if len(sys.argv) > 1:
    source = Path(sys.argv[1])
    if not source.is_dir():
        sys.exit("Private audit data directory does not exist")
    sources = source.glob("*.json")
private = {
    normalize(text)
    for file in sources
    for text in strings(json.loads(file.read_text()))
    if len(text.strip()) >= 20
}
urls = {text for text in private if text.startswith(("https://", "http://"))}
private.update(normalize(unquote(url)) for url in urls)
private.update(normalize(text) for text in FIXTURE_MARKERS)
private.discard("google drive / docs")  # Shared wording from the navigation.

problems = []
asset_count = 0
for file in sorted(DIST.rglob("*")):
    if not file.is_file():
        continue
    asset_count += 1
    ext = file.suffix
    raw = file.read_bytes()
    decoded = raw.decode("utf-8", "ignore")
    if ext not in EXTENSIONS:
        problems.append((file.name, "unexpected asset type"))
    for form in (decoded, html.unescape(decoded), unquote(decoded)):
        content = normalize(form)
        if any(text in content for text in private):
            problems.append((file.name, "legacy or fixture data"))
            break
    if ext == ".png" and not safe_png(raw):
        problems.append((file.name, "unexpected PNG metadata or data after IEND"))
    if ext == ".webp" and not safe_webp(raw):
        problems.append((file.name, "unexpected WebP chunks or trailing data"))
    if ext in {".woff", ".woff2"}:
        if not any(raw == font.read_bytes() for font in FONT_FILES.glob("*" + ext)):
            problems.append((file.name, "font differs from dependency"))
    if ext == ".html":
        shell_marker = "<main data-not-found" if file == DIST / "404.html" else "data-content-view"
        if (
            "noindex, nofollow, noarchive" not in decoded
            or "<!--#include" in decoded
            or shell_marker not in decoded
        ):
            problems.append((file.name, "unexpected HTML shell"))
    if ext in {".js", ".html", ".css"} and re.search(
        r"sourceMappingURL=|serviceWorker\s*\.\s*register\s*\(", decoded
    ):
        problems.append((file.name, "source map or service worker registration"))

if problems:
    for name, problem in problems:
        print(f"{name}: {problem}", file=sys.stderr)
    sys.exit(1)
print(f"Audited {asset_count} public assets against {len(private)} private and fixture values")
