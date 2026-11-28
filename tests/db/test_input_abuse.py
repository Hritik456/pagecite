"""Input abuse (P5C): bodies, JSON shapes, filenames, sizes, checksums. Every rejection is a 4xx envelope."""

import pytest

from apps.api.keys import object_key, safe_filename, tenant_prefix
from apps.api.retrieval.prompt import title_from_filename
from tests.helpers import auth, file_spec, pdf_bytes


def envelope(resp, status: int) -> str:
    assert resp.status_code == status, (resp.status_code, resp.get_data(as_text=True)[:200])
    err = resp.get_json()["error"]
    assert {"code", "message", "request_id"} <= set(err)
    assert "Traceback" not in resp.get_data(as_text=True)
    return err["code"]


def test_body_over_1_mib_is_413_even_without_the_proxy(client, make_tenant):
    # Caddy caps /api bodies at 1 MB; the API must not depend on that (defense in depth).
    _, key = make_tenant()
    big = {"files": [file_spec("a.pdf", pdf_bytes())], "pad": "x" * (2 * 1024 * 1024)}
    code = envelope(client.post("/batches", json=big, headers=auth(key)), 413)
    assert code == "REQUEST_ENTITY_TOO_LARGE"


@pytest.mark.parametrize("data,content_type,status", [
    ("{not json", "application/json", 400),
    ("[1, 2, 3]", "application/json", 422),
    ("null", "application/json", 422),
    ('"a string"', "application/json", 422),
    ('{"files": "x"}', "application/json", 422),
    ("files=1", "application/x-www-form-urlencoded", 415),
])
def test_malformed_batch_bodies(client, make_tenant, data, content_type, status):
    _, key = make_tenant()
    envelope(client.post("/batches", data=data, content_type=content_type, headers=auth(key)), status)


@pytest.mark.parametrize("data,status", [
    ("{not json", 400), ("[]", 422), ("null", 422), ('{"question": 42}', 422), ('{"question": ""}', 422),
    ('{"question": "   "}', 422), ('{"question": "ok", "stream": "yes please"}', 422),
])
def test_malformed_ask_bodies(client, make_tenant, data, status):
    _, key = make_tenant()
    envelope(client.post("/ask", data=data, content_type="application/json", headers=auth(key)), status)


@pytest.mark.parametrize("size,sha,status", [
    (-1, None, 422), (0, None, 422), (2**63, None, 413), (10, "a" * 63, 422), (10, "g" * 64, 422),
    (10, "a" * 64 + "\n", 422),
])
def test_bad_sizes_and_checksums(client, make_tenant, size, sha, status):
    _, key = make_tenant()
    spec = {**file_spec("a.pdf", pdf_bytes()), "size": size}
    if sha is not None:
        spec["sha256"] = sha
    envelope(client.post("/batches", json={"files": [spec]}, headers=auth(key)), status)


NASTY_NAMES = [
    "../../../etc/passwd.pdf", "..\\..\\windows\\system32\\a.pdf", "a\x00b.pdf", "CON.pdf",
    "report\u202efdp.exe.pdf", "\u200f\u2066x\u2069.pdf", "\U0001f600" * 60 + ".pdf", "x" * 250 + ".pdf",
    "<img src=x onerror=alert(1)>.pdf", ".hidden.pdf", "   .pdf",
]


@pytest.mark.parametrize("name", NASTY_NAMES)
def test_nasty_filenames_stay_inside_the_tenant_prefix(client, make_tenant, fake_storage, name):
    tenant_id, key = make_tenant()
    resp = client.post("/batches", json={"files": [file_spec(name, pdf_bytes())]}, headers=auth(key))
    assert resp.status_code in (201, 415, 422), resp.get_data(as_text=True)[:200]
    if resp.status_code == 201:
        (key_,) = fake_storage.presigned
        assert key_.startswith(tenant_prefix(tenant_id)) and ".." not in key_ and "\x00" not in key_
    k = object_key(tenant_id, 1, 1, name)
    assert k.startswith(f"tenant/{tenant_id}/batch/1/1/") and "/" not in k.rsplit("/", 1)[1]
    assert all(c.isascii() and (c.isalnum() or c in "._-") for c in safe_filename(name))


@pytest.mark.parametrize("name", ["report\u202efdp.exe.pdf", "a\u2066b\u2069c.pdf", "x\u200ey\u200f.pdf", "a\x00b\x07.pdf"])
def test_titles_strip_bidi_and_control_characters(name):
    # A right-to-left override would make "report<RLO>fdp.exe.pdf" display as "reportexe.pdf..." (spoofing)
    title = title_from_filename(name)
    assert not any(0x202A <= ord(c) <= 0x202E or 0x2066 <= ord(c) <= 0x2069 or c in "\u200e\u200f" for c in title)
    assert all(c.isprintable() for c in title)
