// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Brainstead in the share sheet: what was shared, to change if you like, as a task or a thought. It's left
// in a folder this and the app both have (BrainsteadNativePlugin.swift, `sharedTake`), and the app puts it
// in the Inbox when it's next opened: this has no notes, and no way to the computer.

import UIKit
import UniformTypeIdentifiers

private let group = "group.com.wayned.brainstead.mobile"
private let blue = UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.18, green: 0.44, blue: 0.86, alpha: 1) : UIColor(red: 0.11, green: 0.37, blue: 0.84, alpha: 1) }

private struct Shared: Encodable {
  let id: String
  let kind: String
  let text: String
  /// Milliseconds since 1970.
  let at: Int64
}

class ShareController: UIViewController, UITextViewDelegate {
  private let words = UITextView()
  private let kind = UISegmentedControl(items: ["Task", "Thought"])
  private lazy var add = UIBarButtonItem(title: "Add", style: .done, target: self, action: #selector(keep))

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    view.tintColor = blue
    let bar = UINavigationBar()
    let top = UINavigationItem(title: "Add to Inbox")
    top.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(leave))
    top.rightBarButtonItem = add
    bar.items = [top]
    add.isEnabled = false
    kind.selectedSegmentIndex = 0
    kind.accessibilityLabel = "What to capture"
    words.font = .preferredFont(forTextStyle: .body)
    words.adjustsFontForContentSizeCategory = true
    words.accessibilityLabel = "What to add"
    words.delegate = self
    for v in [bar, kind, words] {
      v.translatesAutoresizingMaskIntoConstraints = false
      view.addSubview(v)
    }
    let safe = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      bar.topAnchor.constraint(equalTo: safe.topAnchor),
      bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      kind.topAnchor.constraint(equalTo: bar.bottomAnchor, constant: 12),
      kind.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
      kind.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16),
      words.topAnchor.constraint(equalTo: kind.bottomAnchor, constant: 8),
      words.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 12),
      words.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -12),
      words.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
    ])
    read()
  }

  private func read() {
    let item = extensionContext?.inputItems.first as? NSExtensionItem
    let said = item?.attributedContentText?.string
    let title = item?.attributedTitle?.string
    let from = item?.attachments ?? []
    if let p = from.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.url.identifier) }) {
      _ = p.loadObject(ofClass: URL.self) { url, _ in self.show(title ?? said, url: url, said) }
    } else if let p = from.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) }) {
      _ = p.loadObject(ofClass: String.self) { text, _ in self.show(title, url: nil, text ?? said) }
    } else {
      show(title, url: nil, said)
    }
  }

  private func show(_ title: String?, url: URL?, _ said: String?) {
    let text = sharedText(title, url: url?.isFileURL == true ? nil : url, said)
    DispatchQueue.main.async {
      self.words.text = text
      // More than a line is more likely a thought.
      self.kind.selectedSegmentIndex = text.contains("\n") ? 1 : 0
      self.textViewDidChange(self.words)
      self.words.becomeFirstResponder()
    }
  }

  /// As the pages' (mobile/src/sharedText.ts): a link takes its page's name.
  private func sharedText(_ title: String?, url: URL?, _ said: String?) -> String {
    let trim = { (s: String?) in (s ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
    guard let url = url else { return trim(said).isEmpty ? trim(title) : trim(said) }
    let link = url.absoluteString
    let name = trim(title).components(separatedBy: .newlines).joined(separator: " ")
    if name.isEmpty || name.contains(link) { return name.isEmpty ? link : name }
    let safe = name.replacingOccurrences(of: "[", with: "(").replacingOccurrences(of: "]", with: ")")
    return "[\(safe)](\(link.replacingOccurrences(of: "(", with: "%28").replacingOccurrences(of: ")", with: "%29")))"
  }

  func textViewDidChange(_ textView: UITextView) {
    add.isEnabled = !words.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  @objc private func leave() {
    extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
  }

  @objc private func keep() {
    let s = Shared(
      id: UUID().uuidString, kind: kind.selectedSegmentIndex == 0 ? "task" : "thought", text: words.text,
      at: Int64(Date().timeIntervalSince1970 * 1000))
    do {
      guard let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
        throw CocoaError(.fileNoSuchFile)
      }
      let dir = root.appendingPathComponent("shared", isDirectory: true)
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      try JSONEncoder().encode(s).write(to: dir.appendingPathComponent("\(s.id).json"), options: [.atomic, .completeFileProtection])
      extensionContext?.completeRequest(returningItems: nil)
    } catch {
      let a = UIAlertController(title: "It wasn’t added", message: error.localizedDescription, preferredStyle: .alert)
      a.addAction(UIAlertAction(title: "OK", style: .default))
      present(a, animated: true)
    }
  }
}
