import random
import re
from typing import Any

_STD_RE = re.compile(r"^\s*(\d*)d(\d+)((?:\s*[+-]\s*\d+)*)(?:\s+(?:cd|vs)\s*(\d+))?\s*$", re.IGNORECASE)
_DH_RE = re.compile(r"^\s*(?:2d12)?dh((?:\s*[+-]\s*\d+)*)(?:\s+(adv|dis))?\s*$", re.IGNORECASE)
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
        adv_mode = (m.group(2) or "").lower()
        hope = random.randint(1, 12)
        fear = random.randint(1, 12)
        adv_roll = random.randint(1, 6) if adv_mode in {"adv", "dis"} else 0
        adv_delta = adv_roll if adv_mode == "adv" else (-adv_roll if adv_mode == "dis" else 0)
        total = hope + fear + mod + adv_delta
        if hope == fear:
            tag = "Critical"
        elif hope > fear:
            tag = "Hope"
        else:
            tag = "Fear"
        adv_txt = f" {'+' if adv_mode == 'adv' else '-'}1d6[{adv_roll}]" if adv_mode else ""
        return {
            "mode": "daggerheart",
            "formula": text,
            "rolls": [hope, fear],
            "hope": hope,
            "fear": fear,
            "modifier": mod,
            "total": total,
            "tag": tag,
            "detail": f"Esperança [{hope}] · Medo [{fear}]" + (f" {mod:+d}" if mod else "") + adv_txt,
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
        dc = int(m.group(4)) if m.group(4) else None
        if count < 1 or count > 100 or sides < 2 or sides > 1000:
            raise ValueError("Dice count (1-100) or sides (2-1000) out of range")
        rolls = [random.randint(1, sides) for _ in range(count)]
        total = sum(rolls) + mod
        tag = None
        if count == 1 and sides == 20 and rolls[0] == 20:
            tag = "Critical"
        elif count == 1 and sides == 20 and rolls[0] == 1:
            tag = "Fumble"

        dc_txt = ""
        if dc is not None:
            diff = total - dc
            if diff >= 0:
                deg = 1 + diff // 5
                dc_txt = f" · CD {dc}: {deg}º Grau Sucesso"
                tag = tag or "Regular"
            else:
                deg = 1 + (abs(diff) - 1) // 5
                dc_txt = f" · CD {dc}: {deg}º Grau Falha"
                tag = tag or "Fail"

        return {
            "mode": "standard",
            "formula": text,
            "rolls": rolls,
            "modifier": mod,
            "total": total,
            "tag": tag,
            "detail": f"{count}d{sides}: {rolls}" + (f" {mod:+d}" if mod else "") + dc_txt,
        }

    raise ValueError(f"Unsupported roll expression: {expr!r}")
