// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The first thing a new phone or tablet shows: finding the computer, its code, and the first copy.
// A mock (pairing.ts): the search and the copying are only drawn.

import { FormEvent, useEffect, useState } from "react";
import { addressOf } from "./address";
import { Icon } from "../../src/icons";
import { HelpButton } from "./Help";
import { hideSplash } from "../../src/splash";
import { said } from "./lab";
import { find, firstCopy, Found, pair as pairWith, start, thisKind } from "./link";

type Step = "start" | "looking" | "found" | "address" | "code" | "copying" | "done";

export function Setup() {
  const kind = thisKind();
  const [step, setStep] = useState<Step>("start");
  const [digits, setDigits] = useState("");
  const [wrong, setWrong] = useState<string | null>(null);
  const [part, setPart] = useState(0);
  const [all, setAll] = useState<Found[]>([]);
  const [at, setAt] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const computer = at?.name || "your computer";
  useEffect(() => {
    hideSplash();
  }, []);

  const look = () => {
    setStep("looking");
    find()
      .catch(() => [] as Found[])
      .then((f) => {
        setAll(f);
        // Unless they went back meanwhile.
        setStep((s) => (s === "looking" ? "found" : s));
      });
  };
  const choose = (f: Found) => {
    setAt(f);
    setDigits("");
    setWrong(null);
    setStep("code");
  };
  const copy = () => {
    setWrong(null);
    setPart(0);
    setStep("copying");
    firstCopy(setPart)
      .then(() => setStep("done"))
      .catch((e) => setWrong(said(e)));
  };
  const pair = (e: FormEvent) => {
    e.preventDefault();
    if (!at || busy) return;
    setBusy(true);
    pairWith(at, digits)
      .then(copy)
      .catch((e) => {
        setWrong(said(e));
        setDigits("");
      })
      .finally(() => setBusy(false));
  };
  const back = (to: Step) => (
    <button type="button" className="m-link m-center" title="Go back a step" onClick={() => setStep(to)}>
      Back
    </button>
  );

  return (
    <div className="m-app m-setup">
      <HelpButton at="Pair with your computer" />
      <main aria-live="polite">
        {step === "start" && (
          <>
            <Icon name="laptop" size={44} />
            <h1>Bring your notes to this {kind}</h1>
            <p>Brainstead on this {kind} works with Brainstead on your computer. Your notes and tasks stay the same on both.</p>
            <p>They sync over your own Wi-Fi, encrypted, and never through the internet.</p>
            <button type="button" className="m-primary" title="Look for your computer on this Wi-Fi" onClick={look}>
              Find my computer
            </button>
          </>
        )}
        {step === "looking" && (
          <>
            <Icon name="refresh" size={44} className="spin" />
            <h1>Looking for your computer…</h1>
            <p>Keep Brainstead open on it, on the same Wi-Fi as this {kind}.</p>
            {back("start")}
          </>
        )}
        {step === "found" && (
          <>
            <h1>{all.length ? "Choose your computer" : "No computer found"}</h1>
            {!all.length && (
              <p>
                Open Brainstead on the computer, then turn on sync in its <b>Settings › Mobile sync</b>. Both need to be on the same Wi-Fi.
                Some work and guest networks keep devices apart.
              </p>
            )}
            {all.map((f) => (
              <button type="button" key={`${f.host}:${f.port}`} className="m-home" title={`Pair with ${f.name}`} onClick={() => choose(f)}>
                <Icon name="laptop" size={20} />
                <span>{f.name}</span>
                <Icon name="chevright" size={16} />
              </button>
            ))}
            {!all.length && (
              <button type="button" className="m-primary" title="Look for your computer again" onClick={look}>
                Look again
              </button>
            )}
            <button
              type="button"
              className="m-link m-center"
              title="Type the computer’s address instead"
              onClick={() => setStep("address")}
            >
              {all.length ? "It isn’t here" : "Enter its address"}
            </button>
            {back("start")}
          </>
        )}
        {step === "address" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const at = addressOf(String(new FormData(e.currentTarget).get("address")));
              choose({ name: "", ...at });
            }}
          >
            <h1>Enter its address</h1>
            <p>
              Some networks hide computers from phones. Brainstead on your computer shows the address in its <b>Settings › Mobile sync</b>.
            </p>
            <input
              className="m-input"
              name="address"
              aria-label="The computer’s address"
              placeholder="192.168.1.20"
              autoCapitalize="none"
              autoCorrect="off"
              required
              autoFocus
            />
            <button type="submit" className="m-primary" title="Connect to this address">
              Connect
            </button>
            {back("found")}
          </form>
        )}
        {step === "code" && (
          <form onSubmit={pair}>
            <h1>Enter the pairing code</h1>
            <p>
              Open Brainstead on {computer}, then open its <b>Settings › Mobile sync</b> and press <b>Pair a phone or tablet</b>. Type the
              code it shows.
            </p>
            <input
              className="m-input m-code"
              aria-label="Pairing code"
              aria-invalid={!!wrong}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              placeholder="000000"
              value={digits}
              onChange={(e) => {
                setWrong(null);
                setDigits(e.target.value.replace(/\D/g, "").slice(0, 6));
              }}
            />
            {wrong && (
              <p className="m-wrong" role="alert">
                {wrong}
              </p>
            )}
            <button type="submit" className="m-primary" disabled={digits.length < 6 || busy} title="Pair with your computer">
              Pair
            </button>
            {back("found")}
          </form>
        )}
        {step === "copying" && (
          <>
            <Icon name="note" size={44} />
            <h1>Copying your notes</h1>
            <p>The first time takes the longest. Keep Brainstead open until it’s done.</p>
            <div className="m-progress" role="progressbar" aria-label="Copied" aria-valuemin={0} aria-valuemax={100} aria-valuenow={part}>
              <i style={{ width: `${part}%` }} />
            </div>
            {wrong && (
              <>
                <p className="m-wrong" role="alert">
                  {wrong}
                </p>
                <button type="button" className="m-primary" title="Carry on copying from where it stopped" onClick={copy}>
                  Carry on
                </button>
              </>
            )}
          </>
        )}
        {step === "done" && (
          <>
            <Icon name="check" size={44} />
            <h1>You’re ready</h1>
            <p>
              This {kind} syncs whenever it’s on the same Wi-Fi as your computer. Away from it, what you do waits and goes across later.
            </p>
            <button type="button" className="m-primary" title="Open Brainstead" onClick={start}>
              Start
            </button>
          </>
        )}
      </main>
    </div>
  );
}
