"""Payload handling without Home Assistant."""

import base64
from datetime import UTC, datetime

import pytest

from custom_components.swinger_companion.data import PersonData, decrypt, encrypt, new_key, summarize

PNG = "data:image/png;base64," + base64.b64encode(b"\x89PNG fake").decode()


def test_roundtrip_and_wrong_key():
    k = new_key()
    assert decrypt(k, encrypt(k, {"a": 1})) == {"a": 1}
    with pytest.raises(ValueError):
        decrypt(new_key(), encrypt(k, {"a": 1}))
    with pytest.raises(ValueError):
        decrypt(k, {"v": 2})


def test_summary():
    p = {"id": "j:1", "status": "done", "statusAt": 5, "main": {"pf": "joyclub", "uid": "1", "nick": "Anna", "url": "https://x/1"},
         "profiles": [{"pf": "poppen", "name": "anna_p", "url": "https://p/1"}, {"pf": "signal", "text": "anna.01"}],
         "meets": [{"date": "2026-07-01", "where": "Party A", "club": "Club X"}, {"date": "2026-09-12", "time": "21:00", "club": "Club Y"}, {"date": "bad"}],
         "notes": "x" * 400, "joy": {"type": "Frau"}}
    s = summarize(p)
    assert s["name"] == "Anna" and s["type"] == "Frau" and s["status"] == "done"
    assert [x["pf"] for x in s["profiles"]] == ["joyclub", "poppen", "signal"]
    assert s["meets"] == 2 and s["last_meet"]["at"] == "2026-09-12T21:00" and s["last_meet"]["club"] == "Club Y"
    assert len(s["notes"]) == 301
    # poppen and xHamster entries without an address: built from the nick
    q = summarize({"id": "p:2", "main": {"pf": "poppen", "nick": "Lisa_X"}, "profiles": [{"pf": "xhamster", "name": "Lisa X"}]})
    assert [x["url"] for x in q["profiles"]] == ["https://www.poppen.de/p/lisa_x", "https://xhamster.com/users/lisa%20x"]
    stored = PersonData.from_dict({"persons": [{"id": "p:3", "profiles": [{"pf": "poppen", "name": "Mia", "url": ""}]}]})
    assert stored.persons[0]["profiles"][0]["url"] == "https://www.poppen.de/p/mia"  # stored before 0.7.6
    assert summarize({"id": "x", "deleted": True}) is None
    assert summarize({"id": "x:2", "status": "weird", "ext": {"name": "Ohne Profil"}})["status"] is None


def test_thumbs_asked_kept_and_dropped():
    d = PersonData()
    now = datetime(2026, 11, 26, tzinfo=UTC)
    persons = [{"id": "j:1", "status": "want"}, {"id": "j:2", "status": "done"}]
    need = d.apply({"persons": persons, "thumbKeys": {"j:1": "a", "j:2": "b"}}, "joyclub:9", now)
    assert sorted(need) == ["j:1", "j:2"]
    need = d.apply({"persons": persons, "thumbKeys": {"j:1": "a", "j:2": "b"}, "thumbs": {"j:1": PNG, "j:2": "data:text/html,<x>"}}, "joyclub:9", now)
    assert need == ["j:2"] and set(d.thumbs) == {"j:1"}
    # picture changed → asked again; person gone → picture dropped
    need = d.apply({"persons": persons[:1], "thumbKeys": {"j:1": "a2"}}, "joyclub:9", now)
    assert need == ["j:1"] and d.thumbs == {}
    assert d.accounts["joyclub:9"]["count"] == 1


def test_video_parts_resume(tmp_path):
    from custom_components.swinger_companion import video_parts as vp
    part = tmp_path / ".parts" / "p" / "v.mp4"
    chunks = [bytes([n]) * (100 + n) for n in range(6)]
    assert vp.resume_index(part) == 0
    for n in range(5):
        assert vp.put_part(part, n, chunks[n]) == "ok"
    assert vp.size(part) == sum(len(c) for c in chunks[:5])
    # half written 6th part: dropped, resume 2 before the last complete one
    with part.open("ab") as f:
        f.write(b"\x09" * 50)
    assert vp.resume_index(part) == 3
    assert vp.put_part(part, 3, chunks[3]) == "ok"        # same as before → kept, file cut after it
    assert vp.size(part) == sum(len(c) for c in chunks[:4]) == part.stat().st_size
    assert vp.put_part(part, 4, chunks[4]) == "ok" and vp.put_part(part, 5, chunks[5]) == "ok"
    assert part.read_bytes() == b"".join(chunks)
    assert vp.put_part(part, 8, b"x") == "order"
    assert vp.put_part(part, 2, b"other") == "mismatch"    # the stream changed
    assert vp.put_part(part, 0, b"new start") == "ok"      # first part differs → starts over
    assert part.read_bytes() == b"new start" and vp.resume_index(part) == 0
    vp.drop(part)
    assert not part.exists() and vp.resume_index(part) == 0


def test_id_forms_keep_pictures_and_thumbs():
    """0.8.9: the JOYclub part reported local ids ("123"), poppen/xHamster the shared id ("j:123") – pictures stay."""
    d = PersonData()
    now = datetime(2026, 12, 1, tzinfo=UTC)
    d.apply({"persons": [{"id": "123"}, {"id": "x-anna"}, {"id": "p:5"}], "thumbKeys": {"123": "a"}, "thumbs": {"123": PNG}}, "joyclub:9", now)
    d.add_pic("123", "joyclub-1", "image/jpeg", 10, now)
    d.add_pic("x-anna", "local-1", "image/jpeg", 10, now)
    d.add_pic("p:5", "poppen-5-a", "image/jpeg", 10, now)
    assert "123" in d.thumbs
    # report from another platform: shared ids, no picture information
    need = d.apply({"persons": [{"id": "j:123"}, {"id": "x:x-anna"}, {"id": "p:5"}], "thumbKeys": {}}, "xhamster:7", now)
    assert need == []
    assert set(d.pics) == {"j:123", "x:x-anna", "p:5"}
    assert d.pics["j:123"]["joyclub-1"]["file"] == "123/joyclub-1.jpg"  # file stays where it is
    assert "j:123" in d.thumbs and "123" not in d.thumbs
    assert d.pic_list("j:123") == ["joyclub-1"]
    # and back again (older JOYclub part): nothing lost either way
    d.apply({"persons": [{"id": "123"}, {"id": "x:x-anna"}, {"id": "p:5"}], "thumbKeys": {"123": "a"}}, "joyclub:9", now)
    assert set(d.pics) == {"123", "x:x-anna", "p:5"} and "123" in d.thumbs


def test_carry_over_merges_when_both_forms_exist():
    d = PersonData()
    now = datetime(2026, 12, 1, tzinfo=UTC)
    d.apply({"persons": [{"id": "123"}, {"id": "j:123"}]}, "joyclub:9", now)
    d.add_pic("123", "a", "image/jpeg", 1, now)
    d.add_pic("j:123", "b", "image/jpeg", 1, now)
    d.apply({"persons": [{"id": "j:123"}]}, "xhamster:7", now)
    assert set(d.pics) == {"j:123"} and set(d.pics["j:123"]) == {"a", "b"}


def test_loading_repairs_pictures_stored_under_the_other_id():
    stored = {"persons": [{"id": "j:123"}], "thumbs": {}, "pics": {"123": {"a": {"file": "123/a.jpg", "type": "image/jpeg"}}}}
    d = PersonData.from_dict(stored)
    assert set(d.pics) == {"j:123"} and d.pic_list("j:123") == ["a"]


def test_pics_back_only_for_persons_without_script_picture(tmp_path):
    """0.7.3: Home Assistant returns a small picture for persons the script has no picture of."""
    import asyncio
    from types import SimpleNamespace

    from PIL import Image

    from custom_components.swinger_companion import _pics_back

    d = PersonData()
    now = datetime(2026, 12, 1, tzinfo=UTC)
    d.apply({"persons": [{"id": "j:1"}, {"id": "j:2"}, {"id": "j:3"}]}, "joyclub:9", now)
    for pid in ("j:1", "j:2"):
        rel = d.add_pic(pid, "local-a", "image/jpeg", 1, now)
        (tmp_path / "e1" / rel).parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (1200, 800), "red").save(tmp_path / "e1" / rel, "JPEG")
    d.add_pic("j:3", "local-v", "video/mp4", 1, now)  # only a video: nothing to send

    class Hass:
        config = SimpleNamespace(path=lambda *p: str(tmp_path.joinpath(*p[1:])))

        async def async_add_executor_job(self, fn, *a):
            return fn(*a)

    entry = SimpleNamespace(entry_id="e1", runtime_data=SimpleNamespace(data=d))
    back = asyncio.run(_pics_back(Hass(), entry, {"thumbKeys": {"j:1": "x"}}))
    assert set(back) == {"j:2"} and back["j:2"].startswith("data:image/jpeg;base64,")
    assert asyncio.run(_pics_back(Hass(), entry, {"thumbKeys": None})) == {}
    assert asyncio.run(_pics_back(Hass(), entry, {})) == {}


def test_dedupe_profiles() -> None:
    """0.7.8: a profile shown once (invented data)."""
    from custom_components.swinger_companion.data import summarize

    p = {"id": "x:1", "main": {"pf": "joyclub", "nick": "Wild_X", "url": "https://www.joyclub.de/profile/5.wild_x.html"},
         "profiles": [{"pf": "joyclub", "name": "Zweit_X", "url": "https://www.joyclub.de/profile/6.zweit_x.html"},
                      {"pf": "xhamster", "name": "Wild_X", "url": "https://xhamster.com/users/wild_x"},
                      {"pf": "xhamster", "name": "wild_x", "url": "https://xhamster.com/users/wild_x"},
                      {"pf": "eronity", "name": "profil.php", "url": "https://www.eronity.com/profil.php?n=Wild_X"},
                      *[{"pf": "joyclub", "name": "Wild_X", "url": ""}] * 5,
                      {"pf": "telegram", "name": "nur_name_x", "text": "nur_name_x"}]}
    s = summarize(p)
    assert [(x["pf"], x["name"], bool(x["url"])) for x in s["profiles"]] == [
        ("joyclub", "Wild_X", True), ("joyclub", "Zweit_X", True), ("xhamster", "Wild_X", True),
        ("eronity", "Wild_X", True), ("telegram", "nur_name_x", False)]


def test_dedupe_stored() -> None:
    from custom_components.swinger_companion.data import PersonData

    d = PersonData.from_dict({"persons": [{"id": "x:1", "name": "Wild_X", "profiles": [
        {"pf": "joyclub", "name": "Wild_X", "url": "https://www.joyclub.de/profile/5.wild_x.html", "dead": False},
        {"pf": "joyclub", "name": "Wild_X", "url": "", "dead": False}]}]})
    assert len(d.persons[0]["profiles"]) == 1


def test_f3_medium_auswahl_und_eintrag_kontakt():
    """0.26: Auswahl-Felder der Videos bleiben erhalten, Telegram/Telefon je Eintrag."""
    from custom_components.swinger_companion import f3
    v = f3.check("f3/konto/xhamster:1/medium/xhamster-v9", {"art": "video", "src": "", "vid": "9", "wahl": True, "nein": "x", "freunde": True, "vorschlag": True})
    assert v["wahl"] is True and v["freunde"] is True and v["vorschlag"] is True and "nein" not in v
    assert f3.check("f3/eintrag/i:a/p:b/telegram", "https://t.me/Name") == "https://t.me/Name"
    assert f3.check("f3/eintrag/i:a/p:b/tel", [{"nr": "+49 177 1", "art": "WhatsApp"}])[0]["nr"] == "+49 177 1"
