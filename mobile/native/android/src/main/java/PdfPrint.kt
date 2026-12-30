// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Android prints a web view to paper or, asked nicely, to a file. The answers its print adapter gives can
// only be received from this package: their constructors are the package's own.

package android.print

import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import java.io.File

object PdfPrint {
  /** Writes every page to `to`; `done` gets what went wrong, or null. */
  fun write(adapter: PrintDocumentAdapter, look: PrintAttributes, to: File, done: (String?) -> Unit) {
    val finish = { why: String? ->
      adapter.onFinish()
      done(why)
    }
    adapter.onStart()
    adapter.onLayout(
      null,
      look,
      CancellationSignal(),
      object : PrintDocumentAdapter.LayoutResultCallback() {
        override fun onLayoutFinished(info: PrintDocumentInfo?, changed: Boolean) {
          val file = ParcelFileDescriptor.open(to, ParcelFileDescriptor.MODE_READ_WRITE or ParcelFileDescriptor.MODE_CREATE)
          adapter.onWrite(
            arrayOf(PageRange.ALL_PAGES),
            file,
            CancellationSignal(),
            object : PrintDocumentAdapter.WriteResultCallback() {
              override fun onWriteFinished(pages: Array<out PageRange>?) {
                file.close()
                finish(null)
              }

              override fun onWriteFailed(error: CharSequence?) {
                file.close()
                finish(error?.toString() ?: "It couldn't be written.")
              }
            },
          )
        }

        override fun onLayoutFailed(error: CharSequence?) = finish(error?.toString() ?: "It couldn't be laid out.")
      },
      null,
    )
  }
}
