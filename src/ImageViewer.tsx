// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// An image full size over the whole window, as a diagram's Full screen shows it, with the same
// buttons: a click on an image in View, its expand button in Edit, or `open` with an image. It fits
// the window; a click or a tap shows it at its actual size, another fits it again. Once zoomed, a drag
// or the wheel moves it; ⌘-scroll and a pinch zoom it. Escape, a click outside or the button closes
// it. On Windows it starts below the window's own title bar (styles.css, .scrim.mfull), whose buttons
// would otherwise sit on these, and a press on those buttons or on the bar leaves it open.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { usePinch, zoomed, type View } from "./pinch";
import { Store, useStore } from "./store";
import { keepOpen, useDismiss } from "./ui";

/** The image showing full size: its URL, and its alt text for the dialog's label. */
export const imageView = new Store<{ url: string; alt: string } | null>(null);

export function ImageViewerHost() {
  const v = useStore(imageView);
  return v ? <ImageViewer key={v.url} url={v.url} alt={v.alt} onClose={() => imageView.set(null)} /> : null;
}

const FITTED: View = { x: 0, y: 0, k: 1 };
const bounded = (k: number) => Math.max(1, Math.min(8, k));

function ImageViewer({ url, alt, onClose }: { url: string; alt: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  /** From how it's fitted. */
  const [view, setView] = useState(FITTED);
  /** Where it was pressed, until that turns out to be a drag or a pinch, not a click. */
  const press = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const origin = () => {
    const [b, i] = [box.current?.getBoundingClientRect(), img.current];
    return b && i ? { x: b.left + i.offsetLeft, y: b.top + i.offsetTop } : null;
  };
  /** Always over the space it's fitted in, so it can't be lost off an edge. */
  const change = (to: (v: View) => View) =>
    setView((was) => {
      const i = img.current;
      const v = to(was);
      if (!i) return v;
      const within = (at: number, size: number) => Math.min(0, Math.max(at, -(v.k - 1) * size));
      return { k: v.k, x: within(v.x, i.offsetWidth), y: within(v.y, i.offsetHeight) };
    });
  const grab = usePinch(origin, bounded, change);
  /** About a point on the screen, or the middle of the window. */
  const zoom = (f: number, at?: { x: number; y: number }) => {
    const [o, b] = [origin(), box.current?.getBoundingClientRect()];
    if (!o || !b) return;
    const p = at ?? { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    change((v) => zoomed(v, bounded(v.k * f), { x: p.x - o.x, y: p.y - o.y }));
  };
  const fit = () => setView(FITTED);
  useEffect(() => {
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  const click = (e: React.MouseEvent) => {
    if (dragged.current) return;
    if (view.k > 1) return fit();
    const actual = img.current!.naturalWidth / Math.max(1, img.current!.offsetWidth);
    // One that's at its actual size already is doubled.
    zoom(actual > 1.05 ? actual : 2, { x: e.clientX, y: e.clientY });
  };
  useDismiss(box, onClose, true, keepOpen);
  return createPortal(
    <div className="scrim mfull">
      <div
        ref={box}
        role="dialog"
        aria-label={alt || "Image"}
        className={`imgfull${view.k > 1 ? " zoomed" : ""}`}
        onPointerDown={(e) => {
          if ((e.target as Element).closest("button")) return;
          // A second finger makes it a pinch.
          dragged.current = !e.isPrimary && !!press.current;
          press.current = { x: e.clientX, y: e.clientY };
          grab(e);
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (p && e.buttons && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) dragged.current = true;
        }}
        onWheel={(e) => {
          if (e.metaKey || e.ctrlKey) zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, { x: e.clientX, y: e.clientY });
          else change((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
        }}
      >
        <img
          ref={img}
          src={url}
          alt={alt}
          title={view.k > 1 ? "Fit the image in the window" : "Show the image at its actual size"}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
          draggable={false}
          onClick={click}
        />
        <div className="mzoom">
          <button type="button" className="ibtn" aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.2)}>
            <Icon name="plus" size={14} />
          </button>
          <button type="button" className="ibtn" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(1 / 1.2)}>
            <Icon name="minus" size={14} />
          </button>
          <button type="button" className="ibtn" aria-label="Fit" title="Fit the whole image in view" onClick={fit}>
            <Icon name="fit" size={14} />
          </button>
          <button type="button" className="ibtn" aria-label="Close full size" title="Close full size (Escape)" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
