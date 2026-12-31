// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The app's native side on an iPhone or iPad: finding the computer over Bonjour (as Songloft's does),
// the pairing in the Keychain, and the notes' folder kept private.

import Network
import Security
import SwiftRs
import Tauri
import UIKit
import WebKit

class SecretArgs: Decodable {
  let value: String?
}

class PathArgs: Decodable {
  let path: String
}

class PdfArgs: Decodable {
  let html: String
  let title: String
  let landscape: Bool
}

struct Shared: Codable {
  let id: String?
  let kind: String?
  let text: String
  let at: Int64?
}

class SharedDoneArgs: Decodable {
  let id: String
}

struct LockState: Encodable {
  let on: Bool?
  let by: String?
}

class LockArgs: Decodable {
  let on: Bool
  let ask: Bool
}

struct Found: Encodable {
  let name: String
  let host: String
  let port: Int
}

/// One search for computers with Brainstead open on this Wi-Fi.
class Finder {
  private var browser: NWBrowser?
  private var conns: [NWConnection] = []
  private var found: [Found] = []
  private let q = DispatchQueue(label: "brainstead.finder")
  /// Called when the first computer's address is known.
  private var done: (() -> Void)?

  func find(_ cb: @escaping ([Found]) -> Void) {
    q.async {
      self.found = []
      self.conns = []
      let b = NWBrowser(for: .bonjour(type: "_brainstead._tcp", domain: "local."), using: .tcp)
      self.browser = b
      b.stateUpdateHandler = { st in
        if case .failed(let e) = st { NSLog("brainstead-native: Bonjour browse failed: %@", "\(e)") }
        if case .waiting(let e) = st { NSLog("brainstead-native: Bonjour browse waiting: %@", "\(e)") }
      }
      b.browseResultsChangedHandler = { results, _ in
        for r in results {
          guard case .service(let name, _, _, _) = r.endpoint else { continue }
          if self.conns.contains(where: { $0.endpoint == r.endpoint }) { continue }
          // Connected to once, to learn the address it resolves to; then closed.
          let c = NWConnection(to: r.endpoint, using: .tcp)
          self.conns.append(c)
          c.stateUpdateHandler = { cs in
            if case .ready = cs {
              if case .hostPort(let host, let port)? = c.currentPath?.remoteEndpoint {
                var h = "\(host)"
                if let pct = h.firstIndex(of: "%") { h = String(h[..<pct]) }
                self.found.removeAll { $0.name == name }
                self.found.append(Found(name: name, host: h, port: Int(port.rawValue)))
                self.done?()
                self.done = nil
              }
              c.cancel()
            } else if case .failed = cs {
              c.cancel()
            }
          }
          c.start(queue: self.q)
        }
      }
      b.start(queue: self.q)
      // Answered a moment after the first computer is found (others on the network have time to show), or
      // after six seconds: the first search can wait on the "local network" permission prompt.
      var answered = false
      let answer = {
        if answered { return }
        answered = true
        b.cancel()
        self.conns.forEach { $0.cancel() }
        cb(self.found)
      }
      self.done = { self.q.asyncAfter(deadline: .now() + 1) { answer() } }
      self.q.asyncAfter(deadline: .now() + 6) { answer() }
    }
  }
}

class BrainsteadNativePlugin: Plugin {
  /// Each search its own finder, kept until it answers, so two at once don't share one.
  private var finders: [ObjectIdentifier: Finder] = [:]
  private weak var web: WKWebView?
  /// Holds the page where it is (`load`).
  private var still: NSKeyValueObservation?
  private var settled = false
  private var printing: [Printer] = []
  private let lock = Lock()

  public override func load(webview: WKWebView) {
    super.load(webview: webview)
    web = webview
    NotificationCenter.default.addObserver(
      self, selector: #selector(settle), name: UIApplication.didBecomeActiveNotification, object: nil)
    NotificationCenter.default.addObserver(
      self, selector: #selector(leaving), name: UIApplication.didEnterBackgroundNotification, object: nil)
    // No rubber-banding of the whole page, and no pinch zoom: the lists scroll, the app doesn't.
    DispatchQueue.main.async {
      self.lock.start(webview)
      webview.scrollView.bounces = false
      // iOS pushes the page up for the box being typed in, but the page makes its own room for the
      // keyboard (native/frame.ts), so that takes the box off the top. Only its lists scroll.
      self.still = webview.scrollView.observe(\.contentOffset, options: [.new]) { view, _ in
        let rest = -view.adjustedContentInset.top
        if view.contentOffset.y > rest { view.contentOffset.y = rest }
      }
      webview.scrollView.pinchGestureRecognizer?.isEnabled = false
      self.settle()
    }
  }

  /// Time to send what's waiting (mobile/src/native/lab.ts): iOS otherwise stops the app at once.
  @objc private func leaving() {
    var task = UIBackgroundTaskIdentifier.invalid
    let end = {
      if task == .invalid { return }
      UIApplication.shared.endBackgroundTask(task)
      task = .invalid
    }
    task = UIApplication.shared.beginBackgroundTask(withName: "sync", expirationHandler: end)
    DispatchQueue.main.asyncAfter(deadline: .now() + 15, execute: end)
  }

  /// Tauri's window starts out taking an iPhone to be on its side, and iOS then opens the share sheet
  /// as a narrow strip. Putting its contents back in, once it's showing, sets it right (Scrubstime's).
  @objc private func settle() {
    guard !settled, let window = web?.window, window.windowScene?.activationState == .foregroundActive else { return }
    settled = true
    let root = window.rootViewController
    window.rootViewController = nil
    window.rootViewController = root
    window.makeKeyAndVisible()
  }

  @objc public func discover(_ invoke: Invoke) {
    DispatchQueue.main.async {
      let f = Finder()
      let key = ObjectIdentifier(f)
      self.finders[key] = f
      f.find { found in
        invoke.resolve(["list": found])
        DispatchQueue.main.async { self.finders[key] = nil }
      }
    }
  }

  @objc public func deviceName(_ invoke: Invoke) {
    DispatchQueue.main.async { invoke.resolve(["value": UIDevice.current.name]) }
  }

  private let item: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "com.wayned.brainstead.mobile",
    kSecAttrAccount as String: "pairing",
  ]

  @objc public func secretGet(_ invoke: Invoke) {
    var q = item
    q[kSecReturnData as String] = true
    var out: CFTypeRef?
    let st = SecItemCopyMatching(q as CFDictionary, &out)
    if st == errSecItemNotFound { return invoke.resolve(["value": nil as String?]) }
    guard st == errSecSuccess, let d = out as? Data else { return invoke.reject("The Keychain couldn't be read (\(st)).") }
    invoke.resolve(["value": String(data: d, encoding: .utf8)])
  }

  @objc public func secretSet(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SecretArgs.self)
    let gone = SecItemDelete(item as CFDictionary)
    guard gone == errSecSuccess || gone == errSecItemNotFound else {
      return invoke.reject("The Keychain couldn't be changed (\(gone)).")
    }
    if let v = args.value {
      var q = item
      q[kSecValueData as String] = Data(v.utf8)
      // This device only: not in a backup, nor in iCloud's Keychain.
      q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
      let st = SecItemAdd(q as CFDictionary, nil)
      guard st == errSecSuccess else { return invoke.reject("The Keychain couldn't be changed (\(st)).") }
    }
    invoke.resolve()
  }

  @objc public func pdf(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PdfArgs.self)
    DispatchQueue.main.async {
      let p = Printer(title: args.title, landscape: args.landscape)
      // Kept until it's done: nothing else holds it.
      self.printing.append(p)
      p.print(args.html) { r in
        self.printing.removeAll { $0 === p }
        do {
          let to = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).pdf")
          try r.get().write(to: to, options: .completeFileProtection)
          invoke.resolve(["value": to.path])
        } catch {
          invoke.reject("The PDF couldn't be made: \(error.localizedDescription)")
        }
      }
    }
  }

  // The web view's own share does both on an iPhone (mobile/src/native/files.ts).
  @objc public func share(_ invoke: Invoke) { invoke.reject("Not on an iPhone.") }
  @objc public func save(_ invoke: Invoke) { invoke.reject("Not on an iPhone.") }

  private func answer(_ invoke: Invoke) { invoke.resolve(LockState(on: lock.on, by: lock.by)) }

  @objc public func lockGet(_ invoke: Invoke) {
    DispatchQueue.main.async { self.answer(invoke) }
  }

  @objc public func lockSet(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(LockArgs.self)
    DispatchQueue.main.async {
      let set = {
        self.lock.set(args.on)
        self.answer(invoke)
      }
      if !args.ask { return set() }
      self.lock.ask(args.on ? "Lock Brainstead" : "Stop locking Brainstead") { $0 ? set() : self.answer(invoke) }
    }
  }

  @objc public func tap(_ invoke: Invoke) {
    DispatchQueue.main.async { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
    invoke.resolve()
  }

  private var sharedDir: URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.wayned.brainstead.mobile")?
      .appendingPathComponent("shared", isDirectory: true)
  }

  /// What the share sheet's panel left (gen/apple/Share/ShareController.swift), oldest first. Each stays until `sharedDone`.
  @objc public func sharedTake(_ invoke: Invoke) {
    let files = sharedDir.flatMap { try? FileManager.default.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil) } ?? []
    let list = files.filter { $0.pathExtension == "json" }
      .compactMap { f in (try? Data(contentsOf: f)).flatMap { try? JSONDecoder().decode(Shared.self, from: $0) } }
    invoke.resolve(["list": list.sorted { ($0.at ?? 0) < ($1.at ?? 0) }])
  }

  @objc public func sharedDone(_ invoke: Invoke) throws {
    let id = try invoke.parseArgs(SharedDoneArgs.self).id
    guard let id = UUID(uuidString: id), let dir = sharedDir else { return invoke.resolve() }
    do {
      try FileManager.default.removeItem(at: dir.appendingPathComponent("\(id.uuidString).json"))
      invoke.resolve()
    } catch {
      invoke.reject(error.localizedDescription)
    }
  }

  /// What's made in the folder after this is protected the same way.
  @objc public func protect(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(PathArgs.self)
    do {
      try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: args.path)
      var url = URL(fileURLWithPath: args.path, isDirectory: true)
      var v = URLResourceValues()
      v.isExcludedFromBackup = true
      try url.setResourceValues(v)
      invoke.resolve()
    } catch {
      invoke.reject("The notes' folder couldn't be protected: \(error.localizedDescription)")
    }
  }
}

@_cdecl("init_plugin_brainstead_native")
// Public, or an optimised build leaves it out.
public func initPlugin() -> Plugin {
  return BrainsteadNativePlugin()
}
