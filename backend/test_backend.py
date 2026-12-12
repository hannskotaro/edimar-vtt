import tempfile
from pathlib import Path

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

print("OK: dice engine + sqlite seed checks passed.")
