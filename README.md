# Edimar VTT

Virtual Tabletop (VTT) *self-hosted* em **Python (`FastAPI` + `WebSockets` + `SQLite` + `fastmcp`)** + **React / TypeScript / Vite**, com fichas *data-driven*, Fog of War dinâmica, dados 3D com física, áudio sincronizado e integração nativa com IA via **MCP**.

![Edimar VTT em ação](docs/preview.jpg)

---

## Principais Recursos

### Palco, Grid & Visão Dinâmica (Fog of War)
- **Modos `Mapa` e `Backdrop` (Teatro da Mente):** zoom (`50%–250%`), pan, grid tático ajustado automaticamente às dimensões reais do mapa e *snap* de tokens.
- **Fog of War Dinâmica:** raycasting com bordas suaves, paredes, janelas e portas interativas no mapa, luzes coloridas, `darkvision`, `tremorsense`, pré-visualização da visão por jogador para o Mestre e **memória de exploração**.
- **Tokens & Handouts:** avatares personalizados na ficha e no token, ocultar/revelar para o Mestre, compartilhamento de handouts por Drag & Drop e histórico multi-step para desfazer movimentos (`Ctrl+Z` / `↺ Desfazer`).
- **Régua Tática:** medição em metros (`1,5m = 50px`, atalho `R` ou `Alt + arraste`) com cálculo automático de custo de deslocamento e alerta de `(Sobrepeso)` quando aplicável.

### Fichas, Compêndio & Dados 3D
- **Fichas Flutuantes & Schemas Data-Driven:** janelas móveis sem bloqueio do mapa, foto clicável no avatar, modo **Travada** (ajustes rápidos `-`/`+` com auto-save e `Desfazer`) vs **Editável**, criação guiada por Wizard e dock responsivo no mobile (`≤ 900px`).
- **Compêndio Híbrido:** itens *built-in* sincronizados do JSON + criação de `+ Homebrew`, com busca, filtro por categoria e Drag & Drop direto para a ficha.
- **Dados 3D com Física (`@3d-dice/dice-box`):** resultados físicos enviados para validação das regras no backend, com toggle `3D: ON/OFF` individual.
- **Chat `/r` & Combate:** rolagens públicas ou privadas para o Mestre, destaque de `Crítico!` / `Falha Crítica!`, e rastreador de **Iniciativa** (turnos e rodadas).

### Áudio Sincronizado & IA via MCP
- **Player de Áudio da Mesa:** upload de `.mp3`/`.ogg`/`.wav`/`.m4a` ou URL externa com sincronização automática para quem entra na sessão e controle de volume/mute individual.
- **MCP Server (`backend/mcp_server.py`):** expõe 7 ferramentas para agentes de IA criarem e operarem a mesa em tempo real via WebSocket:
  - `get_vtt_state`
  - `create_system_schema`
  - `upsert_entity`
  - `upsert_compendium_item`
  - `create_scene`
  - `spawn_token`
  - `roll_dice`

---

## Atalhos de Teclado

| Atalho | Ação |
|---|---|
| `?` | Abrir/fechar o `Guia Rápido do VTT` |
| `M` | Mutar/desmutar áudio local |
| `R` | Ativar/desativar a Régua de distância |
| `+` / `-` / `0` | Zoom in, zoom out e resetar câmera (`↺ Reset`) |
| `Setas` (`Shift + Setas`) | Mover token selecionado (`10px` ajuste fino) |
| `Ctrl+Z` | Desfazer último movimento de token |
| `Delete` | Remover token selecionado (confirmação em 2 passos) |
| `Esc` | Fechar popovers, ajuda, régua ou ferramentas de neblina |

---

## Primeira Instalação

```bat
cd backend
uv venv
uv pip install -r requirements.txt

cd ..\frontend
npm install
```

---

## Como Rodar

Pelo PowerShell (recomendado no Windows, encerra tudo com um único `Ctrl+C`):

```powershell
.\backend\.venv\Scripts\python.exe .\run.py
```

Ou via `start.bat`:

```bat
start.bat
```

Isso sobe o **Backend (`127.0.0.1:8000`)** e o **Frontend (`5173`)**, aguarda o Vite ficar pronto e abre `http://localhost:5173`.

### Opções do `run.py`
- `--no-reload`: desativa o `--reload` do Uvicorn (recomendado em sessões reais para evitar reinícios no WebSocket).
- `--no-browser`: não abre o navegador automaticamente.
- `--with-mcp`: inicia também o `backend/mcp_server.py` no mesmo terminal.

### Exposição Externa (sem Port Forwarding)
O Vite já está configurado com `allowedHosts: true` em `frontend/vite.config.ts`. Caso sua operadora bloqueie port forwarding (CGNAT), basta expor a porta `5173`:

```powershell
ngrok http 5173
```

---

## Testes

```powershell
.\backend\.venv\Scripts\python.exe .\backend\test_backend.py
cd frontend && npm run build
```

---

## Aviso de Fan Content & Créditos

O **Edimar VTT** é um projeto aberto e **sem fins lucrativos**, desenvolvido para uso em mesas privadas entre amigos. Todos os direitos sobre marcas, regras, cenários e materiais originais pertencem aos seus respectivos criadores e editoras:

- **Bloodhound: Diário do Sobrevivente** — *Hoshiyomi Studio & KREVO Publishing* ([bloodhound.lat](https://bloodhound.lat/))
- **Daggerheart** — *Darrington Press* ([daggerheart.com](https://www.daggerheart.com/))
- **Call of Cthulhu** — *Chaosium Inc.* ([chaosium.com](https://www.chaosium.com/))
- **Mutants & Masterminds** — *Green Ronin Publishing* ([mutantsandmasterminds.com](https://mutantsandmasterminds.com/))
