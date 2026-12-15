import json
import os
import urllib.request
from typing import Any

from fastmcp import FastMCP

API_BASE = os.environ.get("VTT_API_URL", "http://127.0.0.1:8000")

mcp = FastMCP("edimar-vtt")


def _api(method: str, path: str, payload: dict[str, Any] | None = None) -> Any:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        f"{API_BASE}{path}",
        data=data,
        method=method,
        headers={"Content-Type": "application/json"} if data else {},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


@mcp.tool()
def get_vtt_state() -> dict[str, Any]:
    """Return all systems, entities (PCs/NPCs), scenes, and recent roll logs."""
    return _api("GET", "/api/state")


@mcp.tool()
def create_system_schema(system_id: str, name: str, attributes: list[str], resources: list[dict[str, str]], actions: list[dict[str, str]]) -> dict[str, Any]:
    """Create or update a data-driven TTRPG system schema.

    resources example: [{"key": "hp", "label": "HP", "maxKey": "hp_max"}]
    actions example: [{"label": "Duality (Agility)", "formula": "dh+{agility}"}]
    """
    return _api("POST", "/api/systems", {
        "id": system_id,
        "name": name,
        "schema": {"attributes": attributes, "resources": resources, "actions": actions},
    })


@mcp.tool()
def upsert_entity(system_id: str, name: str, data: dict[str, Any] | str, role: str = "npc", entity_id: str | None = None) -> dict[str, Any]:
    """Create or update a PC or NPC sheet in the VTT (broadcasts live to all players).

    `data` accepts a dict or a JSON string (prefer a JSON string for large sheets).
    """
    parsed = json.loads(data) if isinstance(data, str) else data
    return _api("POST", "/api/entities", {
        "id": entity_id,
        "system_id": system_id,
        "name": name,
        "role": role,
        "data": parsed,
    })


@mcp.tool()
def create_scene(name: str, notes: str = "", background_url: str = "", activate: bool = True) -> dict[str, Any]:
    """Create a scene and optionally activate it on the VTT."""
    return _api("POST", "/api/scenes", {
        "name": name,
        "notes": notes,
        "background_url": background_url,
        "activate": activate,
    })


@mcp.tool()
def spawn_token(scene_id: str, entity_id: str, x: float = 250, y: float = 250, color: str = "#f87171", hidden: bool = False) -> dict[str, Any]:
    """Place a token linked to an entity. Set hidden to true to hide it from players."""
    return _api("POST", f"/api/scenes/{scene_id}/tokens", {
        "entity_id": entity_id,
        "x": x,
        "y": y,
        "color": color,
        "hidden": hidden,
    })


@mcp.tool()
def roll_dice(formula: str, actor: str = "GM", entity_id: str | None = None) -> dict[str, Any]:
    """Roll dice in the live VTT chat (supports NdM+K, dh+K for Daggerheart, coc N for Call of Cthulhu)."""
    return _api("POST", "/api/roll", {"actor": actor, "formula": formula, "entity_id": entity_id})


@mcp.tool()
def upsert_compendium_item(
    name: str,
    system_id: str = "bloodhound",
    category: str = "arma",
    summary: str = "",
    data: dict[str, Any] | str = "{}",
    item_id: str | None = None,
) -> dict[str, Any]:
    """Create or update a homebrew compendium item in the VTT (broadcasts live to all players).

    `data` accepts a dict or a JSON string (e.g. `{"power": {...}}` or `{"entity": {...}}`).
    """
    parsed = json.loads(data) if isinstance(data, str) else data
    return _api("POST", "/api/compendium", {
        "id": item_id,
        "system_id": system_id,
        "category": category,
        "name": name,
        "summary": summary,
        "data": parsed,
    })


if __name__ == "__main__":
    mcp.run()
