// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Settings › Mobile sync: the phones and tablets paired with this computer (src-tauri/src/mobile.rs).

import { useCallback, useEffect, useState } from "react";
import { api, type MobileSync } from "./api";
import { LearnMore } from "./help/HelpDrawer";
import { Icon } from "./icons";
import { isWindows } from "./platform";
import { settings, useStore } from "./store";
import { toast } from "./Toast";
import { ago, Switch } from "./ui";

type Act = (p: Promise<MobileSync>) => void;

/** The code, while it works. */
function Code({ s, act }: { s: MobileSync; act: Act }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!s.code) return null;
  const { digits, until } = s.code;
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  if (!left)
    return (
      <div className="srow">
        <div className="t">
          <div className="pt">The code has run out</div>
          <div className="faint">Show a new one to pair.</div>
        </div>
        <button type="button" className="btn sm" title="Show a new pairing code" onClick={() => act(api.mobileSyncCode())}>
          New code
        </button>
      </div>
    );
  return (
    <div className="paircode">
      <p>On the phone or tablet, open Brainstead, choose {s.computer} and type this code:</p>
      <p className="digits" aria-label={`Pairing code ${digits.split("").join(" ")}`}>
        {digits.slice(0, 3)} {digits.slice(3)}
      </p>
      <p className="faint">
        It works for another {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}. If the phone can’t find this computer, its
        address is {s.address}.
      </p>
      {isWindows && (
        <p className="faint">
          If Windows asks about Brainstead and its firewall, tick both private and public networks and click <b>Allow access</b>.
        </p>
      )}
      <button type="button" className="btn sm" title="Put the code away without pairing" onClick={() => act(api.mobileSyncCancel())}>
        Cancel
      </button>
    </div>
  );
}

function Device({ d, act }: { d: MobileSync["devices"][number]; act: Act }) {
  const [sure, setSure] = useState(false);
  return (
    <div className="srow">
      <Icon name="phone" className="tint-off" />
      <div className="t">
        <div className="pt">{d.name}</div>
        <div className="faint">
          {sure
            ? "It stops syncing. What’s already on it stays until it’s unpaired there too."
            : d.synced
              ? `Synced ${ago(d.synced)}`
              : "Not synced yet"}
        </div>
      </div>
      {sure && (
        <button type="button" className="btn sm ghost" title="Keep it paired" onClick={() => setSure(false)}>
          Cancel
        </button>
      )}
      <button
        type="button"
        className={`btn sm ${sure ? "danger" : ""}`}
        title={`Stop syncing with ${d.name}`}
        onClick={() => (sure ? act(api.mobileSyncRemove(d.id)) : setSure(true))}
      >
        {sure ? "Remove" : "Remove…"}
      </button>
    </div>
  );
}

export function MobileSyncPane() {
  const { mobileSync, mobileSources, readOnly } = useStore(settings);
  const [s, setS] = useState<MobileSync | null>(null);
  const act = useCallback<Act>((p) => void p.then(setS).catch((e) => toast(String(e), undefined, "bad")), []);
  useEffect(() => {
    act(api.mobileSyncStatus());
    let off: (() => void) | undefined;
    let gone = false;
    void api
      .onMobileSyncChanged(() => act(api.mobileSyncStatus()))
      .then((u) => (gone ? u() : (off = u)))
      .catch(() => {});
    // "Synced 5 minutes ago" keeps up.
    const t = window.setInterval(() => act(api.mobileSyncStatus()), 60_000);
    return () => {
      gone = true;
      off?.();
      window.clearInterval(t);
    };
  }, [act, mobileSync]);
  return (
    <>
      <section className="sgroup">
        <p className="muted">
          Keeps Brainstead on your phone and tablet the same as this computer, over your own network. It’s encrypted, and nothing goes
          through the internet. <LearnMore topic="settings-mobile" section="What syncs" />
        </p>
        <div className="card">
          <div className="srow">
            <Icon name="refresh" className="tint-off" />
            <div className="t">
              <div className="pt">Sync with phones and tablets</div>
              <div className="faint">Whenever they’re on the same network and Brainstead is open here.</div>
            </div>
            <Switch
              label="Sync with phones and tablets"
              on={!!mobileSync}
              onChange={(v) => {
                if (!v) act(api.mobileSyncCancel());
                settings.update({ mobileSync: v });
              }}
            />
          </div>
          {mobileSync && (
            <div className="srow">
              <Icon name="source" className="tint-off" />
              <div className="t">
                <div className="pt">Include sources</div>
                <div className="faint">Off, only what waits in the Inbox goes from sources/. It’s usually the largest part of a vault.</div>
              </div>
              <Switch label="Include sources" on={!!mobileSources} onChange={(v) => settings.update({ mobileSources: v })} />
            </div>
          )}
        </div>
      </section>
      {mobileSync && s && (
        <section className="sgroup">
          <h2 className="h3">Phones and tablets</h2>
          {readOnly && (
            <p className="muted">Brainstead is read-only, so what’s done on a phone waits there until you turn Read-only off.</p>
          )}
          <div className="card">
            {s.devices.map((d) => (
              <Device key={d.id} d={d} act={act} />
            ))}
            {s.code ? (
              <Code s={s} act={act} />
            ) : (
              <div className="srow">
                <Icon name="plus" className="tint-off" />
                <div className="t">
                  <div className="pt">{s.devices.length ? "Pair another" : "Nothing paired yet"}</div>
                  <div className="faint">Shows a code to type on the phone or tablet.</div>
                </div>
                <button type="button" className="btn sm pri" title="Show a pairing code" onClick={() => act(api.mobileSyncCode())}>
                  Pair a phone or tablet
                </button>
              </div>
            )}
            {!s.code && s.address && (
              <div className="srow">
                <Icon name="laptop" className="tint-off" />
                <div className="t">
                  <div className="pt">This computer’s address</div>
                  <div className="faint">For a phone or tablet that can’t find it on this network.</div>
                </div>
                <span className="selectable">{s.address}</span>
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
