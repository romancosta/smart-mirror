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


def watch_parent(on_message=None):
    """Read messages from MMM-Voice on stdin; when the mirror goes away (stdin closes), exit too: no orphans."""
    def loop():
        for line in sys.stdin:
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if on_message and isinstance(msg, dict):
                on_message(msg)
        log("mirror closed the connection; stopping")
        os._exit(0)
    threading.Thread(target=loop, daemon=True).start()
