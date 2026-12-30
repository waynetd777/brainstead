// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// A laid-out page as a PDF, by iOS's own printing: it breaks pages between lines, as paper would.

import UIKit
import WebKit

/// A4 with half-inch margins, and the desktop's footer: the title, and "Page N of M".
private class Pages: UIPrintPageRenderer {
  private let paper: CGRect
  private let title: String
  private let look: [NSAttributedString.Key: Any] = [
    .font: UIFont.systemFont(ofSize: 8), .foregroundColor: UIColor(red: 0.54, green: 0.57, blue: 0.61, alpha: 1),
  ]

  init(title: String, landscape: Bool) {
    self.title = title
    paper = landscape ? CGRect(x: 0, y: 0, width: 842, height: 595) : CGRect(x: 0, y: 0, width: 595, height: 842)
  }

  override var paperRect: CGRect { paper }
  override var printableRect: CGRect { paper.insetBy(dx: 36, dy: 36) }

  func pdf() -> Data {
    let out = NSMutableData()
    UIGraphicsBeginPDFContextToData(out, paper, [kCGPDFContextTitle as String: title])
    let count = numberOfPages
    prepare(forDrawingPages: NSRange(location: 0, length: count))
    for i in 0..<count {
      UIGraphicsBeginPDFPage()
      drawPage(at: i, in: UIGraphicsGetPDFContextBounds())
      footer(i + 1, of: count)
    }
    UIGraphicsEndPDFContext()
    return out as Data
  }

  private func footer(_ page: Int, of count: Int) {
    let number = "Page \(page) of \(count)" as NSString
    let width = number.size(withAttributes: look).width
    let y = paper.height - 20
    number.draw(at: CGPoint(x: paper.width - 36 - width, y: y), withAttributes: look)
    let style = NSMutableParagraphStyle()
    style.lineBreakMode = .byTruncatingTail
    var cut = look
    cut[.paragraphStyle] = style
    (title as NSString).draw(in: CGRect(x: 36, y: y, width: paper.width - 96 - width, height: 12), withAttributes: cut)
  }
}

/// Prints one page, then is finished with.
class Printer: NSObject, WKNavigationDelegate {
  private let web: WKWebView
  private let title: String
  private let landscape: Bool
  private var done: ((Result<Data, Error>) -> Void)?

  init(title: String, landscape: Bool) {
    self.title = title
    self.landscape = landscape
    let config = WKWebViewConfiguration()
    // It's drawn already: nothing in a note runs.
    config.defaultWebpagePreferences.allowsContentJavaScript = false
    config.websiteDataStore = .nonPersistent()
    web = WKWebView(frame: CGRect(x: 0, y: 0, width: landscape ? 770 : 523, height: 800), configuration: config)
    super.init()
    web.navigationDelegate = self
  }

  func print(_ html: String, _ done: @escaping (Result<Data, Error>) -> Void) {
    self.done = done
    web.loadHTMLString(html, baseURL: nil)
  }

  private func finish(_ r: Result<Data, Error>) {
    done?(r)
    done = nil
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    // A moment for its fonts, which come with it.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
      let pages = Pages(title: self.title, landscape: self.landscape)
      pages.addPrintFormatter(webView.viewPrintFormatter(), startingAtPageAt: 0)
      self.finish(.success(pages.pdf()))
    }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(.failure(error)) }
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    finish(.failure(error))
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    finish(.failure(NSError(domain: "brainstead", code: 1, userInfo: [NSLocalizedDescriptionKey: "The note is too big to print."])))
  }
}
