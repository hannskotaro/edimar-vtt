import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

import main
from db import fetch_state, get_conn, init_db
from dice import roll_expression

# 1. Dice engine checks
dh = roll_expression("dh+2")
assert dh["mode"] == "daggerheart" and len(dh["rolls"]) == 2
assert dh["total"] == dh["hope"] + dh["fear"] + 2
assert dh["tag"] in {"Hope", "Fear", "Critical"}

coc = roll_expression("coc 60")
assert coc["mode"] == "coc" and 1 <= coc["total"] <= 100
assert coc["tag"] in {"Critical", "Extreme", "Hard", "Regular", "Fail", "Fumble"}

coc_bonus = roll_expression("coc 65 +1")
assert coc_bonus["mode"] == "coc" and coc_bonus["bonus_dice"] == 1
assert len(coc_bonus["rolls"]) == 2 and coc_bonus["total"] == min(coc_bonus["rolls"])

coc_pen = roll_expression("coc 65 -2")
assert coc_pen["mode"] == "coc" and coc_pen["bonus_dice"] == -2
assert len(coc_pen["rolls"]) == 3 and coc_pen["total"] == max(coc_pen["rolls"])

std = roll_expression("1d20+8")
assert std["mode"] == "standard" and 9 <= std["total"] <= 28

chained = roll_expression("1d20+8+2")
assert chained["mode"] == "standard" and chained["modifier"] == 10 and 11 <= chained["total"] <= 30

mm_dc = roll_expression("1d20+8 cd 15")
assert mm_dc["mode"] == "standard" and "CD 15:" in mm_dc["detail"]

dh_chained = roll_expression("dh+2-1")
assert dh_chained["mode"] == "daggerheart" and dh_chained["modifier"] == 1

dh_adv = roll_expression("dh+2 adv")
assert dh_adv["mode"] == "daggerheart" and dh_adv["total"] >= 4

mm_res = roll_expression("mmres 9-1 cd 23")
assert mm_res["mode"] == "mmres" and "CD 23" in mm_res["detail"]

hero = roll_expression("1d20+6 hero")
assert hero["mode"] == "standard" and 17 <= hero["total"] <= 26

dhr = roll_expression("dhr+2")
assert dhr["mode"] == "daggerheart_react" and dhr["tag"] in {"Regular", "Critical"}

adv20 = roll_expression("1d20+4 adv")
assert adv20["mode"] == "standard" and len(adv20["rolls"]) == 2

imp = roll_expression("1d10 imp")
assert imp["mode"] == "standard" and 11 <= imp["total"] <= 20

bh_std = roll_expression("bh+3 gd 8")
assert bh_std["mode"] == "bloodhound" and 5 <= bh_std["total"] <= 15

bh_adv = roll_expression("bh+2 adv crit 11")
assert bh_adv["mode"] == "bloodhound" and len(bh_adv["rolls"]) == 3 and len(bh_adv["kept"]) == 2

bh_zero = roll_expression("bh-1 zero")
assert bh_zero["mode"] == "bloodhound" and len(bh_zero["rolls"]) == 1

comp_dmg = roll_expression("1d6+1d2")
assert comp_dmg["mode"] == "standard" and 2 <= comp_dmg["total"] <= 8
comp_dmg2 = roll_expression("1d6+2+1d6")
assert comp_dmg2["mode"] == "standard" and 4 <= comp_dmg2["total"] <= 14

# 2. SQLite init & seed check (M&M 3E, Daggerheart, Daggerheart Adv, CoC 7e, Bloodhound, Bloodhound Adv)
with tempfile.TemporaryDirectory() as tmp:
    db_file = Path(tmp) / "test.db"
    init_db(db_file)
    conn = get_conn(db_file)
    state = fetch_state(conn)
    conn.close()
    assert len(state["systems"]) == 6
    assert state["fear_pool"] == 3
    assert state["active_system"] is None
    assert len(state["entities"]) == 5
    masaru = next(e for e in state["entities"] if e["id"] == "pc-masaru")
    assert len(masaru["data"]["powers"]) == 4
    assert "identidade" in masaru["data"]["fields"]
    moreau = next(e for e in state["entities"] if e["id"] == "pc-moreau")
    assert moreau["data"]["attributes"]["Encontrar"] == 65
    assert "conexao" in moreau["data"]["fields"]
    assert moreau["data"]["powers"][0]["damage_formula"] == "1d10"
    assert len(state["scenes"]) == 1
    assert state["scenes"][0]["backdrop_mode"] is True

    # 3. HTTP API checks (chat, roll, combat tracker)
    orig_get_conn, orig_init_db = main.get_conn, main.init_db
    main.get_conn = lambda: get_conn(db_file)
    main.init_db = lambda: init_db(db_file)
    try:
        with TestClient(main.app) as client:
            r_chat = client.post("/api/chat", json={"actor": "Johann (GM)", "message": "Teste de mesa", "visibility": "public"})
            assert r_chat.status_code == 200 and r_chat.json()["ok"] is True
            assert client.post("/api/chat", json={"actor": "Johann (GM)", "message": "   "}).status_code == 400

            r_roll = client.post("/api/roll", json={"actor": "Johann (GM)", "label": "FOR", "formula": "bh+{mod:FOR}{zero:FOR}", "entity_id": "pc-vesper"})
            assert r_roll.status_code == 200
            r_bonus_die = client.post(
                "/api/roll",
                json={
                    "actor": "Johann (GM)",
                    "label": "FOR",
                    "formula": "bh+{mod:FOR}{zero:FOR}",
                    "modifier": "+1d4",
                    "entity_id": "pc-vesper",
                    "forced_rolls": [5, 6],
                    "forced_bonus_rolls": [3],
                },
            )
            assert r_bonus_die.status_code == 200
            assert r_bonus_die.json()["result"]["rolls"] == [5, 6]
            assert r_bonus_die.json()["result"]["total"] == 14
            assert "Bônus +1d4[3]" in r_bonus_die.json()["result"]["detail"]
            assert "+EXP" in r_bonus_die.json()["result"]["detail"]
            assert r_bonus_die.json()["result"]["exp_entity_id"] == "pc-vesper"
            vesper_after_roll = next(e for e in client.get("/api/state").json()["entities"] if e["id"] == "pc-vesper")
            assert vesper_after_roll["data"]["attributes"]["EXP"] == 2
            r_bad = client.post("/api/roll", json={"actor": "Johann (GM)", "formula": "invalido"})
            assert r_bad.status_code == 400 and "Expressão inválida" in r_bad.json()["detail"]

            # Reduce Vesper's PA and verify combat turn 'next' restores PA to pa_max
            vesper_low_pa = vesper_after_roll["data"]
            vesper_low_pa["resources"]["pa"] = 2
            client.post("/api/entities", json={
                "id": "pc-vesper",
                "system_id": "bloodhound",
                "name": vesper_after_roll["name"],
                "role": "pc",
                "data": vesper_low_pa,
            })

            client.post("/api/trackers/combat", json={"action": "add", "name": "Cão", "init": 9})
            client.post("/api/trackers/combat", json={"action": "add", "name": "Vesper", "init": 14, "entity_id": "pc-vesper"})
            r_sort = client.post("/api/trackers/combat", json={"action": "sort"}).json()["combat"]
            assert [e["name"] for e in r_sort["entries"]] == ["Vesper", "Cão"]
            r_next1 = client.post("/api/trackers/combat", json={"action": "next"}).json()["combat"]
            assert r_next1["turn_index"] == 1 and r_next1["round"] == 1
            r_next2 = client.post("/api/trackers/combat", json={"action": "next"}).json()["combat"]
            assert r_next2["turn_index"] == 0 and r_next2["round"] == 2
            vesper_after_turn = next(e for e in client.get("/api/state").json()["entities"] if e["id"] == "pc-vesper")
            assert vesper_after_turn["data"]["resources"]["pa"] == vesper_after_turn["data"]["resources"]["pa_max"]
            r_prev = client.post("/api/trackers/combat", json={"action": "prev"}).json()["combat"]
            assert r_prev["turn_index"] == 1 and r_prev["round"] == 1
            r_reset = client.post("/api/trackers/combat", json={"action": "reset"}).json()["combat"]
            assert r_reset["active"] is False and r_reset["entries"] == []

            r_many = client.post("/api/trackers/combat", json={
                "action": "add_many",
                "entries": [
                    {"name": "Cão", "init": 2, "entity_id": "npc-cao"},
                    {"name": "Vesper", "init": 4, "entity_id": "pc-vesper"},
                    {"name": "Vesper", "init": 4, "entity_id": "pc-vesper"},
                ],
            }).json()["combat"]
            assert [e["name"] for e in r_many["entries"]] == ["Vesper", "Cão"]
            assert client.post("/api/trackers/combat", json={"action": "reset"}).json()["combat"]["entries"] == []

            st = client.get("/api/state").json()
            assert any(l["result"]["mode"] == "chat" and l["result"]["detail"] == "Teste de mesa" for l in st["roll_logs"])
            assert any(c["id"] == "bh-sp-felideo" for c in st["compendium"])
            assert any(c["id"] == "bst-eco-branwen" for c in st["compendium"])
            assert len(st["compendium"]) >= 120

            r_hb = client.post(
                "/api/compendium",
                json={"system_id": "bloodhound", "category": "arma", "name": "Lâmina Teste", "summary": "1d6"},
            )
            assert r_hb.status_code == 200
            hb_id = r_hb.json()["id"]
            assert any(c["id"] == hb_id and c["source"] == "homebrew" for c in client.get("/api/state").json()["compendium"])
            assert client.delete(f"/api/compendium/{hb_id}").status_code == 200

            client.post("/api/trackers/audio", json={"action": "add_track", "title": "Taverna", "url": "/uploads/taverna.mp3"})
            r_play = client.post("/api/trackers/audio", json={"action": "play", "title": "Taverna", "url": "/uploads/taverna.mp3", "loop": True, "volume": 0.4})
            assert r_play.status_code == 200 and r_play.json()["audio"]["current"]["playing"] is True
            r_pause = client.post("/api/trackers/audio", json={"action": "pause"})
            assert r_pause.json()["audio"]["current"]["playing"] is False
            r_stop = client.post("/api/trackers/audio", json={"action": "stop"})
            assert r_stop.json()["audio"]["current"]["offset"] == 0.0
            tid = r_stop.json()["audio"]["tracks"][0]["id"]
            r_rm = client.post("/api/trackers/audio", json={"action": "remove_track", "track_id": tid})
            assert r_rm.json()["audio"]["current"]["url"] == ""

            # Fog of War (PATCH /api/scenes/{scene_id}/fog)
            scene_id = client.get("/api/state").json()["scenes"][0]["id"]
            vp = {"viewport_width": 1200, "viewport_height": 800}

            r_add = client.patch(f"/api/scenes/{scene_id}/fog", json={
                **vp, "action": "add",
                "area": {"x": 10, "y": 20, "width": 100, "height": 80, "hide_background": True},
            })
            assert r_add.status_code == 200
            area_id = r_add.json()["fog"]["areas"][0]["id"]

            r_edit = client.patch(f"/api/scenes/{scene_id}/fog", json={
                "action": "edit", "id": area_id, "hide_background": False,
            })
            assert r_edit.status_code == 200
            assert r_edit.json()["fog"]["areas"][0]["hide_background"] is False

            r_rem = client.patch(f"/api/scenes/{scene_id}/fog", json={"action": "remove", "id": area_id})
            assert r_rem.status_code == 200
            assert r_rem.json()["fog"] is None

            r_set = client.patch(f"/api/scenes/{scene_id}/fog", json={
                **vp, "action": "settings",
                "settings": {"enabled": True, "ambient": 20, "color": "#090f1d", "opacity": 92, "gm_opacity": 40},
            })
            assert r_set.status_code == 200
            assert r_set.json()["fog"]["settings"]["enabled"] is True

            r_bad_bar = client.patch(f"/api/scenes/{scene_id}/fog", json={
                **vp, "action": "barrier",
                "barrier": {"a": {"x": 10, "y": 10}, "b": {"x": 10, "y": 10}, "kind": "wall", "open": False},
            })
            assert r_bad_bar.status_code == 422

            r_bad_open = client.patch(f"/api/scenes/{scene_id}/fog", json={
                **vp, "action": "barrier",
                "barrier": {"a": {"x": 10, "y": 10}, "b": {"x": 50, "y": 10}, "kind": "wall", "open": True},
            })
            assert r_bad_open.status_code == 422

            r_door = client.patch(f"/api/scenes/{scene_id}/fog", json={
                **vp, "action": "barrier",
                "barrier": {"a": {"x": 10, "y": 10}, "b": {"x": 50, "y": 10}, "kind": "door", "open": False},
            })
            assert r_door.status_code == 200
            door_id = r_door.json()["fog"]["barriers"][0]["id"]

            r_door_open = client.patch(f"/api/scenes/{scene_id}/fog", json={
                **vp, "action": "barrier", "id": door_id,
                "barrier": {"a": {"x": 10, "y": 10}, "b": {"x": 50, "y": 10}, "kind": "door", "open": True},
            })
            assert r_door_open.status_code == 200
            assert r_door_open.json()["fog"]["barriers"][0]["open"] is True

            r_light = client.patch(f"/api/scenes/{scene_id}/fog", json={
                **vp, "action": "light",
                "light": {"x": 120, "y": 150, "radius": 240, "color": "#ffdd99", "enabled": True},
            })
            assert r_light.status_code == 200
            light_id = r_light.json()["fog"]["lights"][0]["id"]

            r_tok_spawn = client.post(f"/api/scenes/{scene_id}/tokens", json={
                "entity_id": "pc-vesper", "x": 100, "y": 100, "color": "#38bdf8",
            })
            assert r_tok_spawn.status_code == 200
            tok_id = r_tok_spawn.json()["id"]

            r_tok_vis = client.patch(f"/api/scenes/{scene_id}/fog", json={
                "action": "token", "id": tok_id, "invisible": True,
                "vision": {
                    "owner": "Scout", "range": 300, "angle": 360,
                    "direction": 0, "darkvision": 60, "tremorsense": 0, "see_invisible": True,
                },
            })
            assert r_tok_vis.status_code == 200
            tok = next(t for t in r_tok_vis.json()["tokens"] if t["id"] == tok_id)
            assert tok["invisible"] is True
            assert tok["vision"]["range"] == 300

            r_rm_bar = client.patch(f"/api/scenes/{scene_id}/fog", json={
                "action": "remove-feature", "kind": "barriers", "id": door_id,
            })
            assert r_rm_bar.status_code == 200
            assert r_rm_bar.json()["fog"]["barriers"] == []

            r_rm_light = client.patch(f"/api/scenes/{scene_id}/fog", json={
                "action": "remove-feature", "kind": "lights", "id": light_id,
            })
            assert r_rm_light.status_code == 200
            assert r_rm_light.json()["fog"]["lights"] == []

            r_404_feat = client.patch(f"/api/scenes/{scene_id}/fog", json={
                "action": "remove-feature", "kind": "barriers", "id": "missing",
            })
            assert r_404_feat.status_code == 404

            r_404_scene = client.patch("/api/scenes/missing/fog", json={
                "action": "remove", "id": "missing",
            })
            assert r_404_scene.status_code == 404
    finally:
        main.get_conn, main.init_db = orig_get_conn, orig_init_db

import mcp_server
_orig_mcp_api = mcp_server._api
try:
    captured = {}
    def _fake_api(method, path, payload=None):
        captured.update({"method": method, "path": path, "payload": payload})
        return {"ok": True, "id": "hb-test"}
    mcp_server._api = _fake_api
    res = mcp_server.upsert_compendium_item(name="Adaga Rúnica", summary="1d6", data='{"power": {"rank": 1}}', item_id="hb-test")
    assert res["id"] == "hb-test" and captured["method"] == "POST" and captured["path"] == "/api/compendium"
    assert captured["payload"]["data"] == {"power": {"rank": 1}}

    mcp_server.move_token("sc-1", "tok-1", x=300, y=250, hidden=False)
    assert captured["method"] == "PATCH" and captured["path"] == "/api/scenes/sc-1/tokens/tok-1"
    assert captured["payload"] == {"x": 300, "y": 250, "hidden": False}

    mcp_server.remove_token("sc-1", "tok-1")
    assert captured["method"] == "DELETE" and captured["path"] == "/api/scenes/sc-1/tokens/tok-1"

    mcp_server.send_chat("O Cão avança!", actor="Narrador", visibility="public")
    assert captured["method"] == "POST" and captured["path"] == "/api/chat"
    assert captured["payload"]["message"] == "O Cão avança!"

    mcp_server.update_combat("add_many", entries='[{"name": "Vesper", "init": 3, "entity_id": "pc-vesper"}]')
    assert captured["method"] == "POST" and captured["path"] == "/api/trackers/combat"
    assert captured["payload"]["entries"] == [{"name": "Vesper", "init": 3, "entity_id": "pc-vesper"}]
finally:
    mcp_server._api = _orig_mcp_api

print("OK: dice engine + sqlite seed + API checks passed.")
