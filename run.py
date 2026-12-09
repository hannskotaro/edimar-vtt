import subprocess
import sys
import time
import webbrowser
from pathlib import Path

ROOT = Path(__file__).parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
PYTHON = BACKEND / ".venv" / "Scripts" / "python.exe"


def main() -> None:
    procs: list[subprocess.Popen[bytes]] = []
    try:
        procs.append(
            subprocess.Popen(
                [str(PYTHON), "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000", "--reload"],
                cwd=BACKEND,
            )
        )
        procs.append(
            subprocess.Popen(
                ["npm.cmd" if sys.platform == "win32" else "npm", "run", "dev", "--", "--host", "--port", "5173"],
                cwd=FRONTEND,
            )
        )
        if "--with-mcp" in sys.argv:
            procs.append(subprocess.Popen([str(PYTHON), "mcp_server.py"], cwd=BACKEND))

        time.sleep(1.5)
        webbrowser.open("http://localhost:5173")
        print("\n[Edimar VTT] Rodando em http://localhost:5173 (Ctrl+C para parar tudo)\n")

        while all(p.poll() is None for p in procs):
            time.sleep(0.5)
    except KeyboardInterrupt:
        print("\n[Edimar VTT] Encerrando servidores...")
    finally:
        for p in procs:
            if p.poll() is None:
                p.terminate()


if __name__ == "__main__":
    main()
