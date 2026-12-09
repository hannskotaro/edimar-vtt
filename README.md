# Edimar VTT (Foundry-Lite)

Half-VTT enxuto em **Python (`FastAPI` + `SQLite` + `fastmcp`)** + **React/Vite**, com fichas *data-driven* e integração nativa com IA via MCP.

## Primeira instalação

```bat
cd backend
uv venv
uv pip install -r requirements.txt

cd ..\frontend
npm install
```

## Como rodar

Dê um duplo-clique em `start.bat` (ou rode no terminal):

```bat
start.bat
```

Isso sobe o **Backend (`8000`)** e o **Frontend (`5173`)** em um único terminal, abre `http://localhost:5173` e encerra tudo com `Ctrl+C`.

*(Opcional: `start.bat --with-mcp` inicia o `mcp_server.py` junto; clientes MCP como Antigravity/Claude/Cursor normalmente já o iniciam via `stdio`).*
