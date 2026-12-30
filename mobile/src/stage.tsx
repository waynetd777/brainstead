// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The prototype's own page: a phone and a tablet, and a panel for what a browser can't do for real.
// None of it is in the app.

import "@fontsource-variable/geist";
import "../../src/styles.css";
import "./stage.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { applyTheme, useStore } from "../../src/store";
import { ago, fmtCount, Switch } from "../../src/ui";
import { hear, say, Target } from "./channel";
import { followLab, lab, labError, said, useLab } from "./lab";
import { PAIRED, setPairing, UNPAIRED, usePairing } from "./pairing";

const DEVICES = {
  phone: { label: "Phone", w: 393, h: 852 },
  tablet: { label: "Tablet", w: 1180, h: 820 },
  upright: { label: "Tablet, upright", w: 820, h: 1180 },
  computer: { label: "Settings on the computer", w: 1000, h: 700 },
};
type Device = keyof typeof DEVICES;
const PANEL = 330;

function Frame({ id, room, tall }: { id: Device; room: number; tall: number }) {
  const d = DEVICES[id];
  const scale = Math.min(1, room / d.w, tall / d.h);
  return (
    <figure className={`frame ${id}`} style={{ width: d.w * scale, height: d.h * scale }}>
      <iframe
        allow="web-share"
        title={d.label}
        src={id === "computer" ? "/desktop.html" : `/app.html?device=${id}`}
        style={{ width: d.w, height: d.h, transform: `scale(${scale})` }}
      />
    </figure>
  );
}

function Stage() {
  const s = useLab();
  const down = useStore(labError);
  const pairing = usePairing();
  const [target, setTarget] = useState<Target | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [shown, setShown] = useState<"both" | "setup" | Exclude<Device, "computer">>("both");
  const [theme, setTheme] = useState<"system" | "light" | "dark">("system");
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  const [round, setRound] = useState(0);
  useEffect(() => {
    return hear((m) => {
      if (m.type === "target") setTarget(m.target);
    });
  }, []);
  useEffect(() => {
    const f = () => setSize({ w: innerWidth, h: innerHeight });
    addEventListener("resize", f);
    return () => removeEventListener("resize", f);
  }, []);
  const run = (f: Promise<unknown>, ok: string) =>
    void f.then(
      () => setMsg(ok),
      (e) => setMsg(said(e)),
    );
  const room = size.w - PANEL - 96;
  const tall = size.h - 64;
  const phone = Math.min(DEVICES.phone.w, (tall * DEVICES.phone.w) / DEVICES.phone.h, room * 0.36);
  return (
    <div className="stage">
      <aside className="panel">
        <h1>Mobile prototype</h1>
        {down && (
          <p className="warn" role="alert">
            {down}
          </p>
        )}
        {s && (
          <>
            <p>
              {s.fixture ? "These are invented notes." : `A copy of your vault, made ${ago(s.madeAt)}.`} Nothing you do here reaches a real
              vault, so <b>don’t capture anything here you want to keep</b>.
            </p>
            {s.skipped.length > 0 && (
              <details>
                <summary>
                  {s.skipped.length === 1 ? "1 file" : `${fmtCount(s.skipped.length)} files`} couldn’t be read and were left out
                </summary>
                <ul>
                  {s.skipped.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </details>
            )}
            <section>
              <h2>Sync</h2>
              <div className="line">
                <span>Phone is offline</span>
                <Switch
                  label="Phone is offline"
                  on={s.offline}
                  onChange={(on) => run(lab.offline(on), on ? "Offline. Changes on the phone will wait." : "Back online, and synced.")}
                />
              </div>
              <button
                type="button"
                className="btn"
                disabled={s.offline}
                title={s.offline ? "The phone is offline" : "Send what’s waiting and take the desktop’s changes"}
                onClick={() => run(lab.sync(), "Synced.")}
              >
                Sync now
              </button>
              <p className="small">
                {s.queue.length === 1 ? "1 change waiting" : `${s.queue.length} changes waiting`}
                {s.lastSync ? ` · synced ${ago(s.lastSync)}` : ""}
              </p>
            </section>
            <section>
              <h2>Meanwhile, on the desktop</h2>
              <p className="small">{target ? `Last opened: ${target.name}` : "Open a task or a note in a frame first."}</p>
              <button
                type="button"
                className="btn"
                disabled={!target}
                title="Edit the task or note last opened, on the desktop’s copy"
                onClick={() =>
                  run(
                    lab.desktopChange({ path: target!.path, line: target!.line, lineText: target!.lineText }),
                    "Changed on the desktop. The phone finds out at the next sync.",
                  )
                }
              >
                Desktop changed this
              </button>
              {s.received.length > 0 && (
                <ul className="log">
                  {s.received.map((r, i) => (
                    <li key={i} className={r.problem ? "warn" : ""}>
                      {r.label}
                      {r.problem && <small>Not done: the desktop’s version was kept.</small>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
        <p className="small" role="status">
          {msg}
        </p>
        <section>
          <h2>Show</h2>
          <div className="picks" role="group" aria-label="Frames">
            {(["both", "phone", "tablet", "upright", "setup"] as const).map((x) => (
              <button
                type="button"
                className="btn sm"
                key={x}
                aria-pressed={shown === x}
                title="Which frames to show"
                onClick={() => setShown(x)}
              >
                {x === "both" ? "Both" : x === "setup" ? "Sync setup" : DEVICES[x].label}
              </button>
            ))}
          </div>
          <div className="picks" role="group" aria-label="Theme">
            {(["system", "light", "dark"] as const).map((x) => (
              <button
                type="button"
                className="btn sm"
                key={x}
                aria-pressed={theme === x}
                title={`Use the ${x} theme`}
                onClick={() => {
                  setTheme(x);
                  applyTheme(x);
                  say({ type: "theme", theme: x });
                }}
              >
                {x[0].toUpperCase() + x.slice(1)}
              </button>
            ))}
          </div>
        </section>
        <section>
          <button
            type="button"
            className="btn"
            title="Open the app again in each frame, to see its splash screen"
            onClick={() => setRound((n) => n + 1)}
          >
            Show the splash screen
          </button>
        </section>
        <section>
          <h2>Sync setup</h2>
          <p className="small">A mock: the names are invented, and nothing is really paired.</p>
          <div className="picks">
            <button
              type="button"
              className="btn"
              title="Unpair both devices and show the phone beside the computer’s settings"
              onClick={() => {
                setPairing(UNPAIRED);
                setShown("setup");
              }}
            >
              Set up from the start
            </button>
            {(pairing.phone !== "paired" || pairing.tablet !== "paired") && (
              <button type="button" className="btn ghost" title="Pair both devices without the steps" onClick={() => setPairing(PAIRED)}>
                Skip it
              </button>
            )}
          </div>
        </section>
        <section>
          {sure ? (
            <>
              <p className="small">This throws away everything done in both copies.</p>
              <div className="picks">
                <button
                  type="button"
                  className="btn"
                  title="Throw both copies away and make new ones"
                  onClick={() => {
                    setSure(false);
                    setTarget(null);
                    setMsg("Making new copies…");
                    run(
                      lab.restart().then(() => setRound((n) => n + 1)),
                      "New copies made.",
                    );
                  }}
                >
                  Make new copies
                </button>
                <button type="button" className="btn ghost" title="Keep the copies as they are" onClick={() => setSure(false)}>
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="btn ghost" title="Make new copies of the vault" onClick={() => setSure(true)}>
              Start again…
            </button>
          )}
        </section>
      </aside>
      <div className="frames" key={round}>
        {shown === "both" ? (
          <>
            <Frame id="phone" room={phone} tall={tall} />
            <Frame id="tablet" room={room - phone - 32} tall={tall} />
          </>
        ) : shown === "setup" ? (
          <>
            <Frame id="phone" room={phone} tall={tall} />
            <Frame id="computer" room={room - phone - 32} tall={tall} />
          </>
        ) : (
          <Frame id={shown} room={room} tall={tall} />
        )}
      </div>
    </div>
  );
}

followLab();
createRoot(document.getElementById("root")!).render(<Stage />);
