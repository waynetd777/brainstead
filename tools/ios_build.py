# Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
# See LICENSE for the full text.
# SPDX-License-Identifier: GPL-3.0-or-later

"""Builds the iPhone and iPad app for the App Store: python3 tools/ios_build.py <build number>.

`make ios-store` runs it, with the Apple team in APPLE_DEVELOPMENT_TEAM. The build needs the team, the
version and the build number in files Tauri doesn't fill in for the share panel (gen/apple/Share), and
Tauri rewrites others; all of them are put back afterwards, so the team never stays in the repo."""

import json
import os
import plistlib
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "mobile/src-tauri"
APPLE = APP / "gen/apple"
PROJECT, SHARE = APPLE / "brainstead-mobile.xcodeproj/project.pbxproj", APPLE / "Share/Info.plist"
KEPT = [PROJECT, SHARE, APPLE / "ExportOptions.plist", APPLE / "brainstead-mobile_iOS/Info.plist"]


def main():
    build = sys.argv[1]
    team = os.environ["APPLE_DEVELOPMENT_TEAM"]
    version = json.loads((APP / "tauri.conf.json").read_text(encoding="utf-8"))["version"]
    kept = {p: p.read_bytes() for p in KEPT}
    try:
        project = PROJECT.read_text(encoding="utf-8")
        PROJECT.write_text(project.replace('"$(APPLE_DEVELOPMENT_TEAM)"', team), encoding="utf-8")
        info = plistlib.loads(kept[SHARE])
        info["CFBundleShortVersionString"], info["CFBundleVersion"] = version, build
        SHARE.write_bytes(plistlib.dumps(info))
        config = json.dumps({"bundle": {"iOS": {"bundleVersion": build}}})
        # The system's rsync first: Xcode's export fails with Homebrew's.
        env = {**os.environ, "PATH": "/usr/bin:" + os.environ["PATH"]}
        tauri = [str(ROOT / "node_modules/.bin/tauri"), "ios", "build", "--export-method", "app-store-connect", "--ci"]
        return subprocess.run([*tauri, "--config", config], cwd=ROOT / "mobile", env=env, check=False).returncode
    finally:
        for p, was in kept.items():
            p.write_bytes(was)


if __name__ == "__main__":
    sys.exit(main())
