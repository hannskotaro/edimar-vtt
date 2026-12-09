@echo off
REM ============================================================================
REM Edimar VTT - Lancador Unificado
REM
REM Uso padrao (Backend FastAPI :8000 + Frontend Vite :5173 + abre navegador):
REM   start.bat
REM
REM Uso com servidor MCP junto no mesmo terminal:
REM   start.bat --with-mcp
REM
REM Nota: Clientes MCP (Antigravity, Claude Desktop, Cursor) normalmente ja
REM iniciam "backend\.venv\Scripts\python.exe backend\mcp_server.py" sozinhos
REM via stdio quando configurados no mcp_config.
REM ============================================================================
cd /d "%~dp0"
backend\.venv\Scripts\python.exe run.py %*
