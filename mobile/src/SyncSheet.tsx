// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from "react";
import { Icon } from "../../src/icons";
import { toast } from "../../src/Toast";
import { ago } from "../../src/ui";
import { lab, said, syncLine, useLab } from "./lab";
import { COMPUTER, setPairing, thisKind, usePairing } from "./pairing";
import { Sheet } from "./Sheet";

/** The sync, from the button at the top of every page. */
export function SyncButton({ onOpen }: { onOpen: () => void }) {
  const s = useLab();
  const removed = usePairing()[thisKind()] === "removed";
  if (!s) return null;
  const tone = removed || s.problems.length ? "bad" : s.offline || s.queue.length ? "wait" : "ok";
  const line = removed ? "Not paired any more" : syncLine(s);
  return (
    <button type="button" className={`m-sync ${tone}`} aria-label={`Sync: ${line}`} title={line} onClick={onOpen}>
      <Icon name={tone === "bad" ? "alert" : tone === "ok" ? "refresh" : "export"} size={20} />
      {(s.problems.length || s.queue.length) > 0 && <i>{s.problems.length || s.queue.length}</i>}
    </button>
  );
}

export function SyncSheet({ onClose }: { onClose: () => void }) {
  const s = useLab();
  const kind = thisKind();
  const removed = usePairing()[kind] === "removed";
  const [sure, setSure] = useState(false);
  if (!s) return null;
  const run = (f: Promise<unknown>) => void f.catch((e) => toast(said(e), undefined, "bad"));
  if (removed)
    return (
      <Sheet label="Sync" onClose={onClose}>
        <h2 className="m-sheettitle">Not paired any more</h2>
        <p className="m-quiet">
          This {kind} was removed on {COMPUTER}. The notes here stay as they were at the last sync.
        </p>
        <button
          type="button"
          className="m-primary"
          title="Pair with your computer using a new code"
          onClick={() => setPairing({ [kind]: null })}
        >
          Pair again
        </button>
      </Sheet>
    );
  return (
    <Sheet label="Sync" onClose={onClose}>
      <h2 className="m-sheettitle">{syncLine(s)}</h2>
      <p className="m-quiet">{s.lastSync ? `Last synced with ${COMPUTER} ${ago(s.lastSync)}.` : "Not synced yet."}</p>
      {s.problems.map((p) => (
        <div className="m-problem" key={p.id}>
          <b>{p.label}</b>
          <p>{p.message}</p>
          <button type="button" className="m-link" title="Take this message away" onClick={() => run(lab.dismiss(p.id))}>
            OK
          </button>
        </div>
      ))}
      {s.queue.length > 0 && (
        <>
          <h3 className="m-band">Waiting to go across</h3>
          <ul className="m-plain">
            {s.queue.map((a) => (
              <li key={a.id}>{a.label}</li>
            ))}
          </ul>
        </>
      )}
      <button
        type="button"
        className="m-primary"
        disabled={s.offline}
        title={s.offline ? "Your computer can’t be reached" : "Sync with your computer now"}
        onClick={() => run(lab.sync())}
      >
        Sync now
      </button>
      <div className="m-paired">
        <Icon name="laptop" size={20} />
        <div>
          <b>{COMPUTER}</b>
          <small>
            {s.sources ? "Notes, tasks, wiki, images and sources" : "Notes, tasks, wiki and images. Sources stay on the computer."}
          </small>
        </div>
        {!sure && (
          <button type="button" className="m-link" title={`Stop syncing with ${COMPUTER}`} onClick={() => setSure(true)}>
            Unpair
          </button>
        )}
      </div>
      {sure && (
        <div className="m-problem">
          <b>Unpair this {kind}?</b>
          <p>
            Its copy of your notes is deleted. Everything on your computer stays.
            {s.queue.length > 0 &&
              ` ${s.queue.length === 1 ? "1 change hasn’t" : `${s.queue.length} changes haven’t`} gone across, and will be lost.`}
          </p>
          <div className="m-chips">
            <button
              type="button"
              className="m-chip m-bad"
              title="Unpair and delete the copy here"
              onClick={() => setPairing({ [kind]: null })}
            >
              Unpair
            </button>
            <button type="button" className="m-chip" title="Stay paired" onClick={() => setSure(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
