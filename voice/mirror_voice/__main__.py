"""Entry point: python -m mirror_voice (started by the MMM-Voice module with its config in MIRROR_VOICE_CONFIG)."""
import json
import os
import sys

from .assistant import Assistant, SetupError
from .protocol import load_keys, log, state, watch_parent


def main():
    cfg = json.loads(os.environ.get("MIRROR_VOICE_CONFIG") or "{}")
    keys = load_keys(cfg.get("keysFile") or os.path.join(os.path.dirname(__file__), "..", "..", "data", "voice.env"))
    watch_parent()
    try:
        Assistant(cfg, keys).run()
    except SetupError as e:  # nothing a restart would fix: say so and stop
        log(f"setup problem: {e}")
        state("off", message=str(e))
        sys.exit(3)


if __name__ == "__main__":
    main()
