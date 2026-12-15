import socket
import subprocess
import sys
import time
import webbrowser
from pathlib import Path

ROOT = Path(__file__).parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"


def find_python() -> str:
    for candidate in (
        BACKEND / ".venv" / "Scripts" / "python.exe",
        BACKEND / ".venv" / "bin" / "python",
    ):
        if candidate.exists():
            return str(candidate)
    return sys.executable


def find_frontend_cmd() -> list[str]:
    vite_js = FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"
    if vite_js.exists():
        return ["node", str(vite_js), "--host", "--port", "5173"]
    return ["npm.cmd" if sys.platform == "win32" else "npm", "run", "dev", "--", "--host", "--port", "5173"]


def wait_for_port(host: str, port: int, procs: list[subprocess.Popen[bytes]], timeout: float = 10.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if any(p.poll() is not None for p in procs):
            return False
        try:
            with socket.create_connection((host, port), timeout=0.3):
                return True
        except OSError:
            time.sleep(0.25)
    return False


def stop_proc(p: subprocess.Popen[bytes]) -> None:
    if p.poll() is not None:
        return
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return
    p.terminate()
    try:
        p.wait(timeout=3)
    except subprocess.TimeoutExpired:
        p.kill()


def main() -> None:
    args = set(sys.argv[1:])
    python_exe = find_python()
    uvicorn_cmd = [python_exe, "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000"]
    if "--no-reload" not in args:
        uvicorn_cmd.append("--reload")

    popen_kw = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if sys.platform == "win32" else {}
    procs: list[subprocess.Popen[bytes]] = []
    try:
        procs.append(subprocess.Popen(uvicorn_cmd, cwd=BACKEND, **popen_kw))
        procs.append(subprocess.Popen(find_frontend_cmd(), cwd=FRONTEND, **popen_kw))
        if "--with-mcp" in args:
            procs.append(subprocess.Popen([python_exe, "mcp_server.py"], cwd=BACKEND, **popen_kw))

        if "--no-browser" not in args and wait_for_port("127.0.0.1", 5173, procs):
            webbrowser.open("http://localhost:5173")

        print("\n[Edimar VTT] Rodando em http://localhost:5173 (Ctrl+C para parar tudo)\n")

        while all(p.poll() is None for p in procs):
            time.sleep(0.5)
    except KeyboardInterrupt:
        print("\n[Edimar VTT] Encerrando servidores...")
    finally:
        for p in reversed(procs):
            stop_proc(p)


if __name__ == "__main__":
    main()
