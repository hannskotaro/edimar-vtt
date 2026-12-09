import random
import re
from typing import Any

_STD_RE = re.compile(r"^\s*(\d*)d(\d+)((?:\s*[+-]\s*\d+)*)\s*$", re.IGNORECASE)
_DH_RE = re.compile(r"^\s*(?:2d12)?dh((?:\s*[+-]\s*\d+)*)\s*$", re.IGNORECASE)
_COC_RE = re.compile(r"^\s*(?:coc|1d100\s*<=)\s*(\d+)\s*$", re.IGNORECASE)


def _parse_mod(raw: str | None) -> int:
    if not raw:
        return 0
    return sum(int(m.group(0).replace(" ", "")) for m in re.finditer(r"[+-]\s*\d+", raw))


def roll_expression(expr: str) -> dict[str, Any]:
    """Evaluate a TTRPG roll expression (standard NdM+K, Daggerheart dh+K, or CoC target)."""
    text = expr.strip()

    if m := _DH_RE.match(text):
        mod = _parse_mod(m.group(1))
        hope = random.randint(1, 12)
        fear = random.randint(1, 12)
        total = hope + fear + mod
        if hope == fear:
            tag = "Critical"
        elif hope > fear:
            tag = "Hope"
        else:
            tag = "Fear"
        return {
            "mode": "daggerheart",
            "formula": text,
            "rolls": [hope, fear],
            "hope": hope,
            "fear": fear,
            "modifier": mod,
            "total": total,
            "tag": tag,
            "detail": f"Hope [{hope}] · Fear [{fear}]" + (f" {mod:+d}" if mod else ""),
        }

    if m := _COC_RE.match(text):
        target = int(m.group(1))
        val = random.randint(1, 100)
        if val == 1:
            tag = "Critical"
        elif val == 100 or (target < 50 and val >= 96):
            tag = "Fumble"
        elif val <= target // 5:
            tag = "Extreme"
        elif val <= target // 2:
            tag = "Hard"
        elif val <= target:
            tag = "Regular"
        else:
            tag = "Fail"
        return {
            "mode": "coc",
            "formula": text,
            "rolls": [val],
            "target": target,
            "total": val,
            "tag": tag,
            "detail": f"1d100 = {val} vs {target} ({tag})",
        }

    if m := _STD_RE.match(text):
        count = int(m.group(1)) if m.group(1) else 1
        sides = int(m.group(2))
        mod = _parse_mod(m.group(3))
        if count < 1 or count > 100 or sides < 2 or sides > 1000:
            raise ValueError("Dice count (1-100) or sides (2-1000) out of range")
        rolls = [random.randint(1, sides) for _ in range(count)]
        total = sum(rolls) + mod
        return {
            "mode": "standard",
            "formula": text,
            "rolls": rolls,
            "modifier": mod,
            "total": total,
            "tag": None,
            "detail": f"{count}d{sides}: {rolls}" + (f" {mod:+d}" if mod else ""),
        }

    raise ValueError(f"Unsupported roll expression: {expr!r}")
