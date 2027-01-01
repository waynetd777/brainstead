// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useState } from "react";
import { Icon } from "../../src/icons";
import { toast } from "../../src/Toast";
import { ago, Switch } from "../../src/ui";
import { addressOf } from "./address";
import { lab, said, syncLine, useLab } from "./lab";
import { moveTo, pairAgain, thisKind, unpair, useComputer, useLinked } from "./link";
import { type Lock, readLock, setLock } from "./lock";
import { Sheet } from "./Sheet";

/** The sync, from the button at the top of every page. */
export function SyncButton({ onOpen }: { onOpen: () => void }) {
  const s = useLab();
  const removed = useLinked() === "removed";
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

/** Ask for Face ID, a fingerprint or the passcode to open the app. */
function LockRow() {
  const [lock, setShown] = useState<Lock | null>(null);
  useEffect(() => {
    void readLock()
      .then(setShown)
      .catch(() => {});
  }, []);
  if (!lock) return null;
  return (
    <div className="m-paired">
      <Icon name="shield" size={20} />
      <div>
        <b>Lock Brainstead</b>
        <small>
          {lock.by
            ? `Asks for your ${lock.by} when you open it, or come back after a minute away.`
            : "Set a passcode in this device’s own settings first."}
        </small>
      </div>
      {lock.by && (
        <Switch
          label="Lock Brainstead"
          on={lock.on}
          onChange={(v) =>
            void setLock(v)
              .then(setShown)
              .catch((e) => toast(said(e), undefined, "bad"))
          }
        />
      )}
    </div>
  );
}

/** The computer's address, typed in: some networks hide it from the search. */
function AddressRow({ computer }: { computer: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  if (!open)
    return (
      <button type="button" className="m-link m-findit" title={`Type ${computer}’s address on this network`} onClick={() => setOpen(true)}>
        Can’t find it? Enter its address
      </button>
    );
  return (
    <form
      className="m-address"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setWrong(null);
        moveTo(addressOf(String(new FormData(e.currentTarget).get("address"))))
          .then(() => setOpen(false))
          .catch((e) => setWrong(said(e)))
          .finally(() => setBusy(false));
      }}
    >
      <b>Enter its address</b>
      <p>
        To see it, open Brainstead on {computer}, then its <b>Settings › Mobile sync</b>.
      </p>
      <input
        className="m-input"
        name="address"
        aria-label="The computer’s address"
        aria-invalid={!!wrong}
        placeholder="192.168.1.20"
        autoCapitalize="none"
        autoCorrect="off"
        required
        autoFocus
        onChange={() => setWrong(null)}
      />
      {wrong && (
        <p className="m-bad" role="alert">
          {wrong}
        </p>
      )}
      <div className="m-chips">
        <button type="submit" className="m-chip" disabled={busy} title="Connect to this address and sync">
          {busy ? "Connecting…" : "Connect"}
        </button>
        <button type="button" className="m-chip" title="Leave the address as it was" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function SyncSheet({ onClose }: { onClose: () => void }) {
  const s = useLab();
  const kind = thisKind();
  const removed = useLinked() === "removed";
  const computer = useComputer();
  const [sure, setSure] = useState(false);
  if (!s) return null;
  const run = (f: Promise<unknown>) => void f.catch((e) => toast(said(e), undefined, "bad"));
  if (removed)
    return (
      <Sheet label="Sync" onClose={onClose}>
        <h2 className="m-sheettitle">Not paired any more</h2>
        <p className="m-quiet">
          This {kind} was removed on {computer}. The notes here stay as they were at the last sync.
        </p>
        <button type="button" className="m-primary" title="Pair with your computer using a new code" onClick={() => run(pairAgain())}>
          Pair again
        </button>
      </Sheet>
    );
  return (
    <Sheet label="Sync" onClose={onClose}>
      <h2 className="m-sheettitle">{syncLine(s)}</h2>
      <p className="m-quiet">{s.lastSync ? `Last synced with ${computer} ${ago(s.lastSync)}.` : "Not synced yet."}</p>
      {s.problems.map((p) => (
        <div className="m-problem" key={p.id}>
          <b>{p.label}</b>
          <p>{p.message}</p>
          <button type="button" className="m-link" title="Take this message away" onClick={() => run(lab.dismiss(p.id))}>
            OK
          </button>
        </div>
      ))}
      {!!s.unread && (
        <p className="m-quiet">
          {s.unread === 1 ? "1 file" : `${s.unread} files`} couldn’t be read on the computer, so {s.unread === 1 ? "it" : "they"} may be
          missing or out of date here. {s.unread === 1 ? "It" : "They"} may still be downloading there from the cloud.
        </p>
      )}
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
      <button type="button" className="m-primary" title="Sync with your computer now" onClick={() => run(lab.sync())}>
        Sync now
      </button>
      <div className="m-paired">
        <Icon name="laptop" size={20} />
        <div>
          <b>{computer}</b>
          <small>
            {s.sources
              ? "Notes, tasks, wiki, images and sources"
              : "Notes, tasks, wiki, images and what waits in the Inbox. Other sources stay on the computer."}
          </small>
        </div>
        {!sure && (
          <button type="button" className="m-link" title={`Stop syncing with ${computer}`} onClick={() => setSure(true)}>
            Unpair
          </button>
        )}
      </div>
      {s.offline && <AddressRow computer={computer} />}
      <LockRow />
      {sure && (
        <div className="m-problem">
          <b>Unpair this {kind}?</b>
          <p>
            Its copy of your notes is deleted. Everything on your computer stays.
            {s.queue.length > 0 &&
              ` ${s.queue.length === 1 ? "1 change hasn’t" : `${s.queue.length} changes haven’t`} gone across, and will be lost.`}
          </p>
          <div className="m-chips">
            <button type="button" className="m-chip m-bad" title="Unpair and delete the copy here" onClick={() => run(unpair())}>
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
