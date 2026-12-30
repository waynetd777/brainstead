// swift-tools-version:5.5
// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import PackageDescription

let package = Package(
  name: "tauri-plugin-brainstead-native",
  platforms: [.iOS("16.0")],
  products: [
    .library(name: "tauri-plugin-brainstead-native", type: .static, targets: ["tauri-plugin-brainstead-native"])
  ],
  dependencies: [.package(name: "Tauri", path: "../.tauri/tauri-api")],
  targets: [
    .target(name: "tauri-plugin-brainstead-native", dependencies: [.byName(name: "Tauri")], path: "Sources")
  ]
)
