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
                fog_json TEXT NOT NULL DEFAULT 'null',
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
            CREATE TABLE IF NOT EXISTS trackers (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS compendium_items (
                id TEXT PRIMARY KEY,
                system_id TEXT NOT NULL,
                category TEXT NOT NULL,
                name TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT '',
                data_json TEXT NOT NULL DEFAULT '{}',
                source TEXT NOT NULL DEFAULT 'builtin'
            );
            """
        )

    with conn:
        conn.execute("BEGIN IMMEDIATE")
        scene_columns = {column["name"] for column in conn.execute("PRAGMA table_info(scenes)")}
        if "fog_json" not in scene_columns:
            conn.execute("ALTER TABLE scenes ADD COLUMN fog_json TEXT NOT NULL DEFAULT 'null'")
        conn.execute("INSERT OR IGNORE INTO trackers (key, value_json) VALUES ('fear_pool', '3')")
        conn.execute("INSERT OR IGNORE INTO trackers (key, value_json) VALUES ('countdowns', '[]')")
        conn.execute("INSERT OR IGNORE INTO trackers (key, value_json) VALUES ('active_system', 'null')")
        conn.execute(
            "INSERT OR IGNORE INTO trackers (key, value_json) VALUES ('combat', ?)",
            (json.dumps({"active": False, "round": 1, "turn_index": 0, "entries": []}),),
        )
        conn.execute(
            "INSERT OR IGNORE INTO trackers (key, value_json) VALUES ('audio', ?)",
            (json.dumps({"tracks": [], "current": {"url": "", "title": "", "playing": False, "loop": True, "volume": 0.5, "started_at": None, "offset": 0.0}}),),
        )

    existing = conn.execute("SELECT COUNT(*) FROM systems").fetchone()[0]
    _sync_default_systems(conn)
    _sync_compendiums(conn)
    if existing == 0:
        _seed_defaults(conn)
    conn.close()


def _sync_compendiums(conn: sqlite3.Connection) -> None:
    comp_dir = Path(__file__).parent / "compendiums"
    if not comp_dir.exists():
        return
    builtin_ids: list[str] = []
    with conn:
        for path in sorted(comp_dir.glob("*.json")):
            items = json.loads(path.read_text(encoding="utf-8"))
            for item in items:
                builtin_ids.append(item["id"])
                conn.execute(
                    "INSERT INTO compendium_items (id, system_id, category, name, summary, data_json, source) "
                    "VALUES (?, ?, ?, ?, ?, ?, 'builtin') "
                    "ON CONFLICT(id) DO UPDATE SET "
                    "system_id=excluded.system_id, category=excluded.category, name=excluded.name, "
                    "summary=excluded.summary, data_json=excluded.data_json "
                    "WHERE compendium_items.source = 'builtin'",
                    (
                        item["id"],
                        item["system_id"],
                        item["category"],
                        item["name"],
                        item.get("summary", ""),
                        json.dumps(item.get("data", {})),
                    ),
                )
        if builtin_ids:
            placeholders = ",".join("?" for _ in builtin_ids)
            conn.execute(
                f"DELETE FROM compendium_items WHERE source = 'builtin' AND id NOT IN ({placeholders})",
                builtin_ids,
            )


def _bloodhound_schemas() -> tuple[dict[str, Any], dict[str, Any]]:
    bh_schema = {
        "resources": [
            {"key": "hp", "label": "Pontos de Vida (PV)", "maxKey": "hp_max"},
            {"key": "sc", "label": "Sanidade Contato (SC)", "maxKey": "sc_max"},
            {"key": "st", "label": "Sanidade Total (ST)", "maxKey": "st_max"},
            {"key": "pa", "label": "Pontos de Ação (PA)", "maxKey": "pa_max"},
            {"key": "pi", "label": "Instinto (PI) / SI", "maxKey": "pi_max"},
        ],
        "tabs": [
            {
                "id": "skills",
                "label": "Atributos & Perícias",
                "groups": [
                    {
                        "title": "Atributos (Valor 0–8)",
                        "keys": ["FOR", "AGI", "VIG", "INT", "SAN"],
                        "rollFormula": "bh+{mod_key}{zero_key}",
                    },
                    {
                        "title": "Defesas & Combate",
                        "keys": ["MP", "AA", "TR", "RN", "Nível", "EXP", "Deslocamento (m)"],
                    },
                    {
                        "title": "Perícias · Força (Bônus +1..+6)",
                        "keys": ["Atletismo", "Combate", "Intimidação", "Presença", "Tenacidade"],
                        "rollFormula": "bh+{key}+{mod:FOR}{zero:FOR}",
                    },
                    {
                        "title": "Perícias · Agilidade",
                        "keys": ["Acrobacia", "Furtividade", "Pontaria", "Reflexos", "Prestidigitação*"],
                        "rollFormula": "bh+{key}+{mod:AGI}{zero:AGI}",
                    },
                    {
                        "title": "Perícias · Vigor",
                        "keys": ["Fortitude", "Sobrevivência*", "Resistência Oculta", "Postura*", "Impulso"],
                        "rollFormula": "bh+{key}+{mod:VIG}{zero:VIG}",
                    },
                    {
                        "title": "Perícias · Intelecto",
                        "keys": ["Ciência*", "Diplomacia", "Percepção", "Medicina*", "História"],
                        "rollFormula": "bh+{key}+{mod:INT}{zero:INT}",
                    },
                    {
                        "title": "Perícias · Sanidade",
                        "keys": ["Runomância*", "Religião", "Vontade", "Instinto", "Investigação"],
                        "rollFormula": "bh+{key}+{mod:SAN}{zero:SAN}",
                    },
                ],
                "toggles": {
                    "title": "Condições Ativas",
                    "options": [
                        "Machucado", "Morrendo", "Perturbação", "Loucura", "Sobrepeso",
                        "Surpresa", "Sangramento Leve", "Hemorragia", "Envenenamento Leve",
                        "Envenenamento Grave", "Caído", "Inconsciente", "Exausto I",
                        "Exausto II", "Exausto III", "Atordoado", "Paralisia", "Incendiado",
                        "Intoxicado", "Bem Descansado",
                    ],
                },
                "actions": [
                    {"label": "Ataque Corpo a Corpo", "formula": "bh+{Combate}+{mod:FOR}{zero:FOR}"},
                    {"label": "Ataque à Distância", "formula": "bh+{Pontaria}+{mod:AGI}{zero:AGI}"},
                    {"label": "Uso Rúnico (SC)", "formula": "bh+{Runomância*}+{mod:SAN}{zero:SAN}"},
                    {"label": "Combate c/ Vantagem", "formula": "bh+{Combate}+{mod:FOR} adv"},
                    {"label": "Combate c/ Desvantagem", "formula": "bh+{Combate}+{mod:FOR} dis"},
                    {"label": "Teste de Morte (0 PV)", "formula": "1d6"},
                    {"label": "Empate Iniciativa (d2)", "formula": "1d2"},
                ],
            },
            {
                "id": "gear",
                "label": "Armas, Runas & Inventário",
                "listKey": "powers",
                "categories": ["Arma", "Armadura / Escudo", "Runa", "Kit / Consumível", "Habilidade"],
            },
            {
                "id": "identity",
                "label": "Identidade & Economia",
                "fields": [
                    {"key": "especie_rn", "label": "Espécie & Resistência Natural (RN)"},
                    {"key": "classe_prof_spec", "label": "Classe / Profissão / Especialização"},
                    {"key": "origem_idiomas", "label": "Origem & Idiomas"},
                    {"key": "dv_info", "label": "Dado de Vida (DV) & Cura"},
                    {"key": "armadura_mp_rule", "label": "Categoria de Armadura & Regra de MP"},
                    {"key": "carga_mochila", "label": "Carga (Espaços Usados / Máx FOR+VIG)"},
                    {"key": "cunhagem", "label": "Cunhagem (Td / Tp / Tc / Tk)"},
                    {"key": "tracos_habilidades", "label": "Traços Ancestrais & Habilidades de Classe", "multiline": True},
                    {"key": "cicatrizes_anotacoes", "label": "Cicatrizes, Corrupção & Anotações", "multiline": True},
                ],
            },
        ],
        "attributes": [],
        "actions": [],
    }
    bh_adv_schema = {
        "resources": [
            {"key": "hp", "label": "Pontos de Vida (PV)", "maxKey": "hp_max"},
            {"key": "sc", "label": "Sanidade Contato (SC)", "maxKey": "sc_max"},
            {"key": "pa", "label": "Pontos de Ação (PA)", "maxKey": "pa_max"},
        ],
        "tabs": [
            {
                "id": "eco",
                "label": "Eco / Criatura (2d6)",
                "groups": [
                    {
                        "title": "Bloco de Combate",
                        "keys": ["AA", "MP", "TR", "Nível", "EXP"],
                    },
                    {
                        "title": "Atributos (Valor 0–8)",
                        "keys": ["FOR", "AGI", "VIG", "INT", "SAN"],
                        "rollFormula": "bh+{mod_key}{zero_key}",
                    },
                    {
                        "title": "Perícias Relevantes",
                        "keys": ["Combate", "Pontaria", "Runomância*", "Furtividade", "Percepção", "Vontade", "Resistência Oculta", "Fortitude"],
                        "rollFormula": "bh+{key}",
                    },
                ],
                "toggles": {
                    "title": "Tipo & Condições",
                    "options": ["Flagelo", "Eco", "Ferais", "Notívago", "Frenesi", "Machucado", "Caído", "Atordoado", "Envenenado", "Morrendo"],
                },
                "actions": [
                    {"label": "Ataque Principal", "formula": "bh+{Combate}+{mod:FOR}{zero:FOR}"},
                    {"label": "Ataque c/ Vantagem", "formula": "bh+{Combate}+{mod:FOR} adv"},
                    {"label": "Ataque c/ Desvantagem", "formula": "bh+{Combate}+{mod:FOR} dis"},
                    {"label": "Teste de Morte (0 PV)", "formula": "1d6"},
                ],
            },
            {
                "id": "attacks",
                "label": "Ataques, Habilidades & Loot",
                "listKey": "powers",
                "categories": ["Ataque", "Habilidade", "Runa", "Fraqueza / Loot"],
            },
            {
                "id": "lore",
                "label": "Lore & Tática",
                "fields": [
                    {"key": "categoria_especie", "label": "Categoria / Espécie"},
                    {"key": "fraquezas_tekar", "label": "Resistências & Fraquezas (Tékar / Óleos)", "multiline": True},
                    {"key": "notas_taticas", "label": "Tática & Interpretação", "multiline": True},
                ],
            },
        ],
        "attributes": [],
        "actions": [],
    }
    return bh_schema, bh_adv_schema


def _default_systems() -> list[tuple[str, str, dict[str, Any]]]:
    bh_schema, bh_adv_schema = _bloodhound_schemas()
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
                        "Identidade Secreta", "Capanga (Minion)",
                        "Ataque Poderoso", "Ataque Acurado", "Ataque Defensivo", "Ataque Imprudente",
                        "Vulnerável", "Indefeso", "Prejudicado (-2)", "Desabilitado (-5)",
                        "Impedido", "Imóvel", "Abatido", "Tonto", "Atordoado", "Incapacitado",
                        "Fatigado", "Exausto", "Caído", "Agarrado",
                    ],
                },
                "actions": [
                    {"label": "Iniciativa", "formula": "1d20+{Agilidade}"},
                    {"label": "Salvamento Dano (CD 23)", "formula": "mmres {Resistência}-{injuries} cd 23"},
                    {"label": "Reroll Heróico (Luta)", "formula": "1d20+{Luta} hero"},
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
                    {"key": "auditoria_np", "label": "Orçamento PP & Auditoria (2×NP)"},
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
        "resources": [
            {"key": "hp", "label": "Pontos de Vida (PV)", "maxKey": "hp_max"},
            {"key": "stress", "label": "Fadiga (Stress)", "maxKey": "stress_max"},
            {"key": "armor", "label": "Armadura", "maxKey": "armor_max"},
            {"key": "hope", "label": "Esperança (Hope)", "maxKey": "hope_max"},
        ],
        "tabs": [
            {
                "id": "traits",
                "label": "Atributos & Combate",
                "groups": [
                    {
                        "title": "Atributos (Dados de Dualidade)",
                        "keys": ["Agilidade", "Força", "Acuidade", "Instinto", "Presença", "Conhecimento"],
                        "rollFormula": "dh+{key}",
                    },
                    {
                        "title": "Combate & Nível",
                        "keys": ["Evasão", "Proficiência", "Nível"],
                    },
                ],
                "toggles": {
                    "title": "Condições",
                    "options": ["Vulnerável", "Restringido", "Escondido"],
                },
                "actions": [
                    {"label": "Reação (Agilidade)", "formula": "dhr+{Agilidade}"},
                    {"label": "Dualidade (Agilidade + Vantagem)", "formula": "dh+{Agilidade} adv"},
                    {"label": "Dualidade (Agilidade + Desvantagem)", "formula": "dh+{Agilidade} dis"},
                    {"label": "Dano Arma Principal", "formula": "1d8+3"},
                ],
            },
            {
                "id": "cards",
                "label": "Domínios, Armas & Exp.",
                "listKey": "powers",
                "categories": ["Carta (Mão)", "Carta (Reserva)", "Experiência", "Equipamento"],
            },
            {
                "id": "origin",
                "label": "Origem & Vínculos",
                "fields": [
                    {"key": "classe", "label": "Classe / Subclasse"},
                    {"key": "ancestralidade", "label": "Ancestralidade / Comunidade"},
                    {"key": "limiares", "label": "Limiares de Dano (Maior / Grave)"},
                    {"key": "ouro", "label": "Ouro (Punhados / Bolsas / Baús)"},
                    {"key": "vinculos", "label": "Origem & Vínculos", "multiline": True},
                ],
            },
        ],
        "attributes": [],
        "actions": [],
    }
    coc_schema = {
        "resources": [
            {"key": "hp", "label": "Pontos de Vida (PV)", "maxKey": "hp_max"},
            {"key": "sanity", "label": "Sanidade (SAN)", "maxKey": "sanity_max"},
            {"key": "mp", "label": "Pontos de Magia (PM)", "maxKey": "mp_max"},
            {"key": "luck", "label": "Sorte", "maxKey": "luck_max"},
        ],
        "tabs": [
            {
                "id": "skills",
                "label": "Atributos & Perícias",
                "groups": [
                    {
                        "title": "Atributos Principais",
                        "keys": ["FOR", "CON", "TAM", "DES", "APA", "INT", "POD", "EDU"],
                        "rollFormula": "coc {key}",
                    },
                    {
                        "title": "Derivados",
                        "keys": ["DX", "Corpo"],
                    },
                    {
                        "title": "Investigação & Sociais",
                        "keys": [
                            "Encontrar", "Escutar", "Usar Bibliotecas", "Psicologia",
                            "Persuasão", "Charme", "Intimidação", "Lábia",
                            "História", "Ocultismo", "Antropologia", "Arqueologia",
                            "Avaliação", "Contabilidade", "Direito", "Mythos de Cthulhu", "Nível de Crédito",
                        ],
                        "rollFormula": "coc {key}",
                    },
                    {
                        "title": "Combate, Físicas & Técnicas",
                        "keys": [
                            "Esquivar", "Lutar (Briga)", "Armas de Fogo (Pistolas)", "Armas de Fogo (Rifles)",
                            "Arremessar", "Furtividade", "Primeiros Socorros", "Medicina", "Psicanálise",
                            "Dirigir Automóveis", "Chaveiro", "Consertos Elétricos", "Consertos Mecânicos",
                            "Disfarce", "Escalar", "Natação", "Saltar", "Navegação", "Rastrear",
                            "Mundo Natural", "Sobrevivência", "Língua (Nativa)", "Língua (Outra)",
                            "Arte e Ofício", "Ciência", "Pilotar", "Prestidigitação",
                            "Cavalgar", "Mergulho", "Operar Maquinário Pesado", "Eletrônica", "Usar Computadores",
                        ],
                        "rollFormula": "coc {key}",
                    },
                ],
                "toggles": {
                    "title": "Estados & Insanidade",
                    "options": [
                        "Ferimento Grave", "Morrendo", "Inconsciente",
                        "Insanidade Temporária", "Insanidade Indefinida", "Insanidade Latente",
                    ],
                },
                "actions": [
                    {"label": "Teste de Sanidade", "formula": "coc {sanity}"},
                    {"label": "Teste de Sorte", "formula": "coc {luck}"},
                    {"label": "Teste de Ideia (INT)", "formula": "coc {INT}"},
                    {"label": "Teste de Saber (EDU)", "formula": "coc {EDU}"},
                ],
            },
            {
                "id": "gear",
                "label": "Armas, Itens & Tomos",
                "listKey": "powers",
                "categories": ["Arma", "Equipamento", "Tomo / Feitiço"],
            },
            {
                "id": "background",
                "label": "Antecedentes & Pessoas",
                "fields": [
                    {"key": "ocupacao", "label": "Ocupação & Idade"},
                    {"key": "derivados", "label": "MOV / Corpo / Dano Extra (DX)"},
                    {"key": "financas", "label": "Nível de Crédito / Dinheiro / Patrimônio"},
                    {"key": "conexao", "label": "Conexão-Chave (*)"},
                    {"key": "descricao", "label": "Descrição Pessoal", "multiline": True},
                    {"key": "ideologia", "label": "Ideologia / Crenças", "multiline": True},
                    {"key": "pessoas", "label": "Pessoas Significativas & Locais Importantes", "multiline": True},
                    {"key": "pertences", "label": "Pertences Queridos", "multiline": True},
                    {"key": "fobias", "label": "Ferimentos, Cicatrizes, Fobias & Manias", "multiline": True},
                ],
            },
        ],
        "attributes": [],
        "actions": [],
    }

    dh_adv_schema = {
        "resources": [
            {"key": "hp", "label": "Pontos de Vida (PV)", "maxKey": "hp_max"},
            {"key": "stress", "label": "Fadiga (Stress)", "maxKey": "stress_max"},
        ],
        "tabs": [
            {
                "id": "adv",
                "label": "Adversário (1d20)",
                "groups": [
                    {
                        "title": "Estatísticas de Combate",
                        "keys": ["Patamar", "Dificuldade", "Limiar Maior", "Limiar Grave", "Ataque"],
                    },
                ],
                "toggles": {
                    "title": "Condições & Tipo",
                    "options": ["Lacaio", "Horda", "Solo", "Vulnerável", "Restringido", "Escondido"],
                },
                "actions": [
                    {"label": "Ataque (1d20)", "formula": "1d20+{Ataque}"},
                    {"label": "Ataque c/ Vantagem", "formula": "1d20+{Ataque} adv"},
                    {"label": "Ataque c/ Desvantagem", "formula": "1d20+{Ataque} dis"},
                    {"label": "Reação (1d20)", "formula": "1d20"},
                ],
            },
            {
                "id": "features",
                "label": "Ataques, Medo & Passivas",
                "listKey": "powers",
                "categories": ["Ação", "Medo", "Passiva", "Reação"],
            },
        ],
        "attributes": [],
        "actions": [],
    }

    return [
        ("mm3e", "Mutants & Masterminds 3E", mm3e_schema),
        ("daggerheart", "Daggerheart", dh_schema),
        ("daggerheart_adv", "Daggerheart (Adversário)", dh_adv_schema),
        ("coc7e", "Call of Cthulhu 7e", coc_schema),
        ("bloodhound", "Bloodhound RPG", bh_schema),
        ("bloodhound_adv", "Bloodhound (Eco / Inimigo)", bh_adv_schema),
    ]


def _sync_default_systems(conn: sqlite3.Connection) -> None:
    with conn:
        for sys_id, name, schema in _default_systems():
            conn.execute(
                "INSERT INTO systems (id, name, schema_json) VALUES (?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET name=excluded.name, schema_json=excluded.schema_json",
                (sys_id, name, json.dumps(schema)),
            )


def _seed_defaults(conn: sqlite3.Connection) -> None:
    with conn:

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
                            "Esquiva": 7, "Aparar": 7, "Fortitude": 7, "Resistência": 9, "Vontade": 9,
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
                            "auditoria_np": "NP 8 (Limite 16) · Esquiva+Res 17 | Aparar+Res 17 | Fort+Von 14 · 120 PP",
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
                        "attributes": {
                            "Agilidade": 2, "Força": 1, "Acuidade": 1,
                            "Instinto": 2, "Presença": 0, "Conhecimento": -1,
                            "Evasão": 12, "Proficiência": 1, "Nível": 1,
                        },
                        "resources": {
                            "hp": 6, "hp_max": 6,
                            "stress": 1, "stress_max": 6,
                            "armor": 2, "armor_max": 3,
                            "hope": 2, "hope_max": 6,
                        },
                        "toggles": {},
                        "fields": {
                            "classe": "Patrulheiro (Ranger) — Companheiro Lobo",
                            "ancestralidade": "Elfo / Selvagem (Wildborne)",
                            "limiares": "Maior 7 / Grave 14",
                            "ouro": "1 punhado",
                            "vinculos": "Cresceu nas florestas antigas protegendo rotas perdidas.",
                        },
                        "powers": [
                            {
                                "id": "dh-wpn-1",
                                "name": "Arco Longo",
                                "category": "Equipamento",
                                "active": True,
                                "rank": 1,
                                "cost": 0,
                                "action": "Agilidade",
                                "range": "Distante",
                                "duration": "-",
                                "extras": "Físico 1d8+3",
                                "flaws": "Duas Mãos",
                                "formula": "dh+{Agilidade}",
                                "damage_formula": "1d8+3",
                                "description": "Ataque à distância com Arco Longo.",
                            },
                            {
                                "id": "dh-exp-1",
                                "name": "Rastreadora da Floresta (+2)",
                                "category": "Experiência",
                                "active": True,
                                "rank": 2,
                                "cost": 1,
                                "action": "1 Esperança",
                                "range": "-",
                                "duration": "Cena",
                                "extras": "+2 no teste",
                                "flaws": "",
                                "formula": "dh+{Instinto}+2",
                                "description": "Gaste 1 Esperança para somar +2.",
                            },
                            {
                                "id": "dh-card-1",
                                "name": "Chuva de Flechas (Sabedoria)",
                                "category": "Carta (Mão)",
                                "active": True,
                                "rank": 1,
                                "cost": 1,
                                "action": "1 Esperança",
                                "range": "Distante",
                                "duration": "Instantâneo",
                                "extras": "Área",
                                "flaws": "",
                                "formula": "dh+{Agilidade}",
                                "description": "Domínio Ossos / Sabedoria Nível 1.",
                            },
                        ],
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
                        "attributes": {
                            "FOR": 45, "CON": 55, "TAM": 60, "DES": 60, "APA": 50, "INT": 80, "POD": 70, "EDU": 85,
                            "DX": 0, "Corpo": 0,
                            "Antropologia": 1, "Armas de Fogo (Pistolas)": 45, "Armas de Fogo (Rifles)": 25,
                            "Arqueologia": 1, "Arremessar": 20, "Arte e Ofício": 5, "Avaliação": 5,
                            "Cavalgar": 5, "Charme": 15, "Chaveiro": 1, "Ciência": 60,
                            "Consertos Elétricos": 10, "Consertos Mecânicos": 10, "Contabilidade": 5,
                            "Direito": 5, "Dirigir Automóveis": 30, "Disfarce": 5, "Eletrônica": 1,
                            "Encontrar": 65, "Escalar": 20, "Escutar": 45, "Esquivar": 30,
                            "Furtividade": 20, "História": 35, "Intimidação": 15, "Lábia": 25,
                            "Língua (Nativa)": 85, "Língua (Outra)": 35, "Lutar (Briga)": 40,
                            "Medicina": 70, "Mergulho": 1, "Mundo Natural": 10, "Mythos de Cthulhu": 5,
                            "Natação": 20, "Navegação": 10, "Nível de Crédito": 45, "Ocultismo": 40,
                            "Operar Maquinário Pesado": 1, "Persuasão": 50, "Pilotar": 1,
                            "Prestidigitação": 10, "Primeiros Socorros": 60, "Psicanálise": 45,
                            "Psicologia": 55, "Rastrear": 10, "Saltar": 20, "Sobrevivência": 10,
                            "Usar Bibliotecas": 75, "Usar Computadores": 5,
                        },
                        "resources": {
                            "hp": 11, "hp_max": 11,
                            "sanity": 68, "sanity_max": 94,
                            "mp": 14, "mp_max": 14,
                            "luck": 55, "luck_max": 99,
                        },
                        "toggles": {},
                        "fields": {
                            "ocupacao": "Médico / Pesquisador · 38 anos",
                            "derivados": "MOV 8 · Corpo 0 · DX 0",
                            "financas": "NC 45 (Classe Média) · $225 em mãos",
                            "conexao": "Hospital St. Mary (local de pesquisa e abrigo)",
                            "descricao": "Óculos redondos, jaleco surrado sob sobretudo escuro.",
                            "ideologia": "A ciência explica tudo — mesmo o que parece sobrenatural.",
                            "pessoas": "Dra. Elena Vance (colega desaparecida)",
                            "pertences": "Maleta médica de couro com bisturis e morfina.",
                            "fobias": "Pesadelos recorrentes com o cais.",
                        },
                        "powers": [
                            {
                                "id": "coc-gun-1",
                                "name": "Revólver .38",
                                "category": "Arma",
                                "active": True,
                                "rank": 1,
                                "cost": 0,
                                "action": "1 (3)",
                                "range": "15m",
                                "duration": "6 balas",
                                "extras": "Dano 1d10",
                                "flaws": "",
                                "formula": "coc {Armas de Fogo (Pistolas)}",
                                "damage_formula": "1d10",
                                "description": "Dano 1d10, Alcance 15m, Defeito 100.",
                            },
                            {
                                "id": "coc-tomo-1",
                                "name": "Diário Rasgado do Porão",
                                "category": "Tomo / Feitiço",
                                "active": True,
                                "rank": 1,
                                "cost": 0,
                                "action": "-",
                                "range": "-",
                                "duration": "-",
                                "extras": "Mythos +2%",
                                "flaws": "Perda SAN 1/1d4",
                                "formula": "coc {Usar Bibliotecas}",
                                "description": "Anotações em latim sobre o farol antigo.",
                            },
                        ],
                        "notes": "Pista: diário rasgado no porão.",
                    }
                ),
            ),
        )

        conn.execute(
            "INSERT INTO entities (id, system_id, name, role, avatar, data_json) VALUES (?, ?, ?, ?, ?, ?)",
            (
                "pc-vesper",
                "bloodhound",
                "Vesper (Caçador Felídeo)",
                "pc",
                "",
                json.dumps(
                    {
                        "attributes": {
                            "FOR": 1, "AGI": 3, "VIG": 1, "INT": 2, "SAN": 1,
                            "MP": 11, "AA": 5, "TR": 10, "RN": 3, "Nível": 1, "EXP": 2, "Deslocamento (m)": 3,
                            "Atletismo": 0, "Combate": 2, "Intimidação": 0, "Presença": 0, "Tenacidade": 0,
                            "Acrobacia": 0, "Furtividade": 2, "Pontaria": 2, "Reflexos": 2, "Prestidigitação*": 0,
                            "Fortitude": 0, "Sobrevivência*": 2, "Resistência Oculta": 0, "Postura*": 0, "Impulso": 0,
                            "Ciência*": 0, "Diplomacia": 0, "Percepção": 1, "Medicina*": 0, "História": 0,
                            "Runomância*": 0, "Religião": 0, "Vontade": 0, "Instinto": 0, "Investigação": 0,
                        },
                        "resources": {
                            "hp": 7, "hp_max": 7,
                            "sc": 10, "sc_max": 10,
                            "st": 10, "st_max": 10,
                            "pa": 11, "pa_max": 11,
                            "pi": 1, "pi_max": 1,
                        },
                        "toggles": {},
                        "fields": {
                            "especie_rn": "Felídeo (+1 AGI, +1 INT · RN = AGI 3)",
                            "classe_prof_spec": "Caçador (Nv. 1)",
                            "origem_idiomas": "Sobrevivente da Capela Submersa · Comum, Velkhara",
                            "dv_info": "DV 3 (+2d2 por nível)",
                            "armadura_mp_rule": "Armadura Leve (+2 AA) · MP = 9 + (Mod.AGI × 2)",
                            "carga_mochila": "2 / 2 espaços (FOR + VIG)",
                            "cunhagem": "15 Td · 0 Tp · 0 Tc · 0 Tk",
                            "tracos_habilidades": "Corte Profundo (+1d2 dano se ataque superar MP em 3+).\nGraciosidade Natural (sem dano de queda até 6m; vantagem Furtividade descalço).",
                            "cicatrizes_anotacoes": "Abateu 1 Cão Esfolado (+2 EXP).",
                        },
                        "powers": [
                            {
                                "id": "bh-w1", "name": "Espada Curta", "category": "Arma", "active": True,
                                "rank": 1, "cost": 6, "action": "5 PA", "range": "1m", "duration": "Crítico 11",
                                "extras": "Cortante", "flaws": "Falha 2",
                                "formula": "bh+{Combate}+{mod:FOR}{zero:FOR} crit 11", "damage_formula": "1d6",
                                "description": "Simples · 1d6 Cortante · Crítico 11 (ataque extra).",
                            },
                            {
                                "id": "bh-w2", "name": "Arco Curto", "category": "Arma", "active": True,
                                "rank": 1, "cost": 25, "action": "5 PA", "range": "Curto (5–9m)", "duration": "Crítico 12",
                                "extras": "Perfurante", "flaws": "Falha 2",
                                "formula": "bh+{Pontaria}+{mod:AGI}{zero:AGI}", "damage_formula": "1d3",
                                "description": "Munição: Flecha · 1d3 Perfurante.",
                            },
                            {
                                "id": "bh-k1", "name": "Kit de Entalhe", "category": "Kit / Consumível", "active": True,
                                "rank": 1, "cost": 0, "action": "-", "range": "-", "duration": "-",
                                "extras": "", "flaws": "", "formula": "",
                                "description": "Kit de classe para fabricação/manutenção.",
                            },
                        ],
                        "notes": "Ficha de teste gerada pelas regras de Bloodhound RPG.",
                    }
                ),
            ),
        )

        conn.execute(
            "INSERT INTO entities (id, system_id, name, role, avatar, data_json) VALUES (?, ?, ?, ?, ?, ?)",
            (
                "npc-cao-flagelo",
                "bloodhound_adv",
                "Cão Esfolado do Flagelo",
                "npc",
                "",
                json.dumps(
                    {
                        "attributes": {
                            "FOR": 2, "AGI": 2, "VIG": 2, "INT": 0, "SAN": 1,
                            "AA": 1, "MP": 10, "TR": 9, "Nível": 1, "EXP": 2,
                            "Combate": 1, "Furtividade": 1, "Percepção": 2,
                        },
                        "resources": {"hp": 8, "hp_max": 8, "sc": 6, "sc_max": 6, "pa": 11, "pa_max": 11},
                        "toggles": {"Flagelo": True},
                        "fields": {
                            "categoria_especie": "Criatura do Flagelo · Besta",
                            "fraquezas_tekar": "Sensível a fogo e armas rúnicas.",
                            "notas_taticas": "Investe gastando PA de movimento e tenta 2 mordidas (5 PA cada).",
                        },
                        "powers": [
                            {
                                "id": "bh-a1", "name": "Mordida Esfolada", "category": "Ataque", "active": True,
                                "rank": 1, "cost": 0, "action": "5 PA", "range": "1m", "duration": "Crítico 12",
                                "extras": "Perfurante", "flaws": "",
                                "formula": "bh+{Combate}+{mod:FOR}", "damage_formula": "1d4+1",
                                "description": "Mordida feroz do Flagelo.",
                            },
                        ],
                        "notes": "PV 8 · MP 10 · AA 1.",
                    }
                ),
            ),
        )

        conn.execute(
            "INSERT INTO scenes (id, name, background_url, grid_size, show_grid, backdrop_mode, paused, tokens_json, notes, active) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "scene-1",
                "Cena Inicial (Backdrop)",
                "/default-backdrop.jpg",
                50,
                0,
                1,
                0,
                json.dumps([]),
                "Cena inicial estilo Teatro da Mente. Suba outro mapa na aba Cenas ou adicione tokens se precisar.",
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
            "fog": json.loads(r["fog_json"]),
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
    compendium = [
        {
            "id": r["id"],
            "system_id": r["system_id"],
            "category": r["category"],
            "name": r["name"],
            "summary": r["summary"],
            "data": json.loads(r["data_json"]),
            "source": r["source"],
        }
        for r in conn.execute("SELECT * FROM compendium_items ORDER BY category, name").fetchall()
    ]
    t_rows = {r["key"]: json.loads(r["value_json"]) for r in conn.execute("SELECT * FROM trackers").fetchall()}
    return {
        "systems": systems,
        "entities": entities,
        "scenes": scenes,
        "roll_logs": logs,
        "compendium": compendium,
        "fear_pool": t_rows.get("fear_pool", 3),
        "countdowns": t_rows.get("countdowns", []),
        "active_system": t_rows.get("active_system", None),
        "combat": t_rows.get("combat", {"active": False, "round": 1, "turn_index": 0, "entries": []}),
        "audio": t_rows.get("audio", {"tracks": [], "current": {"url": "", "title": "", "playing": False, "loop": True, "volume": 0.5, "started_at": None, "offset": 0.0}}),
    }
