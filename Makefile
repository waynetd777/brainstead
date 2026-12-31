# Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
# See LICENSE for the full text.
# SPDX-License-Identifier: GPL-3.0-or-later

# Brainstead — build, sign and install the app.
#
# This Makefile is for macOS. On Windows run `python tools/check.py` for the checks and
# `npm run tauri build` for the installer (`python tools/install_windows.py` builds and installs it).

APP      := src-tauri/target/release/bundle/macos/Brainstead.app

# The signing certificate is named in signing.local, which is untracked: the name of a keychain
# identity is local to the machine that holds it. Copy signing.local.example and put your own
# certificate's name in it (an Apple Development one, or a self-signed one; it's matched as fixed
# text, so a name with a Team ID in brackets works). Without one the build is signed ad hoc, and macOS forgets
# Brainstead's permissions (Full Disk Access, Keychain items) after every rebuild. Brainstead has
# its own certificate, "Brainstead Dev": never a sibling app's (the archived build plan, §2).
-include signing.local
SIGN_ID  := $(APPLE_SIGNING_IDENTITY)
# "-" is an ad-hoc signature: an empty identity makes the bundler fail instead.
export APPLE_SIGNING_IDENTITY := $(if $(SIGN_ID),$(SIGN_ID),-)

.PHONY: check test lint fmt app install-app dmg release dev icons sign-check screenshots evals mobile mobile-clean mobile-icons android-device android-release android-publish ios-device ios-install ios-store ios-testflight help

## cargo test and Clippy, the TypeScript type-check and ESLint, Vitest, the tools' Python tests (tools/*_test.py), and the formatting and repo checks: side by side (tools/check.py), cargo in its own target folder so make dev doesn't hold it up.
check:
	@python3 tools/check.py

## Formatting (rustfmt, Prettier, ruff), Clippy, ESLint, stylelint, ruff, SwiftLint, shellcheck, the licence headers and every button's tooltip, all checked, nothing changed.
lint:
	node tools/tauri-versions.mjs
	cd src-tauri && cargo fmt --all --check && CARGO_TARGET_DIR=target/check cargo clippy --workspace --all-targets -- -D warnings
	npx prettier --check .
	npx eslint .
	npx stylelint "src/**/*.css" "mobile/**/*.css"
	ruff check && ruff format --check
	swiftlint lint --strict --quiet
	shellcheck tools/*.sh
	python3 tools/license_headers.py --check
	python3 tools/tooltips.py

## Reformat everything, and add the licence header to any source file without one.
fmt:
	cd src-tauri && cargo fmt --all
	npx prettier --write .
	npx stylelint "src/**/*.css" "mobile/**/*.css" --fix
	ruff check --fix && ruff format
	python3 tools/license_headers.py

## The workflow evals (ingest, meeting notes, contradictions, wiki questions, help questions, preparing the weekly review, fix name) with real models, on a copy of the fixture vault: target/evals/report.md. Not part of check.
evals:
	cd src-tauri && cargo run -q -p brainstead-evals -- $(EVALS)

## Same as check.
test: check

# Release builds strip the builder's home directory out of the binary (Rust bakes absolute
# paths into panic metadata). Debug builds skip this so `make dev` keeps its incremental cache.
RELEASE_RUSTFLAGS := --remap-path-prefix=$(HOME)=/build --remap-path-scope=object
# macOS 27's linker (ld-27037) sometimes writes a library whose string table dyld refuses
# ("mis-aligned LINKEDIT string pool"), so rustc can't load a proc macro it has just built and
# stops with "can't find crate" (E0463). Release builds link with Rust's own lld instead; lld
# can't read the macOS 27 SDK's .tbd files, so it links against the 26.x SDK when that's there.
LLD_DIR := $(shell rustc --print sysroot)/lib/rustlib/aarch64-apple-darwin/bin/gcc-ld
OLD_SDK := $(wildcard /Library/Developer/CommandLineTools/SDKs/MacOSX26*.sdk)
ifneq ($(OLD_SDK),)
RELEASE_RUSTFLAGS += -Clink-arg=-fuse-ld=lld -Clink-arg=-B$(LLD_DIR)
RELEASE_ENV := SDKROOT=$(lastword $(OLD_SDK))
endif

# Each release build bumps the version (tools/bump_version.py: 0.1.0 → 0.1.1) and gets its own
# build number, the same on the app (CFBundleVersion) and the binary (Settings › About shows both).
BUILD := $(shell date +%Y%m%d.%H%M%S)

## Bump the version (or set it: make app VERSION=1.1.0) and build the .app, signed with the identity in signing.local when there is one.
app:
	@echo "version $$(python3 tools/bump_version.py $(VERSION)), build $(BUILD)"
	BRAINSTEAD_BUILD=$(BUILD) $(RELEASE_ENV) RUSTFLAGS="$(RELEASE_RUSTFLAGS)" npm run tauri build -- --config '{"bundle":{"macOS":{"bundleVersion":"$(BUILD)"}}}'
	@if [ -n "$(SIGN_ID)" ]; then \
	  codesign -dv --verbose=2 "$(APP)" 2>&1 | grep -Fx "Authority=$(SIGN_ID)" >/dev/null \
	    && echo "signed with $(SIGN_ID)" \
	    || { echo "WARNING: app is not signed with $(SIGN_ID)"; exit 1; }; \
	else echo "note: no signing.local, so the app is signed ad hoc"; fi

# The app's own processes: not the MCP servers (--mcp) or Chrome's capture host that run the same
# program, which keep running and pick up the new build themselves.
APP_PIDS = ps -axo pid=,args= | awk '$$2 ~ /\/Brainstead$$/ && !/ --mcp|chrome-extension:/ { print $$1 }'

## Build and replace /Applications/Brainstead.app, keeping the version: only a release build (make app) bumps it. Quits the app first, as ⌘Q does, but not the MCP servers Claude sessions are using: they start the new build when it's in place. An app that was running is started again, so an install never leaves the sync and the schedule off.
install-app: VERSION = $(shell python3 -c "import json; print(json.load(open('src-tauri/tauri.conf.json'))['version'])")
install-app: app
	@was=$$($(APP_PIDS)); \
	if [ -n "$$was" ]; then \
	  osascript -e 'quit app id "com.wayned.brainstead"' >/dev/null 2>&1 || true; \
	  for _ in 1 2 3 4 5 6 7 8 9 10; do [ -n "$$($(APP_PIDS))" ] || break; sleep 0.5; done; \
	  pids=$$($(APP_PIDS)); [ -z "$$pids" ] || kill $$pids; \
	fi; \
	rm -rf "/Applications/Brainstead.app" && \
	ditto "$(APP)" "/Applications/Brainstead.app" && \
	echo "installed /Applications/Brainstead.app" && \
	if [ -n "$$was" ]; then open -a "/Applications/Brainstead.app" && echo "started it again"; fi

## Pack the built app into the release DMG (src-tauri/target/release/bundle/dmg/), laid out like other Mac installers, and write the updater's files beside it (tools/update_files.py): Brainstead.app.tar.gz, its signature and latest.json, with NOTES="…" as what's new.
dmg:
	@python3 tools/dmg/make_dmg.py
	@python3 tools/update_files.py --notes "$$NOTES"

## Publish a release: make release NOTES="What's new" bumps the version, builds the app and the DMG, commits the bump, pushes, creates the GitHub release and installs the app (not with INSTALL=0). DRY_RUN=1 prints the steps (tools/release.py).
release:
	@python3 tools/release.py

## Redraw design/icon.png, then regenerate the Tauri icon set.
icons:
	@python3 tools/make_icons.py
	@npx tauri icon design/icon.png >/dev/null
	@rm -rf src-tauri/icons/android src-tauri/icons/ios
	@echo "regenerated src-tauri/icons"

## Retake docs/images/*-light.png and *-dark.png from tools/screenshots/scenes.json.
screenshots:
	@python3 tools/screenshots.py

## Show who signed /Applications/Brainstead.app, and fail unless it's the identity in signing.local.
sign-check:
	@codesign -dv --verbose=2 "/Applications/Brainstead.app" 2>&1 | grep -E "^(Identifier|Authority|Signature|TeamIdentifier)"
	@if [ -n "$(SIGN_ID)" ]; then \
	  codesign -dv --verbose=2 "/Applications/Brainstead.app" 2>&1 | grep -qFx "Authority=$(SIGN_ID)" \
	    && echo "signed with $(SIGN_ID)" || { echo "not signed with $(SIGN_ID)"; exit 1; }; \
	else echo "no signing.local: copy signing.local.example and create the Brainstead Dev certificate"; exit 1; fi

## Run the app in development, with hot reload (Vite on localhost:1440). HOST=1 lets it take the browser extensions' helper over, to try the Teams, Outlook and Slack sign-ins in it.
dev:
	BRAINSTEAD_DEV_HOST=$(HOST) npm run tauri dev

## The mobile browser prototype, on the invented fixture vault: http://127.0.0.1:1450. VAULT=<folder> uses a copy of that vault (only ever read), without its sources/ unless SOURCES=1.
mobile:
	@python3 tools/mobile.py $(if $(VAULT),--vault "$(VAULT)") $(if $(SOURCES),--sources)

## Delete the copies make mobile keeps.
mobile-clean:
	@python3 tools/mobile.py --clean

# The mobile app (mobile/src-tauri). Its Tauri command runs from mobile/, with the desktop's node_modules.
MOBILE_TAURI = cd mobile && ../node_modules/.bin/tauri
ANDROID_HOME ?= $(HOME)/Library/Android/sdk
NDK_HOME ?= $(lastword $(sort $(wildcard $(ANDROID_HOME)/ndk/*)))
ANDROID_JAVA = $(or $(JAVA_HOME),/Applications/Android Studio.app/Contents/jbr/Contents/Home)
ANDROID_BUILD_TOOLS = $(lastword $(sort $(wildcard $(ANDROID_HOME)/build-tools/*)))
ANDROID_APK = mobile/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk
ADB = $(ANDROID_HOME)/platform-tools/adb
# Your Apple team never goes in the repo: give TEAM=, or keep it in the keychain item brainstead-apple-team-id.
# The sibling apps' items are used when there's none.
TEAM ?= $(shell for i in brainstead songloft tes; do security find-generic-password -s $$i-apple-team-id -w 2>/dev/null && break; done)
IOS_DEVICES = $(or $(DEVICE),$(shell xcrun devicectl list devices 2>/dev/null | awk '/physical/ && /available|connected/ && !/unavailable/ {for (i=1;i<=NF;i++) if ($$i ~ /^[0-9A-F]{8}-[0-9A-F]{16}$$/) print $$i}'))

## The mobile app's icons, from design/icon.png, into its iOS and Android projects.
mobile-icons:
	python3 tools/mobile_icons.py

# Signed with this Mac's Android debug key, which is fine for your own devices.
## Build the mobile app and install it on every Android device connected to adb (DEVICE=<serial> for one).
android-device:
	rm -rf mobile/src-tauri/gen/android/app/src/main/assets
	export ANDROID_HOME="$(ANDROID_HOME)" NDK_HOME="$(NDK_HOME)" JAVA_HOME="$(ANDROID_JAVA)"; \
	  ($(MOBILE_TAURI) android build --apk --target aarch64 --ci) && \
	  "$(ANDROID_BUILD_TOOLS)/apksigner" sign --ks $$HOME/.android/debug.keystore --ks-pass pass:android --key-pass pass:android \
	  --out mobile/src-tauri/target/brainstead.apk $(ANDROID_APK)
	@for d in $(or $(DEVICE),$$($(ADB) devices | awk 'NR>1 && $$2=="device" {print $$1}')); do \
	  echo "installing on $$d"; $(ADB) -s $$d install -r mobile/src-tauri/target/brainstead.apk </dev/null || exit 1; done

# The Android app people download, signed with the release key: a keystore outside the repo (alias brainstead)
# whose password is the keychain item brainstead-android-keystore. Keep both backed up: an update signed with any
# other key won't install over the app. A device with a build from android-device (the debug key) uninstalls it first.
KEYSTORE ?= $(HOME)/.tauri/brainstead-android-release.jks
RELEASE_DIR = mobile/src-tauri/target/android
RELEASE_APK = $(RELEASE_DIR)/Brainstead.apk

## Build the Android app people download (mobile/src-tauri/target/android/Brainstead.apk), signed with the release key.
android-release:
	@test -f "$(KEYSTORE)" || (echo "No release keystore at $(KEYSTORE)"; exit 1)
	export ANDROID_HOME="$(ANDROID_HOME)" NDK_HOME="$(NDK_HOME)" JAVA_HOME="$(ANDROID_JAVA)"; \
	  $(MOBILE_TAURI) android build --apk --target aarch64 --ci
	@mkdir -p $(RELEASE_DIR)
	"$(ANDROID_BUILD_TOOLS)/zipalign" -f -p 4 $(ANDROID_APK) $(RELEASE_DIR)/aligned.apk
	@KS_PASS="$$(security find-generic-password -s brainstead-android-keystore -w)" JAVA_HOME="$(ANDROID_JAVA)" \
	  "$(ANDROID_BUILD_TOOLS)/apksigner" sign --ks "$(KEYSTORE)" --ks-key-alias brainstead --ks-pass env:KS_PASS \
	  --out $(RELEASE_APK) $(RELEASE_DIR)/aligned.apk
	@JAVA_HOME="$(ANDROID_JAVA)" "$(ANDROID_BUILD_TOOLS)/apksigner" verify $(RELEASE_APK) && echo "wrote $(RELEASE_APK)"

# Never marked latest, so the desktop's download links and its update check (releases/latest) aren't moved.
## Upload the Android app to the GitHub release tagged android (made the first time), which the website links to.
android-publish:
	@test -f $(RELEASE_APK) || (echo "No $(RELEASE_APK): make android-release first"; exit 1)
	gh release view android >/dev/null 2>&1 || gh release create android --title "Brainstead for Android" --latest=false \
	  --notes "The Android app, for phones and tablets. It syncs with Brainstead on a Mac or Windows PC. The README says how to install it."
	gh release upload android $(RELEASE_APK) --clobber

# The App Store Connect API key: its .p8 in ~/.appstoreconnect/private_keys, its ids in the keychain.
ASC_KEY ?= $(shell security find-generic-password -s asc-key-id -w 2>/dev/null)
ASC_ISSUER ?= $(shell security find-generic-password -s asc-issuer-id -w 2>/dev/null)

## Build the iPhone and iPad app for the App Store, without uploading it.
ios-store:
	@test -n "$(TEAM)" || (echo "Give TEAM=<your Apple team id>, or keep it in the keychain item brainstead-apple-team-id"; exit 1)
	@APPLE_DEVELOPMENT_TEAM="$(TEAM)" python3 tools/ios_build.py $$(date +%Y%m%d.%H%M)

## Build the iPhone and iPad app and upload it to TestFlight.
ios-testflight: ios-store
	@test -n "$(ASC_KEY)" -a -n "$(ASC_ISSUER)" || (echo "Keep the App Store Connect API key's ids in the keychain items asc-key-id and asc-issuer-id"; exit 1)
	@xcrun altool --upload-app --type ios --file mobile/src-tauri/gen/apple/build/arm64/*.ipa --apiKey $(ASC_KEY) --apiIssuer $(ASC_ISSUER)
	@echo "Uploaded: it shows in App Store Connect › TestFlight once Apple has processed it"

## Build the mobile app and install it on every iPhone and iPad paired with this Mac (TEAM=<team id>, DEVICE=<udid> for one).
ios-device:
	@test -n "$(TEAM)" || (echo "Give TEAM=<your Apple team id>, or keep it in the keychain item brainstead-apple-team-id"; exit 1)
	@test -n "$(IOS_DEVICES)" || (echo "No iPhone or iPad found: wake it or plug it in, or give DEVICE=<udid> (xcrun devicectl list devices)"; exit 1)
	rm -rf mobile/src-tauri/gen/apple/assets
	@cp mobile/src-tauri/gen/apple/brainstead-mobile.xcodeproj/project.pbxproj mobile/src-tauri/target/project.pbxproj.kept
	@# Tauri gives the team to the app only: the share panel's is put in here, and taken out again below.
	@sed -i '' 's/"$$(APPLE_DEVELOPMENT_TEAM)"/$(TEAM)/' mobile/src-tauri/gen/apple/brainstead-mobile.xcodeproj/project.pbxproj
	@(export APPLE_DEVELOPMENT_TEAM="$(TEAM)"; $(MOBILE_TAURI) ios build --export-method debugging --ci); s=$$?; \
	  mv mobile/src-tauri/target/project.pbxproj.kept mobile/src-tauri/gen/apple/brainstead-mobile.xcodeproj/project.pbxproj; exit $$s
	rm -rf mobile/src-tauri/target/ipa && mkdir -p mobile/src-tauri/target/ipa
	cd mobile/src-tauri/target/ipa && unzip -q ../../gen/apple/build/arm64/*.ipa
	@$(MAKE) ios-install

## Install the last ios-device build again, on a device that was locked or away (DEVICE=<udid> for one).
ios-install:
	@s=0; for d in $(IOS_DEVICES); do echo "installing on $$d"; \
	  xcrun devicectl device install app --device $$d mobile/src-tauri/target/ipa/Payload/*.app >mobile/src-tauri/target/install.txt 2>&1 \
	  && echo "installed" || { s=1; echo "not installed: is it unlocked?"; grep -m1 "Reason\|^ERROR" mobile/src-tauri/target/install.txt; }; done; exit $$s

## List these targets.
help:
	@awk '/^## /{d=substr($$0,4);next} /^[a-z-]+:/{if(d){sub(/:.*/,"",$$1);printf "  make %-12s %s\n",$$1,d};d=""}' $(MAKEFILE_LIST)
