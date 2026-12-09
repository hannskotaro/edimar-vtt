import json
import sqlite3
import uuid
from pathlib import Path
from typing import Any

DB_PATH = Path(__file__).parent / "vtt.db"


def get_conn(db_path: Path = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db(db_path: Path = DB_PATH) -> None:
    conn = get_conn(db_path)
    with conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS systems (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                schema_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS entities (
                id TEXT PRIMARY KEY,
                system_id TEXT NOT NULL,
                name TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'pc',
                avatar TEXT NOT NULL DEFAULT '',
                data_json TEXT NOT NULL,
                FOREIGN KEY (system_id) REFERENCES systems(id)
            );
            CREATE TABLE IF NOT EXISTS scenes (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                background_url TEXT NOT NULL DEFAULT '',
                grid_size INTEGER NOT NULL DEFAULT 50,
                show_grid INTEGER NOT NULL DEFAULT 0,
                backdrop_mode INTEGER NOT NULL DEFAULT 1,
                paused INTEGER NOT NULL DEFAULT 0,
                tokens_json TEXT NOT NULL DEFAULT '[]',
                notes TEXT NOT NULL DEFAULT '',
                active INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS roll_logs (
                id TEXT PRIMARY KEY,
                actor TEXT NOT NULL,
                label TEXT NOT NULL DEFAULT '',
                visibility TEXT NOT NULL DEFAULT 'public',
                result_json TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            """
        )

    existing = conn.execute("SELECT COUNT(*) FROM systems").fetchone()[0]
    if existing == 0:
        _seed_defaults(conn)
    conn.close()


def _seed_defaults(conn: sqlite3.Connection) -> None:
    mm3e_schema = {
        "resources": [
            {"key": "pl", "label": "Nível de Poder (NP)", "maxKey": "pl_max"},
            {"key": "pp", "label": "Power Points", "maxKey": "pp_max"},
            {"key": "hp", "label": "Pontos Heróicos", "maxKey": "hp_max"},
            {"key": "injuries", "label": "Lesões", "maxKey": "injuries_max"},
        ],
        "tabs": [
            {
                "id": "combat",
                "label": "Atributos & Habilidades",
                "groups": [
                    {
                        "title": "Habilidades Principais",
                        "keys": ["Força", "Agilidade", "Luta", "Prontidão", "Vigor", "Destreza", "Intelecto", "Presença"],
                        "rollFormula": "1d20+{key}",
                    },
                    {
                        "title": "Defesas",
                        "keys": ["Esquiva", "Aparar", "Fortitude", "Resistência", "Vontade"],
                        "rollFormula": "1d20+{key}",
                    },
                    {
                        "title": "Perícias",
                        "keys": [
                            "Acrobacia", "Atletismo", "Combate Corpo-a-Corpo", "Combate à Distância",
                            "Enganação", "Especialidade", "Furtividade", "Intimidação",
                            "Intuição", "Investigação", "Percepção", "Persuasão",
                            "Prestidigitação", "Tecnologia", "Tratamento", "Veículos",
                        ],
                        "rollFormula": "1d20+{key}",
                    },
                ],
                "toggles": {
                    "title": "Condições & Manobras",
                    "options": [
                        "Identidade Secreta", "Ataque Poderoso", "Ataque Acurado",
                        "Ataque Defensivo", "Ataque Imprudente",
                        "Abalado", "Atordoado", "Caído", "Desprevenido", "Ferido", "Tonto",
                    ],
                },
                "actions": [
                    {"label": "Iniciativa", "formula": "1d20+{Agilidade}"},
                    {"label": "Desarmado", "formula": "1d20+{Luta}"},
                    {"label": "Arremesso", "formula": "1d20+{Destreza}"},
                ],
            },
            {
                "id": "powers",
                "label": "Poderes, Vantagens & Equip.",
                "listKey": "powers",
                "categories": ["Poder", "Vantagem", "Equipamento"],
            },
            {
                "id": "info",
                "label": "Informações",
                "fields": [
                    {"key": "identidade", "label": "Identidade Secreta / Civil"},
                    {"key": "afiliacao", "label": "Afiliação / Equipe"},
                    {"key": "base", "label": "Base de Operações"},
                    {"key": "velocidade", "label": "Deslocamento (m/rodada | km/h)"},
                    {"key": "aparencia", "label": "Idade / Altura / Peso / Olhos"},
                    {"key": "motivacao", "label": "Motivações & Complicações", "multiline": True},
                    {"key": "antecedente", "label": "Antecedente & Descrição", "multiline": True},
                ],
            },
        ],
        "attributes": [],
        "actions": [],
    }
    dh_schema = {
        "attributes": ["agility", "strength", "finesse", "instinct", "presence", "knowledge"],
        "resources": [
            {"key": "hp", "label": "HP", "maxKey": "hp_max"},
            {"key": "stress", "label": "Stress", "maxKey": "stress_max"},
            {"key": "hope", "label": "Hope", "maxKey": "hope_max"},
        ],
        "actions": [
            {"label": "Duality Roll (Agility)", "formula": "dh+{agility}"},
            {"label": "Duality Roll (Strength)", "formula": "dh+{strength}"},
            {"label": "Duality Roll (Finesse)", "formula": "dh+{finesse}"},
            {"label": "Duality Roll (Instinct)", "formula": "dh+{instinct}"},
            {"label": "Duality Roll (Presence)", "formula": "dh+{presence}"},
            {"label": "Duality Roll (Knowledge)", "formula": "dh+{knowledge}"},
            {"label": "Attack Damage", "formula": "1d8+{strength}"},
        ],
    }
    coc_schema = {
        "attributes": ["STR", "CON", "DEX", "POW", "INT", "Spot Hidden", "Library Use", "Brawl"],
        "resources": [
            {"key": "hp", "label": "HP", "maxKey": "hp_max"},
            {"key": "sanity", "label": "Sanity", "maxKey": "sanity_max"},
            {"key": "luck", "label": "Luck", "maxKey": "luck_max"},
        ],
        "actions": [
            {"label": "Spot Hidden", "formula": "coc {Spot Hidden}"},
            {"label": "Library Use", "formula": "coc {Library Use}"},
            {"label": "Sanity Check", "formula": "coc {sanity}"},
            {"label": "Brawl", "formula": "coc {Brawl}"},
            {"label": "Unarmed Damage", "formula": "1d3"},
        ],
    }

    with conn:
        conn.execute(
            "INSERT INTO systems (id, name, schema_json) VALUES (?, ?, ?)",
            ("mm3e", "Mutants & Masterminds 3E", json.dumps(mm3e_schema)),
        )
        conn.execute(
            "INSERT INTO systems (id, name, schema_json) VALUES (?, ?, ?)",
            ("daggerheart", "Daggerheart", json.dumps(dh_schema)),
        )
        conn.execute(
            "INSERT INTO systems (id, name, schema_json) VALUES (?, ?, ?)",
            ("coc7e", "Call of Cthulhu 7e", json.dumps(coc_schema)),
        )

        conn.execute(
            "INSERT INTO entities (id, system_id, name, role, avatar, data_json) VALUES (?, ?, ?, ?, ?, ?)",
            (
                "pc-masaru",
                "mm3e",
                "Masaru (Kamen Rider Crimson)",
                "pc",
                "",
                json.dumps(
                    {
                        "attributes": {
                            "Força": 4, "Agilidade": 6, "Luta": 8, "Prontidão": 4,
                            "Vigor": 5, "Destreza": 4, "Intelecto": 2, "Presença": 3,
                            "Esquiva": 8, "Aparar": 8, "Fortitude": 7, "Resistência": 9, "Vontade": 7,
                            "Acrobacia": 8, "Atletismo": 6, "Combate Corpo-a-Corpo": 10,
                            "Combate à Distância": 4, "Enganação": 2, "Especialidade": 4,
                            "Furtividade": 6, "Intimidação": 5, "Intuição": 4,
                            "Investigação": 3, "Percepção": 6, "Persuasão": 3,
                            "Prestidigitação": 2, "Tecnologia": 3, "Tratamento": 1, "Veículos": 6,
                        },
                        "resources": {
                            "pl": 8, "pl_max": 8,
                            "pp": 120, "pp_max": 120,
                            "hp": 1, "hp_max": 5,
                            "injuries": 0, "injuries_max": 10,
                        },
                        "toggles": {"Identidade Secreta": True},
                        "fields": {
                            "identidade": "Masaru Takahashi (Estudante / Mecânico)",
                            "afiliacao": "Independente",
                            "base": "Oficina Subterrânea",
                            "velocidade": "Grad. 3 · 60m/rodada · 30 km/h",
                            "aparencia": "19 anos · 1,76m · 68kg · Olhos castanhos",
                            "motivacao": "Motivação: Fazer o Bem / Proteger Inocentes.\nComplicação: Identidade Secreta e Código de Honra.",
                            "antecedente": "Despertou o Cinturão Carmesim após um incidente no laboratório de energia.",
                        },
                        "powers": [
                            {
                                "id": "pwr-1",
                                "name": "Chute Rider",
                                "category": "Poder",
                                "active": True,
                                "rank": 8,
                                "cost": 16,
                                "action": "Padrão",
                                "range": "Perto",
                                "duration": "Instantâneo",
                                "extras": "Crítico Aprimorado (19-20), Penetrante",
                                "flaws": "Cansativo",
                                "formula": "1d20+{Combate Corpo-a-Corpo}",
                                "description": "Golpe aéreo concentrado com energia carmesim.",
                            },
                            {
                                "id": "pwr-2",
                                "name": "Armadura Carmesim",
                                "category": "Poder",
                                "active": True,
                                "rank": 4,
                                "cost": 8,
                                "action": "Livre",
                                "range": "Pessoal",
                                "duration": "Sustentado",
                                "extras": "Impenetrável",
                                "flaws": "Ativação (Movimento)",
                                "formula": "1d20+{Resistência}",
                                "description": "Proteção +4 em Resistência.",
                            },
                            {
                                "id": "adv-1",
                                "name": "Iniciativa Aprimorada",
                                "category": "Vantagem",
                                "active": True,
                                "rank": 1,
                                "cost": 1,
                                "action": "-",
                                "range": "-",
                                "duration": "Permanente",
                                "extras": "",
                                "flaws": "",
                                "formula": "1d20+{Agilidade}+4",
                                "description": "+4 em testes de Iniciativa.",
                            },
                            {
                                "id": "eq-1",
                                "name": "Moto Carmesim",
                                "category": "Equipamento",
                                "active": True,
                                "rank": 1,
                                "cost": 5,
                                "action": "Movimento",
                                "range": "-",
                                "duration": "-",
                                "extras": "Velocidade 6",
                                "flaws": "",
                                "formula": "1d20+{Veículos}",
                                "description": "Veículo de perseguição tática.",
                            },
                        ],
                        "notes": "Sessão Blacksad: investigar o armazém do cais.",
                    }
                ),
            ),
        )
        conn.execute(
            "INSERT INTO entities (id, system_id, name, role, avatar, data_json) VALUES (?, ?, ?, ?, ?, ?)",
            (
                "pc-lyra",
                "daggerheart",
                "Lyra (Ranger)",
                "pc",
                "",
                json.dumps(
                    {
                        "attributes": {"agility": 2, "strength": 1, "finesse": 1, "instinct": 2, "presence": 0, "knowledge": -1},
                        "resources": {"hp": 6, "hp_max": 6, "stress": 1, "stress_max": 6, "hope": 2, "hope_max": 6},
                        "notes": "Arco longo + companheiro lobo.",
                    }
                ),
            ),
        )
        conn.execute(
            "INSERT INTO entities (id, system_id, name, role, avatar, data_json) VALUES (?, ?, ?, ?, ?, ?)",
            (
                "pc-moreau",
                "coc7e",
                "Dr. Moreau",
                "pc",
                "",
                json.dumps(
                    {
                        "attributes": {"STR": 45, "CON": 55, "DEX": 60, "POW": 70, "INT": 80, "Spot Hidden": 65, "Library Use": 75, "Brawl": 40},
                        "resources": {"hp": 11, "hp_max": 11, "sanity": 68, "sanity_max": 70, "luck": 55, "luck_max": 99},
                        "notes": "Pista: diário rasgado no porão.",
                    }
                ),
            ),
        )

        conn.execute(
            "INSERT INTO scenes (id, name, background_url, grid_size, show_grid, backdrop_mode, paused, tokens_json, notes, active) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "scene-1",
                "Blacksad — Rua Nebulosa (Backdrop)",
                "",
                50,
                0,
                1,
                0,
                json.dumps([]),
                "Cena estilo Teatro da Mente. Suba uma ilustração na aba Cenas ou adicione tokens se precisar.",
                1,
            ),
        )


def fetch_state(conn: sqlite3.Connection) -> dict[str, Any]:
    systems = [
        {"id": r["id"], "name": r["name"], "schema": json.loads(r["schema_json"])}
        for r in conn.execute("SELECT * FROM systems").fetchall()
    ]
    entities = [
        {
            "id": r["id"],
            "system_id": r["system_id"],
            "name": r["name"],
            "role": r["role"],
            "avatar": r["avatar"],
            "data": json.loads(r["data_json"]),
        }
        for r in conn.execute("SELECT * FROM entities").fetchall()
    ]
    scenes = [
        {
            "id": r["id"],
            "name": r["name"],
            "background_url": r["background_url"],
            "grid_size": r["grid_size"],
            "show_grid": bool(r["show_grid"]),
            "backdrop_mode": bool(r["backdrop_mode"]),
            "paused": bool(r["paused"]),
            "tokens": json.loads(r["tokens_json"]),
            "notes": r["notes"],
            "active": bool(r["active"]),
        }
        for r in conn.execute("SELECT * FROM scenes").fetchall()
    ]
    logs = [
        {
            "id": r["id"],
            "actor": r["actor"],
            "label": r["label"],
            "visibility": r["visibility"],
            "result": json.loads(r["result_json"]),
            "created_at": r["created_at"],
        }
        for r in conn.execute("SELECT * FROM roll_logs ORDER BY created_at DESC LIMIT 50").fetchall()
    ]
    logs.reverse()
    return {"systems": systems, "entities": entities, "scenes": scenes, "roll_logs": logs}
