"""0.12.0: Auto-Update von JOY+ über Home Assistant (app_update_v1)."""

import hashlib
import json
import struct
import zipfile

from homeassistant.core import HomeAssistant

from custom_components.swinger_companion.app_update import manifest_version

from .test_app_api import _setup

API = "/api/swinger_companion/v1/app"


def _axml(code: int, name: str) -> bytes:
    """Kleinstes binäres AndroidManifest.xml: <manifest versionCode=… versionName=…/> (UTF-16-Strings)."""
    strs = ["versionCode", "versionName", "android", "http://schemas.android.com/apk/res/android", "manifest", name]
    data, offs = b"", []
    for x in strs:
        offs.append(len(data))
        data += struct.pack("<H", len(x)) + x.encode("utf-16-le") + b"\0\0"
    data += b"\0" * (-len(data) % 4)
    hs = 28
    pool = struct.pack("<HHIIIIII", 1, hs, hs + 4 * len(strs) + len(data), len(strs), 0, 0, hs + 4 * len(strs), 0)
    pool += struct.pack(f"<{len(strs)}I", *offs) + data
    resmap = struct.pack("<HHI", 0x0180, 8, 16) + struct.pack("<II", 0x0101021B, 0x0101021C)
    attrs = struct.pack("<IIIHBBI", 3, 0, 0xFFFFFFFF, 8, 0, 0x10, code) + struct.pack("<IIIHBBI", 3, 1, 5, 8, 0, 0x03, 5)
    el = struct.pack("<HHI", 0x0102, 16, 36 + len(attrs)) + struct.pack("<IIII", 1, 0xFFFFFFFF, 0xFFFFFFFF, 4)
    el += struct.pack("<HHHHHH", 20, 20, 2, 0, 0, 0) + attrs
    body = pool + resmap + el
    return struct.pack("<HHI", 3, 8, 8 + len(body)) + body


def test_manifest_version() -> None:
    assert manifest_version(_axml(29, "0.9.2")) == (29, "0.9.2")


async def test_latest_and_download(hass: HomeAssistant, hass_client_no_auth, tmp_path) -> None:
    await _setup(hass)
    clients = hass.data["swinger_companion"]["app_clients"]
    token, _cid = clients.redeem(clients.new_code(), {"device_name": "Test"})
    auth = {"Authorization": f"Bearer {token}"}
    client = await hass_client_no_auth()
    folder = __import__("pathlib").Path(hass.config.path("swinger_companion", "app"))
    await hass.async_add_executor_job(lambda: __import__("shutil").rmtree(folder, ignore_errors=True))
    assert (await client.get(f"{API}/latest")).status == 401
    r = await client.get(f"{API}/latest", headers=auth)
    assert r.status == 404 and (await r.json())["error"] == "no_app"
    assert (await client.get(f"{API}/download", headers=auth)).status == 404


    def put() -> bytes:
        folder.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(folder / "JOY-Plus.apk", "w") as z:
            z.writestr("AndroidManifest.xml", _axml(29, "0.9.2"))
            z.writestr("classes.dex", b"dex")
        (folder / "JOY-Plus.json").write_text(json.dumps({"notes": "Fickliste, Marker, Auto-Update"}))
        return (folder / "JOY-Plus.apk").read_bytes()
    raw = await hass.async_add_executor_job(put)
    r = await client.get(f"{API}/latest", headers=auth)
    assert await r.json() == {"version_code": 29, "version_name": "0.9.2", "notes": "Fickliste, Marker, Auto-Update",
                              "size": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
    r = await client.get(f"{API}/download", headers=auth)
    assert r.status == 200 and r.content_type == "application/vnd.android.package-archive" and await r.read() == raw
    assert (await client.get(f"{API}/download")).status == 401
    info = await (await client.get("/api/swinger_companion/v1/info", headers=auth)).json()
    assert "app_update_v1" in info["capabilities"]
    await hass.async_add_executor_job(lambda: __import__("shutil").rmtree(folder, ignore_errors=True))
