// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The app's lock: covers the app and asks for Face ID, Touch ID or the passcode when it's opened, or come
// back to after a minute. The cover also hides the notes in the app switcher.

import LocalAuthentication
import UIKit
import WebKit

class Lock {
  private static let key = "brainstead-lock"
  /// How long the app can be away before it asks again.
  private static let grace: TimeInterval = 60

  private weak var web: WKWebView?
  private var cover: UIWindow?
  private let button = UIButton(type: .system)
  private var locked = false
  private var asking = false
  /// When the app went away. By the continuous clock, which runs while the device sleeps and can't be
  /// set back.
  private var left: UInt64?

  /// Nil until it's been chosen.
  var on: Bool? { UserDefaults.standard.object(forKey: Lock.key) as? Bool }

  /// What it asks for. Nil when the device has no passcode.
  var by: String? {
    let c = LAContext()
    guard c.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return nil }
    guard c.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return "passcode" }
    switch c.biometryType {
    case .faceID: return "Face ID"
    case .touchID: return "Touch ID"
    default: return "passcode"
    }
  }

  private var active: Bool { on == true && by != nil }

  func start(_ web: WKWebView) {
    self.web = web
    locked = active
    // Until the cover is up.
    web.isHidden = locked
    let n = NotificationCenter.default
    n.addObserver(self, selector: #selector(leaving), name: UIApplication.willResignActiveNotification, object: nil)
    n.addObserver(self, selector: #selector(away), name: UIApplication.didEnterBackgroundNotification, object: nil)
    n.addObserver(self, selector: #selector(back), name: UIApplication.didBecomeActiveNotification, object: nil)
    if UIApplication.shared.applicationState == .active { back() }
  }

  func set(_ v: Bool) { UserDefaults.standard.set(v, forKey: Lock.key) }

  func ask(_ why: String, _ done: @escaping (Bool) -> Void) {
    asking = true
    LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: why) { ok, _ in
      DispatchQueue.main.async {
        self.asking = false
        done(ok)
      }
    }
  }

  @objc private func leaving() {
    // The question itself takes the app's place for a moment.
    if active && !asking { show() }
  }

  @objc private func away() {
    if active { left = mach_continuous_time() }
  }

  @objc private func back() {
    if let l = left, seconds(mach_continuous_time() - l) > Lock.grace { locked = true }
    left = nil
    if locked && active {
      show()
      unlock()
    } else if !asking {
      locked = false
      hide()
    }
  }

  private func seconds(_ ticks: UInt64) -> TimeInterval {
    var t = mach_timebase_info_data_t()
    mach_timebase_info(&t)
    return Double(ticks) * Double(t.numer) / Double(t.denom) / 1_000_000_000
  }

  @objc private func unlock() {
    if asking { return }
    button.isHidden = true
    ask("Open your notes") { ok in
      if ok {
        self.locked = false
        self.hide()
      } else {
        self.button.isHidden = false
      }
    }
  }

  private func show() {
    guard cover == nil, let scene = web?.window?.windowScene ?? UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first
    else { return }
    let page = UIViewController()
    page.view.backgroundColor = .systemBackground
    var look = UIButton.Configuration.borderedProminent()
    look.title = "Unlock"
    look.buttonSize = .large
    button.configuration = look
    button.isHidden = true
    button.removeTarget(nil, action: nil, for: .allEvents)
    button.addTarget(self, action: #selector(unlock), for: .touchUpInside)
    button.translatesAutoresizingMaskIntoConstraints = false
    page.view.addSubview(button)
    NSLayoutConstraint.activate([
      button.centerXAnchor.constraint(equalTo: page.view.centerXAnchor),
      button.centerYAnchor.constraint(equalTo: page.view.centerYAnchor),
    ])
    let w = UIWindow(windowScene: scene)
    w.windowLevel = .alert + 1
    w.rootViewController = page
    w.isHidden = false
    cover = w
  }

  private func hide() {
    web?.isHidden = false
    cover?.isHidden = true
    cover = nil
  }
}
