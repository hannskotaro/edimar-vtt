import json
import re
import time
import uuid
from pathlib import Path
from typing import Any

from db import fetch_state, get_conn, init_db
from dice import eval_bonus_modifier, roll_expression
from fastapi import (
    FastAPI,
    File,
    HTTPException,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fog import ConfigureVision, FogChange, FogFeatureNotFound, apply_fog_change
from pydantic import BaseModel, Field

UPLOADS_DIR = Path(__file__).parent / "uploads"
UPLOADS_DIR.mkdir(exist_ok=True)

app = FastAPI(title="Edimar VTT — Backend")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/uploads", StaticFiles(directory=UPLOADS_DIR), name="uploads")


class ConnectionManager:
    def __init__(self) -> None:
        self.clients: list[WebSocket] = []

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.append(ws)

    def disconnect(self, ws: WebSocket) -> None:
        if ws in self.clients:
            self.clients.remove(ws)

    async def broadcast(self, event: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for ws in self.clients:
            try:
                await ws.send_json(event)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


manager = ConnectionManager()
active_handout: str | None = None


@app.on_event("startup")
def on_startup() -> None:
    init_db()


def _full_state() -> dict[str, Any]:
    conn = get_conn()
    try:
        state = fetch_state(conn)
    finally:
        conn.close()
    state["handout_url"] = active_handout
    return state


async def broadcast_state(
    event_type: str = "state_sync", extra: dict[str, Any] | None = None
) -> None:
    payload: dict[str, Any] = {"type": event_type, "state": _full_state()}
    if extra:
        payload.update(extra)
    await manager.broadcast(payload)


class SystemIn(BaseModel):
    id: str
    name: str
    system_schema: dict[str, Any] | None = Field(default=None, alias="schema")

    model_config = {"populate_by_name": True}


class EntityIn(BaseModel):
    id: str | None = None
    system_id: str
    name: str
    role: str = "pc"
    avatar: str = ""
    data: dict[str, Any]


class SceneIn(BaseModel):
    id: str | None = None
    name: str
    background_url: str = ""
    grid_size: int = 50
    show_grid: bool = False
    backdrop_mode: bool = True
    paused: bool = False
    notes: str = ""
    activate: bool = True


class ScenePatch(BaseModel):
    show_grid: bool | None = None
    backdrop_mode: bool | None = None
    paused: bool | None = None
    background_url: str | None = None
    notes: str | None = None


class TokenIn(BaseModel):
    entity_id: str
    x: float = 200
    y: float = 200
    color: str = "#38bdf8"
    hidden: bool = False


class TokenPatch(BaseModel):
    x: float | None = None
    y: float | None = None
    hidden: bool | None = None


class RollIn(BaseModel):
    actor: str = "GM"
    label: str = ""
    formula: str
    modifier: int | str = 0
    visibility: str = "public"  # public | gm
    entity_id: str | None = None
    forced_rolls: list[int] | None = None
    forced_bonus_rolls: list[int] | None = None


class HandoutIn(BaseModel):
    url: str | None = None


class FearIn(BaseModel):
    delta: int | None = None
    value: int | None = None


class CountdownIn(BaseModel):
    id: str | None = None
    name: str
    value: int = 4
    max: int = 4
    mode: str = "standard"  # standard | manual


class ActiveSystemIn(BaseModel):
    system_id: str | None = None


class ChatIn(BaseModel):
    actor: str = "GM"
    message: str
    visibility: str = "public"


class CombatIn(BaseModel):
    action: str  # add | add_many | remove | next | prev | sort | reset | set_init
    entry_id: str | None = None
    entity_id: str | None = None
    name: str | None = None
    init: int | None = None
    entries: list[dict[str, Any]] | None = None


class CompendiumIn(BaseModel):
    id: str | None = None
    system_id: str = "bloodhound"
    category: str = "arma"
    name: str
    summary: str = ""
    data: dict[str, Any] = Field(default_factory=dict)


class AudioIn(BaseModel):
    action: str  # add_track | remove_track | play | pause | resume | stop | set
    track_id: str | None = None
    url: str | None = None
    title: str | None = None
    loop: bool | None = None
    volume: float | None = None


def _resolve_placeholders(
    formula: str, entity_data: dict[str, Any], extra_mod: int = 0
) -> str:
    flat: dict[str, Any] = {}
    attrs = entity_data.get("attributes", {})
    flat.update(attrs)
    flat.update(entity_data.get("resources", {}))
    for k in ("FOR", "AGI", "VIG", "INT", "SAN"):
        if k in attrs:
            val = int(attrs[k])
            flat[f"mod:{k}"] = -1 if val <= 0 else val // 2
            flat[f"zero:{k}"] = " zero" if val <= 0 else ""

    def _sub(match: re.Match[str]) -> str:
        key = match.group(1)
        return str(flat.get(key, 0))

    resolved = re.sub(r"\{([^}]+)\}", _sub, formula)
    if extra_mod:
        if resolved.lower().startswith("coc"):
            resolved = f"{resolved} {extra_mod:+d}"
        else:
            m = re.search(
                r"\s+(?:adv|dis|zero|hero|imp|crit\s+\d+|fumble\s+\d+|gd\s+\d+|cd\s+\d+|vs\s+\d+)",
                resolved,
                re.IGNORECASE,
            )
            if m:
                resolved = (
                    f"{resolved[: m.start()]}{extra_mod:+d}{resolved[m.start() :]}"
                )
            else:
                resolved = f"{resolved}{extra_mod:+d}"
    return resolved.replace("+-", "-").replace("--", "+")


@app.get("/api/state")
def get_state() -> dict[str, Any]:
    return _full_state()


@app.post("/api/handout")
async def set_handout(body: HandoutIn) -> dict[str, Any]:
    global active_handout
    active_handout = body.url or None
    await broadcast_state()
    return {"ok": True, "handout_url": active_handout}


@app.post("/api/trackers/fear")
async def update_fear(body: FearIn) -> dict[str, Any]:
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT value_json FROM trackers WHERE key = 'fear_pool'"
        ).fetchone()
        cur = int(json.loads(row["value_json"])) if row else 3
        nxt = body.value if body.value is not None else cur + (body.delta or 0)
        nxt = max(0, min(12, nxt))
        with conn:
            conn.execute(
                "INSERT OR REPLACE INTO trackers (key, value_json) VALUES ('fear_pool', ?)",
                (json.dumps(nxt),),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "fear_pool": nxt}


@app.post("/api/trackers/system")
async def set_active_system(body: ActiveSystemIn) -> dict[str, Any]:
    conn = get_conn()
    try:
        with conn:
            conn.execute(
                "INSERT OR REPLACE INTO trackers (key, value_json) VALUES ('active_system', ?)",
                (json.dumps(body.system_id),),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "active_system": body.system_id}


@app.post("/api/trackers/combat")
async def update_combat(body: CombatIn) -> dict[str, Any]:
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT value_json FROM trackers WHERE key = 'combat'"
        ).fetchone()
        combat = (
            json.loads(row["value_json"])
            if row
            else {"active": False, "round": 1, "turn_index": 0, "entries": []}
        )
        entries: list[dict[str, Any]] = combat.get("entries", [])
        if body.action == "add" and body.name:
            entries.append(
                {
                    "id": f"cmb-{uuid.uuid4().hex[:6]}",
                    "name": body.name.strip(),
                    "init": int(body.init or 0),
                    "entity_id": body.entity_id,
                }
            )
            combat["active"] = True
        elif body.action == "add_many" and body.entries:
            existing_eids = {e.get("entity_id") for e in entries if e.get("entity_id")}
            for item in body.entries:
                name = str(item.get("name", "")).strip()
                eid = item.get("entity_id")
                if not name or (eid and eid in existing_eids):
                    continue
                if eid:
                    existing_eids.add(eid)
                entries.append(
                    {
                        "id": f"cmb-{uuid.uuid4().hex[:6]}",
                        "name": name,
                        "init": int(item.get("init") or 0),
                        "entity_id": eid,
                    }
                )
            entries.sort(key=lambda e: e.get("init", 0), reverse=True)
            combat["turn_index"] = 0
            combat["active"] = bool(entries)
        elif body.action == "remove" and body.entry_id:
            entries = [e for e in entries if e["id"] != body.entry_id]
            if not entries:
                combat = {"active": False, "round": 1, "turn_index": 0, "entries": []}
            else:
                combat["turn_index"] = min(
                    combat.get("turn_index", 0), len(entries) - 1
                )
        elif body.action == "set_init" and body.entry_id is not None:
            for e in entries:
                if e["id"] == body.entry_id:
                    e["init"] = int(body.init or 0)
        elif body.action == "sort":
            entries.sort(key=lambda e: e.get("init", 0), reverse=True)
            combat["turn_index"] = 0
        elif body.action == "next" and entries:
            nxt = combat.get("turn_index", 0) + 1
            if nxt >= len(entries):
                nxt = 0
                combat["round"] = combat.get("round", 1) + 1
            combat["turn_index"] = nxt
            combat["active"] = True
            active_entry = entries[nxt]
            ent_row = None
            if active_entry.get("entity_id"):
                ent_row = conn.execute(
                    "SELECT id, data_json FROM entities WHERE id = ?",
                    (active_entry["entity_id"],),
                ).fetchone()
            elif active_entry.get("name"):
                ent_row = conn.execute(
                    "SELECT id, data_json FROM entities WHERE LOWER(name) = LOWER(?)",
                    (active_entry["name"],),
                ).fetchone()
            if ent_row:
                ent_data = json.loads(ent_row["data_json"])
                res_map = ent_data.get("resources")
                if isinstance(res_map, dict) and res_map.get("pa_max") is not None:
                    res_map["pa"] = res_map["pa_max"]
                    with conn:
                        conn.execute(
                            "UPDATE entities SET data_json = ? WHERE id = ?",
                            (json.dumps(ent_data), ent_row["id"]),
                        )
        elif body.action == "prev" and entries:
            prv = combat.get("turn_index", 0) - 1
            if prv < 0:
                prv = len(entries) - 1
                combat["round"] = max(1, combat.get("round", 1) - 1)
            combat["turn_index"] = prv
        elif body.action == "reset":
            combat = {"active": False, "round": 1, "turn_index": 0, "entries": []}
            entries = []
        combat["entries"] = entries
        with conn:
            conn.execute(
                "INSERT OR REPLACE INTO trackers (key, value_json) VALUES ('combat', ?)",
                (json.dumps(combat),),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "combat": combat}


@app.post("/api/trackers/countdowns")
async def upsert_countdown(body: CountdownIn) -> dict[str, Any]:
    cid = body.id or f"cd-{uuid.uuid4().hex[:6]}"
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT value_json FROM trackers WHERE key = 'countdowns'"
        ).fetchone()
        items = json.loads(row["value_json"]) if row else []
        entry = {
            "id": cid,
            "name": body.name,
            "value": max(0, body.value),
            "max": max(1, body.max),
            "mode": body.mode,
        }
        idx = next((i for i, x in enumerate(items) if x["id"] == cid), None)
        if idx is not None:
            items[idx] = entry
        else:
            items.append(entry)
        with conn:
            conn.execute(
                "INSERT OR REPLACE INTO trackers (key, value_json) VALUES ('countdowns', ?)",
                (json.dumps(items),),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "id": cid}


@app.delete("/api/trackers/countdowns/{cid}")
async def delete_countdown(cid: str) -> dict[str, Any]:
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT value_json FROM trackers WHERE key = 'countdowns'"
        ).fetchone()
        items = [
            x for x in (json.loads(row["value_json"]) if row else []) if x["id"] != cid
        ]
        with conn:
            conn.execute(
                "INSERT OR REPLACE INTO trackers (key, value_json) VALUES ('countdowns', ?)",
                (json.dumps(items),),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True}


@app.post("/api/systems")
async def upsert_system(body: SystemIn) -> dict[str, Any]:
    payload = body.system_schema or {}
    conn = get_conn()
    try:
        with conn:
            conn.execute(
                "INSERT INTO systems (id, name, schema_json) VALUES (?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET name=excluded.name, schema_json=excluded.schema_json",
                (body.id, body.name, json.dumps(payload)),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "id": body.id}


@app.post("/api/trackers/audio")
async def update_audio(body: AudioIn) -> dict[str, Any]:
    default_audio = {
        "tracks": [],
        "current": {
            "url": "",
            "title": "",
            "playing": False,
            "loop": True,
            "volume": 0.5,
            "started_at": None,
            "offset": 0.0,
        },
    }
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT value_json FROM trackers WHERE key = 'audio'"
        ).fetchone()
        audio = json.loads(row["value_json"]) if row else default_audio
        tracks: list[dict[str, Any]] = audio.get("tracks", [])
        cur: dict[str, Any] = audio.get("current", default_audio["current"])
        now = time.time()

        if body.action == "add_track" and body.url:
            tracks.append(
                {
                    "id": f"trk-{uuid.uuid4().hex[:6]}",
                    "title": (body.title or "Faixa").strip(),
                    "url": body.url.strip(),
                }
            )
        elif body.action == "remove_track" and body.track_id:
            removed = next((t for t in tracks if t["id"] == body.track_id), None)
            tracks = [t for t in tracks if t["id"] != body.track_id]
            if removed and cur.get("url") == removed.get("url"):
                cur = dict(default_audio["current"])
        elif body.action == "play" and body.url:
            cur.update(
                {
                    "url": body.url.strip(),
                    "title": (body.title or cur.get("title") or "Faixa").strip(),
                    "playing": True,
                    "started_at": now,
                    "offset": 0.0,
                }
            )
        elif body.action == "pause" and cur.get("playing"):
            elapsed = (now - cur["started_at"]) if cur.get("started_at") else 0.0
            cur["offset"] = float(cur.get("offset", 0.0)) + max(0.0, elapsed)
            cur["started_at"] = None
            cur["playing"] = False
        elif body.action == "resume" and cur.get("url"):
            cur["started_at"] = now
            cur["playing"] = True
        elif body.action == "stop":
            cur.update({"playing": False, "started_at": None, "offset": 0.0})

        if body.loop is not None:
            cur["loop"] = body.loop
        if body.volume is not None:
            cur["volume"] = max(0.0, min(1.0, float(body.volume)))

        audio = {"tracks": tracks, "current": cur}
        with conn:
            conn.execute(
                "INSERT OR REPLACE INTO trackers (key, value_json) VALUES ('audio', ?)",
                (json.dumps(audio),),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "audio": audio}


@app.post("/api/compendium")
async def upsert_compendium(body: CompendiumIn) -> dict[str, Any]:
    cid = body.id or f"hb-{uuid.uuid4().hex[:8]}"
    conn = get_conn()
    try:
        with conn:
            conn.execute(
                "INSERT INTO compendium_items (id, system_id, category, name, summary, data_json, source) "
                "VALUES (?, ?, ?, ?, ?, ?, 'homebrew') "
                "ON CONFLICT(id) DO UPDATE SET "
                "system_id=excluded.system_id, category=excluded.category, name=excluded.name, "
                "summary=excluded.summary, data_json=excluded.data_json, source='homebrew'",
                (
                    cid,
                    body.system_id,
                    body.category,
                    body.name.strip(),
                    body.summary.strip(),
                    json.dumps(body.data),
                ),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "id": cid}


@app.delete("/api/compendium/{item_id}")
async def delete_compendium(item_id: str) -> dict[str, Any]:
    conn = get_conn()
    try:
        with conn:
            conn.execute("DELETE FROM compendium_items WHERE id = ?", (item_id,))
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True}


@app.post("/api/entities")
async def upsert_entity(body: EntityIn) -> dict[str, Any]:
    eid = body.id or f"ent-{uuid.uuid4().hex[:8]}"
    conn = get_conn()
    try:
        with conn:
            conn.execute(
                "INSERT INTO entities (id, system_id, name, role, avatar, data_json) VALUES (?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET system_id=excluded.system_id, name=excluded.name, "
                "role=excluded.role, avatar=excluded.avatar, data_json=excluded.data_json",
                (
                    eid,
                    body.system_id,
                    body.name,
                    body.role,
                    body.avatar,
                    json.dumps(body.data),
                ),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "id": eid}


@app.delete("/api/entities/{entity_id}")
async def delete_entity(entity_id: str) -> dict[str, Any]:
    conn = get_conn()
    try:
        with conn:
            conn.execute("DELETE FROM entities WHERE id = ?", (entity_id,))
            for row in conn.execute("SELECT id, tokens_json FROM scenes").fetchall():
                tokens = json.loads(row["tokens_json"])
                cleaned = [t for t in tokens if t.get("entity_id") != entity_id]
                if len(cleaned) != len(tokens):
                    conn.execute(
                        "UPDATE scenes SET tokens_json = ? WHERE id = ?",
                        (json.dumps(cleaned), row["id"]),
                    )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True}


@app.delete("/api/scenes/{scene_id}")
async def delete_scene(scene_id: str) -> dict[str, Any]:
    conn = get_conn()
    try:
        rows = conn.execute("SELECT id, active FROM scenes").fetchall()
        if len(rows) <= 1:
            raise HTTPException(400, "Cannot delete the last remaining scene")
        target = next((r for r in rows if r["id"] == scene_id), None)
        if not target:
            raise HTTPException(404, "Scene not found")
        with conn:
            conn.execute("DELETE FROM scenes WHERE id = ?", (scene_id,))
            if target["active"]:
                fallback = next(r["id"] for r in rows if r["id"] != scene_id)
                conn.execute("UPDATE scenes SET active = 1 WHERE id = ?", (fallback,))
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True}


@app.post("/api/scenes")
async def create_scene(body: SceneIn) -> dict[str, Any]:
    sid = body.id or f"scene-{uuid.uuid4().hex[:8]}"
    conn = get_conn()
    try:
        with conn:
            if body.activate:
                conn.execute("UPDATE scenes SET active = 0")
            conn.execute(
                "INSERT INTO scenes (id, name, background_url, grid_size, show_grid, backdrop_mode, paused, tokens_json, notes, active) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET name=excluded.name, background_url=excluded.background_url, "
                "grid_size=excluded.grid_size, show_grid=excluded.show_grid, backdrop_mode=excluded.backdrop_mode, "
                "paused=excluded.paused, notes=excluded.notes, active=excluded.active",
                (
                    sid,
                    body.name,
                    body.background_url,
                    body.grid_size,
                    1 if body.show_grid else 0,
                    1 if body.backdrop_mode else 0,
                    1 if body.paused else 0,
                    body.notes,
                    1 if body.activate else 0,
                ),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "id": sid}


@app.patch("/api/scenes/{scene_id}")
async def patch_scene(scene_id: str, body: ScenePatch) -> dict[str, Any]:
    conn = get_conn()
    try:
        row = conn.execute("SELECT * FROM scenes WHERE id = ?", (scene_id,)).fetchone()
        if not row:
            raise HTTPException(404, "Scene not found")
        with conn:
            conn.execute(
                "UPDATE scenes SET show_grid=?, backdrop_mode=?, paused=?, background_url=?, notes=? WHERE id=?",
                (
                    int(body.show_grid)
                    if body.show_grid is not None
                    else row["show_grid"],
                    int(body.backdrop_mode)
                    if body.backdrop_mode is not None
                    else row["backdrop_mode"],
                    int(body.paused) if body.paused is not None else row["paused"],
                    body.background_url
                    if body.background_url is not None
                    else row["background_url"],
                    body.notes if body.notes is not None else row["notes"],
                    scene_id,
                ),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True}


@app.post("/api/scenes/{scene_id}/activate")
async def activate_scene(scene_id: str) -> dict[str, Any]:
    conn = get_conn()
    try:
        with conn:
            conn.execute("UPDATE scenes SET active = 0")
            conn.execute("UPDATE scenes SET active = 1 WHERE id = ?", (scene_id,))
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True}


@app.patch("/api/scenes/{scene_id}/fog")
async def update_scene_fog(scene_id: str, body: FogChange) -> dict[str, Any]:
    conn = get_conn()
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT fog_json, tokens_json FROM scenes WHERE id = ?", (scene_id,)
            ).fetchone()
            if row is None:
                raise HTTPException(404, "Cena não encontrada")
            tokens = json.loads(row["tokens_json"])
            try:
                fog = apply_fog_change(json.loads(row["fog_json"]), tokens, body)
            except FogFeatureNotFound:
                raise HTTPException(404, "Elemento da cena não encontrado") from None
            if isinstance(body, ConfigureVision):
                conn.execute(
                    "UPDATE scenes SET tokens_json = ? WHERE id = ?",
                    (json.dumps(tokens), scene_id),
                )
            else:
                conn.execute(
                    "UPDATE scenes SET fog_json = ? WHERE id = ?",
                    (json.dumps(fog), scene_id),
                )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "fog": fog, "tokens": tokens}


@app.post("/api/scenes/{scene_id}/tokens")
async def add_token(scene_id: str, body: TokenIn) -> dict[str, Any]:
    tid = uuid.uuid4().hex[:8]
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT tokens_json FROM scenes WHERE id = ?", (scene_id,)
        ).fetchone()
        if not row:
            raise HTTPException(404, "Scene not found")
        tokens = json.loads(row["tokens_json"])
        tokens.append({"id": tid, **body.model_dump()})
        with conn:
            conn.execute(
                "UPDATE scenes SET tokens_json = ? WHERE id = ?",
                (json.dumps(tokens), scene_id),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "id": tid}


@app.patch("/api/scenes/{scene_id}/tokens/{token_id}")
async def patch_token(scene_id: str, token_id: str, body: TokenPatch) -> dict[str, Any]:
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT tokens_json FROM scenes WHERE id = ?", (scene_id,)
        ).fetchone()
        if not row:
            raise HTTPException(404, "Scene not found")
        tokens = json.loads(row["tokens_json"])
        for t in tokens:
            if t["id"] == token_id:
                if body.x is not None:
                    t["x"] = body.x
                if body.y is not None:
                    t["y"] = body.y
                if body.hidden is not None:
                    t["hidden"] = body.hidden
                break
        with conn:
            conn.execute(
                "UPDATE scenes SET tokens_json = ? WHERE id = ?",
                (json.dumps(tokens), scene_id),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True}


@app.delete("/api/scenes/{scene_id}/tokens/{token_id}")
async def delete_token(scene_id: str, token_id: str) -> dict[str, Any]:
    conn = get_conn()
    try:
        row = conn.execute(
            "SELECT tokens_json FROM scenes WHERE id = ?", (scene_id,)
        ).fetchone()
        if not row:
            raise HTTPException(404, "Scene not found")
        tokens = [t for t in json.loads(row["tokens_json"]) if t["id"] != token_id]
        with conn:
            conn.execute(
                "UPDATE scenes SET tokens_json = ? WHERE id = ?",
                (json.dumps(tokens), scene_id),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True}


@app.post("/api/chat")
async def post_chat(body: ChatIn) -> dict[str, Any]:
    msg = body.message.strip()
    if not msg:
        raise HTTPException(400, "Mensagem vazia")
    log_id = uuid.uuid4().hex[:8]
    vis = "gm" if body.visibility == "gm" else "public"
    result = {"mode": "chat", "formula": "", "total": 0, "detail": msg}
    conn = get_conn()
    try:
        with conn:
            conn.execute(
                "INSERT INTO roll_logs (id, actor, label, visibility, result_json) VALUES (?, ?, ?, ?, ?)",
                (log_id, body.actor, "", vis, json.dumps(result)),
            )
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True, "id": log_id}


@app.post("/api/roll")
async def do_roll(body: RollIn) -> dict[str, Any]:
    formula = body.formula
    actor = body.actor
    conn = get_conn()
    try:
        try:
            extra_mod, bonus_detail = eval_bonus_modifier(
                body.modifier, body.forced_bonus_rolls
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

        ent_row = None
        ent_data: dict[str, Any] | None = None
        if body.entity_id:
            ent_row = conn.execute(
                "SELECT id, name, system_id, role, data_json FROM entities WHERE id = ?",
                (body.entity_id,),
            ).fetchone()
            if ent_row:
                actor = ent_row["name"]
                ent_data = json.loads(ent_row["data_json"])
                formula = _resolve_placeholders(formula, ent_data, extra_mod)
        elif extra_mod and not formula.lower().startswith("coc"):
            formula = f"{formula}{extra_mod:+d}"

        try:
            result = roll_expression(formula, body.forced_rolls)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

        if bonus_detail:
            result["detail"] = f"{result['detail']} · Bônus {bonus_detail}"

        if (
            ent_row
            and ent_row["system_id"] == "bloodhound"
            and ent_row["role"] == "pc"
            and "· +EXP" in result.get("detail", "")
        ):
            result["exp_entity_id"] = ent_row["id"]

        log_id = uuid.uuid4().hex[:8]
        vis = "gm" if body.visibility == "gm" else "public"
        with conn:
            conn.execute(
                "INSERT INTO roll_logs (id, actor, label, visibility, result_json) VALUES (?, ?, ?, ?, ?)",
                (log_id, actor, body.label, vis, json.dumps(result)),
            )
            if result.get("mode") == "daggerheart":
                if result.get("tag") == "Fear":
                    f_row = conn.execute(
                        "SELECT value_json FROM trackers WHERE key = 'fear_pool'"
                    ).fetchone()
                    cur_fear = int(json.loads(f_row["value_json"])) if f_row else 3
                    conn.execute(
                        "INSERT OR REPLACE INTO trackers (key, value_json) VALUES ('fear_pool', ?)",
                        (json.dumps(min(12, cur_fear + 1)),),
                    )
                c_row = conn.execute(
                    "SELECT value_json FROM trackers WHERE key = 'countdowns'"
                ).fetchone()
                cds = json.loads(c_row["value_json"]) if c_row else []
                changed = False
                for c in cds:
                    if c.get("mode") == "standard" and c.get("value", 0) > 0:
                        c["value"] -= 1
                        changed = True
                if changed:
                    conn.execute(
                        "INSERT OR REPLACE INTO trackers (key, value_json) VALUES ('countdowns', ?)",
                        (json.dumps(cds),),
                    )
    finally:
        conn.close()
    await broadcast_state()
    return {
        "ok": True,
        "actor": actor,
        "label": body.label,
        "visibility": vis,
        "result": result,
    }


@app.delete("/api/rolls")
async def clear_rolls() -> dict[str, Any]:
    conn = get_conn()
    try:
        with conn:
            conn.execute("DELETE FROM roll_logs")
    finally:
        conn.close()
    await broadcast_state()
    return {"ok": True}


@app.post("/api/upload")
async def upload_file(file: UploadFile = File(...)) -> dict[str, str]:
    suffix = (Path(file.filename or "map.png").suffix or ".png").lower()
    if suffix not in {
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".gif",
        ".mp3",
        ".ogg",
        ".wav",
        ".m4a",
    }:
        raise HTTPException(
            400, "Formato inválido (use PNG/JPG/WEBP/GIF ou MP3/OGG/WAV/M4A)."
        )
    filename = f"{uuid.uuid4().hex[:10]}{suffix}"
    dest = UPLOADS_DIR / filename
    dest.write_bytes(await file.read())
    return {"url": f"/uploads/{filename}"}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    await manager.connect(ws)
    try:
        await ws.send_json({"type": "state_sync", "state": _full_state()})
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        manager.disconnect(ws)
