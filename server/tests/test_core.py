"""Pure-logic tests: image validation, similarity, regex gates, filenames."""

import base64

from core.embed import try_embed
from core.images import MAX_UPLOAD_BYTES, decode_image, save_named_upload, _slug
from core.utils import INDEX_SKIP_RE, ORIENTATION_RE, cosine_sim, format_qa

# minimal valid 1x1 red PNG
PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ"
    "AAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def png_data_url() -> str:
    return f"data:image/png;base64,{PNG_B64}"


def test_decode_image_accepts_valid_png():
    assert decode_image(png_data_url()) is not None


def test_decode_image_accepts_bare_base64():
    result = decode_image(PNG_B64)
    assert result is not None
    assert result[0] == "image/png"


def test_decode_image_rejects_non_image():
    fake = base64.b64encode(b"hello world, definitely not an image").decode()
    assert decode_image(f"data:image/png;base64,{fake}") is None


def test_decode_image_rejects_oversize():
    big = base64.b64encode(
        b"\x89PNG" + b"\x00" * (MAX_UPLOAD_BYTES + 1)
    ).decode()
    assert decode_image(f"data:image/png;base64,{big}") is None


def test_decode_image_rejects_garbage_base64():
    assert decode_image("data:image/png;base64,!!!not-base64!!!") is None


def test_cosine_sim_identical_is_one():
    assert abs(cosine_sim([1.0, 2.0], [1.0, 2.0]) - 1.0) < 1e-9


def test_cosine_sim_orthogonal_is_zero():
    assert cosine_sim([1.0, 0.0], [0.0, 1.0]) == 0.0


def test_cosine_sim_zero_vector_is_zero():
    assert cosine_sim([0.0, 0.0], [1.0, 1.0]) == 0.0


def test_orientation_regex_matches_meta_questions():
    assert ORIENTATION_RE.search("what did we talk about earlier?")
    assert not ORIENTATION_RE.search("how do I cook rice")


def test_index_skip_excludes_meta_but_not_content():
    assert INDEX_SKIP_RE.search("do you remember our conversation?")
    assert not INDEX_SKIP_RE.search("my cat is called Whiskers")


def test_slug_makes_meaningful_names():
    assert _slug("My Cool Chat!") == "my-cool-chat"
    assert _slug("   ") == ""


def test_named_upload_has_readable_stem(tmp_path, monkeypatch):
    import core.images as images

    monkeypatch.setattr(images, "UPLOAD_DIR", tmp_path)
    name = save_named_upload(PNG_B64, "image/png", "My Chat-12-0")
    assert name.startswith("my-chat-12-0-")
    assert name.endswith(".png")
    assert (tmp_path / name).is_file()


def test_try_embed_returns_none_on_failure(monkeypatch):
    import core.embed as embed_mod

    def boom(text):
        raise ConnectionError("ollama is down")

    monkeypatch.setattr(embed_mod, "embed", boom)
    assert try_embed("hello") is None


def test_format_qa_labels_speakers():
    out = format_qa("how are you", "fine", "teacher")
    assert out == "Q(user): how are you\nA(teacher): fine"


def test_format_qa_falls_back_to_assistant():
    out = format_qa("hi", "hello", None)
    assert "A(assistant): hello" in out


def test_repo_path_namespaces():
    """Registry path resolution: bare names are library/-namespaced,
    community models carry their own namespace."""
    from routers.models import repo_path

    assert repo_path("qwen3") == "library/qwen3"
    assert repo_path("x/flux2-klein") == "x/flux2-klein"
    assert repo_path("gurubot/self-after-dark") == "gurubot/self-after-dark"


class _FakeDeleteResp:
    status_code = 200
    text = ""


class _FakeOllamaClient:
    def __init__(self, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass

    async def request(self, method, path, json=None):
        return _FakeDeleteResp()


async def test_delete_model_removes_row(db, monkeypatch):
    import httpx

    from models.llm import LLMModel
    from routers.models import delete_model

    monkeypatch.setattr(httpx, "AsyncClient", _FakeOllamaClient)
    await LLMModel.create(name="a:latest", capabilities=["completion"])
    await delete_model("a:latest")
    assert await LLMModel.get_or_none(name="a:latest") is None


async def test_delete_default_promotes_another(db, monkeypatch):
    import httpx

    from models.llm import LLMModel
    from routers.models import delete_model

    monkeypatch.setattr(httpx, "AsyncClient", _FakeOllamaClient)
    await LLMModel.create(
        name="a:latest", capabilities=["completion"], is_default=True
    )
    await LLMModel.create(name="b:latest", capabilities=["completion"])
    await delete_model("a:latest")
    b = await LLMModel.get(name="b:latest")
    assert b.is_default is True


async def test_delete_nondefault_keeps_default(db, monkeypatch):
    import httpx

    from models.llm import LLMModel
    from routers.models import delete_model

    monkeypatch.setattr(httpx, "AsyncClient", _FakeOllamaClient)
    await LLMModel.create(
        name="a:latest", capabilities=["completion"], is_default=True
    )
    await LLMModel.create(name="b:latest", capabilities=["completion"])
    await delete_model("b:latest")
    a = await LLMModel.get(name="a:latest")
    assert a.is_default is True
