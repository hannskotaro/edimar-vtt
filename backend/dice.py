import random
import re
from typing import Any

_STD_RE = re.compile(r"^\s*(\d*)d(\d+)((?:\s*[+-]\s*\d+)*)\s*$", re.IGNORECASE)
_DH_RE = re.compile(r"^\s*(?:2d12)?dh((?:\s*[+-]\s*\d+)*)\s*$", re.IGNORECASE)
_COC_RE = re.compile(r"^\s*(?:coc|1d100\s*<=)\s*(\d+)(?:\s*([+-]\s*\d+|[bp]\s*\d+))?\s*$", re.IGNORECASE)


def _parse_mod(raw: str | None) -> int:
    if not raw:
        return 0
    return sum(int(m.group(0).replace(" ", "")) for m in re.finditer(r"[+-]\s*\d+", raw))


def _parse_coc_bonus(raw: str | None) -> int:
    if not raw:
        return 0
    s = raw.replace(" ", "").lower()
    if s.startswith("b"):
        return min(2, int(s[1:]))
    if s.startswith("p"):
        return -min(2, int(s[1:]))
    return max(-2, min(2, int(s)))


def _roll_coc_d100(bonus_dice: int) -> tuple[int, list[int]]:
    units = random.randint(0, 9)
    tens_pool = [random.randint(0, 9) for _ in range(1 + abs(bonus_dice))]
    candidates = [100 if (t == 0 and units == 0) else (t * 10 + units) for t in tens_pool]
    if bonus_dice > 0:
        return min(candidates), candidates
    if bonus_dice < 0:
        return max(candidates), candidates
    return candidates[0], candidates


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
        bonus_dice = _parse_coc_bonus(m.group(2))
        val, candidates = _roll_coc_d100(bonus_dice)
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
        pool_txt = f" {candidates}" if bonus_dice != 0 else ""
        return {
            "mode": "coc",
            "formula": text,
            "rolls": candidates,
            "bonus_dice": bonus_dice,
            "target": target,
            "total": val,
            "tag": tag,
            "detail": f"1d100{pool_txt} = {val} vs {target} ({tag})",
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
