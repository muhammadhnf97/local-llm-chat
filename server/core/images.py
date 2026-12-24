import base64
from pathlib import Path
from uuid import uuid4

UPLOAD_DIR = Path(__file__).parent.parent / "uploads"

_EXT = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
}


def save_upload(b64: str, mime: str) -> str:
    """Decode base64 and write the file; return path relative to UPLOAD_DIR."""
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    name = f"{uuid4().hex}.{_EXT.get(mime, 'png')}"
    (UPLOAD_DIR / name).write_bytes(base64.b64decode(b64))
    return name


def to_base64(path: str) -> str:
    """Read a stored image as base64 — only call when a consumer needs it
    (e.g. re-feeding Ollama). Serving to the browser uses the file directly."""
    return base64.b64encode((UPLOAD_DIR / path).read_bytes()).decode()


def delete_upload(path: str) -> None:
    try:
        (UPLOAD_DIR / path).unlink(missing_ok=True)
    except OSError:
        pass
