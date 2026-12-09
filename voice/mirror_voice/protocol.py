"""Talking to the MMM-Voice module: one JSON object per line on stdout; human-readable logs on stderr."""
import json
import os
import sys
import threading

_lock = threading.Lock()


def emit(event: str, **fields):
    with _lock:
        sys.stdout.write(json.dumps({"event": event, **fields}) + "\n")
        sys.stdout.flush()


def state(name: str, **fields):
    emit("state", state=name, **fields)


def log(msg: str):
    with _lock:
        sys.stderr.write(f"{msg}\n")
        sys.stderr.flush()


def load_keys(path: str) -> dict:
    """KEY=value lines (data/voice.env, written by scripts/setup-voice.sh). Values are never logged."""
    keys = {}
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    keys[k.strip()] = v.strip().strip("'\"")
    except FileNotFoundError:
        pass
    return keys


_pending: dict = {}
_next_id = [0]


def request(name: str, args: dict, timeout: float = 10) -> dict:
    """Ask the mirror (MMM-Voice → MMM-Control) to run a command; returns {ok, message}."""
    with _lock:
        _next_id[0] += 1
        rid = _next_id[0]
    box = {"done": threading.Event()}
    _pending[rid] = box
    emit("command", id=rid, name=name, args=args)
    if not box["done"].wait(timeout):
        _pending.pop(rid, None)
        return {"ok": False, "message": "The mirror didn't answer."}
    return box["result"]


def _on_result(msg: dict):
    box = _pending.pop(msg.get("id"), None)
    if box:
        box["result"] = {"ok": bool(msg.get("ok")), "message": str(msg.get("message") or "")}
        box["done"].set()


def watch_parent(on_message=None):
    """Read messages from MMM-Voice on stdin; when the mirror goes away (stdin closes), exit too: no orphans."""
    def loop():
        for line in sys.stdin:
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if isinstance(msg, dict) and msg.get("event") == "result":
                _on_result(msg)
            elif on_message and isinstance(msg, dict):
                on_message(msg)
        log("mirror closed the connection; stopping")
        os._exit(0)
    threading.Thread(target=loop, daemon=True).start()
