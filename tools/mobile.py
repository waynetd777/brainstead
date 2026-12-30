#!/usr/bin/env python3
# Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
# See LICENSE for the full text.
# SPDX-License-Identifier: GPL-3.0-or-later
"""`make mobile`: the mobile browser prototype (docs/development.md), its local server and Vite.

    python3 tools/mobile.py                    # on the invented fixture vault
    python3 tools/mobile.py --vault <folder>   # on a copy of a vault; the vault itself is only read
    python3 tools/mobile.py --vault <folder> --sources   # its sources/ too
    python3 tools/mobile.py --clean            # delete the copies

Stops both when either ends, at Ctrl-C, or when the terminal closes.
"""

import argparse
import os
import pathlib
import signal
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
TAURI = ROOT / "src-tauri"
NAME = "brainstead-mobile-server"


def stop(*_) -> None:
    raise KeyboardInterrupt


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--vault")
    p.add_argument("--sources", action="store_true")
    p.add_argument("--clean", action="store_true")
    a = p.parse_args()
    if subprocess.run(["cargo", "build", "-q", "-p", NAME], cwd=TAURI).returncode:
        return 1
    server = [str(TAURI / "target" / "debug" / (NAME + (".exe" if os.name == "nt" else "")))]
    if a.clean:
        return subprocess.run([*server, "--clean"]).returncode
    if a.vault:
        vault = pathlib.Path(a.vault).expanduser().resolve()
        server += ["--vault", str(vault)]
        print(f"Copying {vault}, if it hasn't been copied already. It's only read, never changed.", flush=True)
    if a.sources:
        server.append("--sources")
    # A closed terminal or a plain kill stops both too, rather than leaving them holding the ports.
    for name in ("SIGTERM", "SIGHUP"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), stop)
    back = subprocess.Popen(server, stdout=subprocess.PIPE, text=True)
    front = None
    try:
        if (back.stdout.readline() or "").strip() != "ready":
            return back.wait() or 1
        # Vite itself rather than through npx, so stopping it leaves nothing running.
        vite = ROOT / "node_modules" / "vite" / "bin" / "vite.js"
        front = subprocess.Popen(["node", str(vite), "--config", "mobile/vite.config.ts"], cwd=ROOT)
        print("The prototype: http://127.0.0.1:1450", flush=True)
        while True:
            for child in (back, front):
                try:
                    return child.wait(timeout=0.5)
                except subprocess.TimeoutExpired:
                    pass
    except KeyboardInterrupt:
        return 0
    finally:
        for child in (front, back):
            if child and child.poll() is None:
                child.terminate()
                child.wait()


if __name__ == "__main__":
    sys.exit(main())
