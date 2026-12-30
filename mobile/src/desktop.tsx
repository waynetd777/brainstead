// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// Settings › Mobile sync as the desktop app will have it: a mock with the desktop's own styles, to try
// pairing against the phone's (Setup.tsx). The other sections are only named.

import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "../../src/styles.css";
import "./stage.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Icon } from "../../src/icons";
import { applyTheme } from "../../src/store";
import { ago, Switch } from "../../src/ui";
import { hear } from "./channel";
import { followLab, useLab } from "./lab";
import { DEVICE, Kind, newCode, setPairing, usePairing } from "./pairing";

const SECTIONS: [string, string][] = [
  ["General", "settings"],
  ["Notes", "note"],
  ["Vault", "folder"],
  ["AI assistants", "cpu"],
  ["Automations", "calendar"],
  ["Capture extensions", "source"],
  ["Teams, Outlook & Slack", "refresh"],
  ["Mobile sync", "phone"],
  ["Permissions", "shield"],
  ["About", "info"],
];
const HERE = "Mobile sync";

/** The code, while it works. */
function Code() {
  const { code } = usePairing();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!code) return null;
  const left = Math.max(0, Math.ceil((code.until - now) / 1000));
  if (!left)
    return (
      <div className="srow">
        <div className="t">
          <div className="pt">The code has run out</div>
          <div className="faint">Show a new one to pair.</div>
        </div>
        <button type="button" className="btn sm" title="Show a new pairing code" onClick={newCode}>
          New code
        </button>
      </div>
    );
  return (
    <div className="paircode">
      <p>On the phone or tablet, open Brainstead, choose this computer and type this code:</p>
      <p className="digits" aria-label={`Pairing code ${code.digits.split("").join(" ")}`}>
        {code.digits.slice(0, 3)} {code.digits.slice(3)}
      </p>
      <p className="faint">
        It works for another {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}. If the phone can’t find this computer, its
        address is 192.168.1.20.
      </p>
      <button type="button" className="btn sm" title="Put the code away without pairing" onClick={() => setPairing({ code: null })}>
        Cancel
      </button>
    </div>
  );
}

function Device({ kind }: { kind: Kind }) {
  const s = useLab();
  const [sure, setSure] = useState(false);
  return (
    <div className="srow">
      <Icon name="phone" className="tint-off" />
      <div className="t">
        <div className="pt">{DEVICE[kind]}</div>
        <div className="faint">
          {sure
            ? "It stops syncing. What’s already on it stays until it’s unpaired there too."
            : s?.lastSync
              ? `Synced ${ago(s.lastSync)}`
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
        title={`Stop syncing with ${DEVICE[kind]}`}
        onClick={() => (sure ? setPairing({ [kind]: "removed" }) : setSure(true))}
      >
        {sure ? "Remove" : "Remove…"}
      </button>
    </div>
  );
}

function MobileSync() {
  const p = usePairing();
  const [on, setOn] = useState(true);
  const paired = (["phone", "tablet"] as const).filter((k) => p[k] === "paired");
  return (
    <section className="sgroup">
      <p className="muted">
        Keeps Brainstead on your phone and tablet the same as this computer, over your own Wi-Fi. It’s encrypted, and nothing goes through
        the internet.
      </p>
      <div className="card">
        <div className="srow">
          <Icon name="refresh" className="tint-off" />
          <div className="t">
            <div className="pt">Sync with phones and tablets</div>
            <div className="faint">Whenever they’re on the same Wi-Fi and Brainstead is open here.</div>
          </div>
          <Switch
            label="Sync with phones and tablets"
            on={on}
            onChange={(x) => {
              setOn(x);
              if (!x) setPairing({ code: null });
            }}
          />
        </div>
      </div>
      {on && (
        <>
          <h2 className="h3">Phones and tablets</h2>
          <div className="card">
            {paired.map((k) => (
              <Device key={k} kind={k} />
            ))}
            {p.code ? (
              <Code />
            ) : (
              <div className="srow">
                <Icon name="plus" className="tint-off" />
                <div className="t">
                  <div className="pt">{paired.length ? "Pair another" : "Nothing paired yet"}</div>
                  <div className="faint">Shows a code to type on the phone or tablet.</div>
                </div>
                <button type="button" className="btn sm pri" title="Show a pairing code" onClick={newCode}>
                  Pair a phone or tablet
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Settings() {
  return (
    <main className="main mocksettings">
      <h1 className="h2">Settings</h1>
      <div className="body settings">
        <nav className="spanes" aria-label="Settings">
          {SECTIONS.map(([label, icon]) => (
            <button
              key={label}
              type="button"
              className={`navi ${label === HERE ? "on" : ""}`}
              aria-current={label === HERE ? "page" : undefined}
              disabled={label !== HERE}
              title={label === HERE ? label : `${label}: not in the prototype`}
            >
              <Icon name={icon} />
              {label}
            </button>
          ))}
        </nav>
        <div className="spane">
          <MobileSync />
        </div>
      </div>
    </main>
  );
}

hear((m) => {
  if (m.type === "theme") applyTheme(m.theme);
});
followLab();
createRoot(document.getElementById("root")!).render(<Settings />);
