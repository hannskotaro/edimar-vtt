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

std = roll_expression("1d20+8")
assert std["mode"] == "standard" and 9 <= std["total"] <= 28

chained = roll_expression("1d20+8+2")
assert chained["mode"] == "standard" and chained["modifier"] == 10 and 11 <= chained["total"] <= 30

dh_chained = roll_expression("dh+2-1")
assert dh_chained["mode"] == "daggerheart" and dh_chained["modifier"] == 1

# 2. SQLite init & seed check (M&M 3E, Daggerheart, CoC 7e)
with tempfile.TemporaryDirectory() as tmp:
    db_file = Path(tmp) / "test.db"
    init_db(db_file)
    conn = get_conn(db_file)
    state = fetch_state(conn)
    conn.close()
    assert len(state["systems"]) == 3
    assert len(state["entities"]) == 3
    masaru = next(e for e in state["entities"] if e["id"] == "pc-masaru")
    assert len(masaru["data"]["powers"]) == 4
    assert "identidade" in masaru["data"]["fields"]
    assert len(state["scenes"]) == 1
    assert state["scenes"][0]["backdrop_mode"] is True

print("OK: dice engine + sqlite seed checks passed.")
