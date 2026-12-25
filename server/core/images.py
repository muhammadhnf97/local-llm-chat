import base64
import re
from pathlib import Path
from uuid import uuid4

UPLOAD_DIR = Path(__file__).parent.parent / "uploads"
MAX_UPLOAD_BYTES = 1024 * 1024  # 1 MB decoded

_EXT = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
}

_SIGS = [
    (b"\x89PNG", "image/png"),
    (b"\xff\xd8", "image/jpeg"),
    (b"GIF8", "image/gif"),
    (b"RIFF", "image/webp"),
]


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60]


def save_named_upload(b64: str, mime: str, stem: str) -> str:
    """Write the file as <slug>-<id>.<ext>; return path relative to UPLOAD_DIR."""
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    name = (
        f"{_slug(stem) or 'image'}-{uuid4().hex[:8]}."
        f"{_EXT.get(mime, 'png')}"
    )
    (UPLOAD_DIR / name).write_bytes(base64.b64decode(b64))
    return name


def decode_image(raw: str) -> tuple[str, str] | None:
    """Strict decode for user-facing uploads: data-URL or bare base64 that
    actually sniffs as png/jpg/gif/webp and is <= MAX_UPLOAD_BYTES decoded.
    Returns (mime, base64) or None."""
    if raw.startswith("data:"):
        b64 = raw.split(",", 1)[1] if "," in raw else ""
    else:
        b64 = raw
    try:
        data = base64.b64decode(b64, validate=True)
    except Exception:
        return None
    if not data or len(data) > MAX_UPLOAD_BYTES:
        return None
    head = data[:12]
    mime = next((m for sig, m in _SIGS if head.startswith(sig)), None)
    if mime == "image/webp" and head[8:12] != b"WEBP":
        mime = None
    if mime is None:
        return None
    return mime, b64


def to_base64(path: str) -> str:
    """Read a stored image as base64 — only call when a consumer needs it
    (e.g. re-feeding Ollama). Serving to the browser uses the file directly."""
    return base64.b64encode((UPLOAD_DIR / path).read_bytes()).decode()


def delete_upload(path: str) -> None:
    try:
        (UPLOAD_DIR / path).unlink(missing_ok=True)
    except OSError:
        pass
