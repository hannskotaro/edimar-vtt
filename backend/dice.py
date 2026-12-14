import random
import re
from typing import Any

_STD_RE = re.compile(
    r"^\s*(\d*)d(\d+)((?:\s*[+-]\s*\d+)*)(?:\s+(adv|dis|hero|imp))?(?:\s+(?:gd|cd|vs)\s*(\d+))?\s*$",
    re.IGNORECASE,
)
_MMRES_RE = re.compile(r"^\s*mmres((?:\s*[+-]?\s*\d+)?(?:\s*[+-]\s*\d+)*)(?:\s+(?:cd|vs)\s*(\d+))?\s*$", re.IGNORECASE)
_DH_RE = re.compile(r"^\s*(?:2d12)?(dhr?)" r"((?:\s*[+-]\s*\d+)*)(?:\s+(adv|dis))?\s*$", re.IGNORECASE)
_BH_RE = re.compile(
    r"^\s*bh((?:\s*[+-]?\s*\d+)?(?:\s*[+-]\s*\d+)*)(?:\s+(adv|dis|zero))?(?:\s+crit\s*(\d+))?(?:\s+fumble\s*(\d+))?(?:\s+(?:gd|cd|vs)\s*(\d+))?\s*$",
    re.IGNORECASE,
)
_SUM_RE = re.compile(r"^\s*(?:\d*d\d+|\d+)(?:\s*[+-]\s*(?:\d*d\d+|\d+))+\s*$", re.IGNORECASE)
_BONUS_RE = re.compile(r"^\s*(?:[+-]?\s*(?:\d*d\d+|\d+))+\s*$", re.IGNORECASE)
_COC_RE = re.compile(r"^\s*(?:coc|1d100\s*<=)\s*(\d+)(?:\s*([+-]\s*\d+|[bp]\s*\d+))?\s*$", re.IGNORECASE)


def _parse_mod(raw: str | None) -> int:
    if not raw:
        return 0
    return sum(int(m.group(0).replace(" ", "")) for m in re.finditer(r"[+-]?\s*\d+", raw))


def _parse_coc_bonus(raw: str | None) -> int:
    if not raw:
        return 0
    s = raw.replace(" ", "").lower()
    if s.startswith("b"):
        return min(2, int(s[1:]))
    if s.startswith("p"):
        return -min(2, int(s[1:]))
    return max(-2, min(2, int(s)))


def _take_rolls(n: int, sides: int, forced: list[int] | None) -> list[int]:
    if forced and len(forced) >= n and all(1 <= int(v) <= sides for v in forced[:n]):
        vals = [int(v) for v in forced[:n]]
        del forced[:n]
        return vals
    return [random.randint(1, sides) for _ in range(n)]


def _roll_coc_d100(bonus_dice: int, forced: list[int] | None = None) -> tuple[int, list[int]]:
    need = 1 + abs(bonus_dice)
    if forced and len(forced) >= need and all(1 <= int(v) <= 100 for v in forced[:need]):
        candidates = [int(v) for v in forced[:need]]
    else:
        units = random.randint(0, 9)
        tens_pool = [random.randint(0, 9) for _ in range(need)]
        candidates = [100 if (t == 0 and units == 0) else (t * 10 + units) for t in tens_pool]
    if bonus_dice > 0:
        return min(candidates), candidates
    if bonus_dice < 0:
        return max(candidates), candidates
    return candidates[0], candidates


def eval_bonus_modifier(raw: int | str, forced_rolls: list[int] | None = None) -> tuple[int, str]:
    """Parse an integer or dice-expression modifier (e.g. 2, '+1d4', '-1d2+1')."""
    if isinstance(raw, int):
        return raw, ""
    text = str(raw).strip()
    if not text:
        return 0, ""
    if re.fullmatch(r"[+-]?\s*\d+", text):
        return int(text.replace(" ", "")), ""
    if not _BONUS_RE.match(text):
        raise ValueError(f"Modificador inválido: {raw!r}. Use número ou dado (ex: +1d4, -1d2).")
    pool = list(forced_rolls) if forced_rolls else None
    total, parts = 0, []
    for sign, term in re.findall(r"([+-]?)\s*(\d*d\d+|\d+)", text, re.IGNORECASE):
        mult = -1 if sign == "-" else 1
        if "d" in term.lower():
            n_raw, s_raw = term.lower().split("d")
            count, sides = int(n_raw or 1), int(s_raw)
            if count < 1 or count > 100 or sides < 2 or sides > 1000:
                raise ValueError("Quantidade (1-100) ou lados (2-1000) fora do limite.")
            r = _take_rolls(count, sides, pool)
            total += mult * sum(r)
            parts.append(f"{sign or '+'}{count}d{sides}{r}")
        else:
            total += mult * int(term)
            parts.append(f"{sign or '+'}{term}")
    return total, " ".join(parts)


def roll_expression(expr: str, forced_rolls: list[int] | None = None) -> dict[str, Any]:
    """Evaluate TTRPG roll expressions for standard, M&M 3E, Daggerheart, and CoC 7e."""
    text = expr.strip()
    pool = list(forced_rolls) if forced_rolls else None

    if m := _BH_RE.match(text):
        mod = _parse_mod(m.group(1))
        flag = (m.group(2) or "").lower()
        crit_min = int(m.group(3)) if m.group(3) else 12
        fumble_max = int(m.group(4)) if m.group(4) else 2
        gd = int(m.group(5)) if m.group(5) else None

        if flag == "adv":
            raw = _take_rolls(3, 6, pool)
            kept = sorted(raw)[1:]
            mode_txt = f"3d6(Vantagem): {raw} → {kept}"
        elif flag == "dis":
            raw = _take_rolls(3, 6, pool)
            kept = sorted(raw)[:2]
            mode_txt = f"3d6(Desvantagem): {raw} → {kept}"
        elif flag == "zero":
            raw = _take_rolls(1, 6, pool)
            kept = raw
            mode_txt = f"1d6(Atributo 0): {raw}"
        else:
            raw = _take_rolls(2, 6, pool)
            kept = raw
            mode_txt = f"2d6: {raw}"

        nat = sum(kept)
        total = nat + mod
        tag = None
        if len(kept) >= 2 and nat >= crit_min:
            tag = "Critical"
        elif len(kept) >= 2 and nat <= fumble_max:
            tag = "Fumble"
        elif gd is not None:
            tag = "Regular" if total >= gd else "Fail"

        gd_txt = f" · GD {gd} ({'Sucesso' if total >= gd else 'Falha'})" if gd is not None else ""
        exp_txt = " · +EXP" if (len(kept) == 2 and nat > 9) else ""
        return {
            "mode": "bloodhound",
            "formula": text,
            "rolls": raw,
            "kept": kept,
            "natural": nat,
            "modifier": mod,
            "total": total,
            "tag": tag,
            "detail": mode_txt + (f" {mod:+d}" if mod else "") + gd_txt + exp_txt,
        }

    if m := _DH_RE.match(text):
        is_reaction = m.group(1).lower() == "dhr"
        mod = _parse_mod(m.group(2))
        adv_mode = (m.group(3) or "").lower()
        hope, fear = _take_rolls(2, 12, pool)
        adv_roll = _take_rolls(1, 6, pool)[0] if adv_mode in {"adv", "dis"} else 0
        adv_delta = adv_roll if adv_mode == "adv" else (-adv_roll if adv_mode == "dis" else 0)
        total = hope + fear + mod + adv_delta
        if is_reaction:
            tag = "Critical" if hope == fear else "Regular"
        elif hope == fear:
            tag = "Critical"
        elif hope > fear:
            tag = "Hope"
        else:
            tag = "Fear"
        adv_txt = f" {'+' if adv_mode == 'adv' else '-'}1d6[{adv_roll}]" if adv_mode else ""
        prefix = "Reação · " if is_reaction else ""
        return {
            "mode": "daggerheart_react" if is_reaction else "daggerheart",
            "formula": text,
            "rolls": [hope, fear],
            "hope": hope,
            "fear": fear,
            "modifier": mod,
            "total": total,
            "tag": tag,
            "detail": f"{prefix}Esperança [{hope}] · Medo [{fear}]" + (f" {mod:+d}" if mod else "") + adv_txt,
        }

    if m := _COC_RE.match(text):
        target = int(m.group(1))
        bonus_dice = _parse_coc_bonus(m.group(2))
        val, candidates = _roll_coc_d100(bonus_dice, pool)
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

    if m := _MMRES_RE.match(text):
        mod = _parse_mod(m.group(1))
        dc = int(m.group(2)) if m.group(2) else 23
        die = _take_rolls(1, 20, pool)[0]
        total = die + mod
        diff = total - dc
        if die == 20 and diff < 0:
            diff += 5  # 20 natural melhora 1 grau em salvamentos
        if diff >= 0:
            tag, outcome = "Regular", "Sem efeito"
        elif diff >= -5:
            tag, outcome = "Fail", "+1 Lesão (1º Grau)"
        elif diff >= -10:
            tag, outcome = "Fail", "+1 Lesão + Tonto (2º Grau)"
        elif diff >= -15:
            tag, outcome = "Fail", "+1 Lesão + Abatido (3º Grau)"
        else:
            tag, outcome = "Fumble", "Incapacitado (4º Grau)"
        return {
            "mode": "mmres",
            "formula": text,
            "rolls": [die],
            "modifier": mod,
            "total": total,
            "tag": tag,
            "detail": f"1d20: [{die}] {mod:+d} vs CD {dc} → {outcome}",
        }

    if m := _STD_RE.match(text):
        count = int(m.group(1)) if m.group(1) else 1
        sides = int(m.group(2))
        mod = _parse_mod(m.group(3))
        flag = (m.group(4) or "").lower()
        dc = int(m.group(5)) if m.group(5) else None
        if count < 1 or count > 100 or sides < 2 or sides > 1000:
            raise ValueError("Quantidade (1-100) ou lados (2-1000) fora do limite.")

        if flag in {"adv", "dis"} and count == 1:
            rolls = _take_rolls(2, sides, pool)
            chosen = max(rolls) if flag == "adv" else min(rolls)
            total = chosen + mod
            roll_txt = f"2d{sides}({flag.upper()}): {rolls} → {chosen}"
        elif flag == "hero" and count == 1 and sides == 20:
            raw = _take_rolls(1, 20, pool)[0]
            chosen = raw + 10 if raw <= 10 else raw
            rolls = [raw]
            total = chosen + mod
            roll_txt = f"1d20(Heróico): [{raw}→{chosen}]"
        elif flag == "imp":
            rolls = _take_rolls(count, sides, pool)
            total = (count * sides) + sum(rolls) + mod
            chosen = rolls[0]
            roll_txt = f"Empalamento {count}d{sides}: Máx({count * sides}) + {rolls}"
        else:
            rolls = _take_rolls(count, sides, pool)
            chosen = rolls[0]
            total = sum(rolls) + mod
            roll_txt = f"{count}d{sides}: {rolls}"

        tag = None
        if count == 1 and sides == 20 and chosen == 20:
            tag = "Critical"
        elif count == 1 and sides == 20 and chosen == 1:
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
            "detail": roll_txt + (f" {mod:+d}" if mod else "") + dc_txt,
        }

    if _SUM_RE.match(text):  # dano composto, ex: 1d6+1d2+3
        total, rolls, parts = 0, [], []
        for sign, term in re.findall(r"([+-]?)\s*(\d*d\d+|\d+)", text, re.IGNORECASE):
            mult = -1 if sign == "-" else 1
            if "d" in term.lower():
                n_raw, s_raw = term.lower().split("d")
                count, sides = int(n_raw or 1), int(s_raw)
                if count < 1 or count > 100 or sides < 2 or sides > 1000:
                    raise ValueError("Quantidade (1-100) ou lados (2-1000) fora do limite.")
                r = _take_rolls(count, sides, pool)
                rolls += r
                total += mult * sum(r)
                parts.append(f"{sign or '+'}{count}d{sides}{r}")
            else:
                total += mult * int(term)
                parts.append(f"{sign or '+'}{term}")
        return {
            "mode": "standard",
            "formula": text,
            "rolls": rolls,
            "modifier": 0,
            "total": total,
            "tag": None,
            "detail": " ".join(parts).lstrip("+"),
        }

    raise ValueError(f"Expressão inválida: {expr!r}. Exemplos: 1d20+5, bh+2 gd 8, dh+2, coc 65")
