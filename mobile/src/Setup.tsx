// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The first thing a new phone or tablet shows: finding the computer, its code, and the first copy.
// A mock (pairing.ts): the search and the copying are only drawn.

import { FormEvent, useEffect, useState } from "react";
import { Icon } from "../../src/icons";
import { hideSplash } from "../../src/splash";
import { COMPUTER, rightCode, setPairing, thisKind } from "./pairing";

type Step = "start" | "looking" | "found" | "address" | "code" | "copying" | "done";

export function Setup() {
  const kind = thisKind();
  const [step, setStep] = useState<Step>("start");
  const [digits, setDigits] = useState("");
  const [wrong, setWrong] = useState(false);
  const [part, setPart] = useState(0);
  useEffect(() => {
    hideSplash();
  }, []);
  useEffect(() => {
    if (step !== "looking") return;
    const t = setTimeout(() => setStep("found"), 1400);
    return () => clearTimeout(t);
  }, [step]);
  useEffect(() => {
    if (step !== "copying") return;
    const t = setInterval(() => setPart((n) => Math.min(100, n + 4)), 110);
    return () => clearInterval(t);
  }, [step]);
  if (step === "copying" && part === 100) setStep("done");

  const pair = (e: FormEvent) => {
    e.preventDefault();
    if (!rightCode(digits)) {
      setWrong(true);
      return setDigits("");
    }
    setPairing({ code: null });
    setPart(0);
    setStep("copying");
  };
  const back = (to: Step) => (
    <button type="button" className="m-link m-center" title="Go back a step" onClick={() => setStep(to)}>
      Back
    </button>
  );

  return (
    <div className="m-app m-setup">
      <main aria-live="polite">
        {step === "start" && (
          <>
            <Icon name="laptop" size={44} />
            <h1>Bring your notes to this {kind}</h1>
            <p>Brainstead on this {kind} works with Brainstead on your computer. Your notes and tasks stay the same on both.</p>
            <p>They sync over your own Wi-Fi, encrypted, and never through the internet.</p>
            <button type="button" className="m-primary" title="Look for your computer on this Wi-Fi" onClick={() => setStep("looking")}>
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
            <h1>Choose your computer</h1>
            <button type="button" className="m-home" title={`Pair with ${COMPUTER}`} onClick={() => setStep("code")}>
              <Icon name="laptop" size={20} />
              <span>{COMPUTER}</span>
              <Icon name="chevright" size={16} />
            </button>
            <button
              type="button"
              className="m-link m-center"
              title="Type the computer’s address instead"
              onClick={() => setStep("address")}
            >
              It isn’t here
            </button>
            {back("start")}
          </>
        )}
        {step === "address" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setStep("code");
            }}
          >
            <h1>Enter its address</h1>
            <p>Some networks hide computers from phones. Your computer shows its address under the pairing code.</p>
            <input
              className="m-input"
              aria-label="The computer’s address"
              placeholder="192.168.1.20"
              inputMode="decimal"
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
              On {COMPUTER}, open <b>Settings › Mobile sync</b> and press <b>Pair a phone or tablet</b>. Type the code it shows.
            </p>
            <input
              className="m-input m-code"
              aria-label="Pairing code"
              aria-invalid={wrong}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              placeholder="000000"
              value={digits}
              onChange={(e) => {
                setWrong(false);
                setDigits(e.target.value.replace(/\D/g, "").slice(0, 6));
              }}
            />
            {wrong && (
              <p className="m-wrong" role="alert">
                That isn’t the code showing now. Check it, or show a new one on your computer.
              </p>
            )}
            <button type="submit" className="m-primary" disabled={digits.length < 6} title="Pair with your computer">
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
          </>
        )}
        {step === "done" && (
          <>
            <Icon name="check" size={44} />
            <h1>You’re ready</h1>
            <p>
              This {kind} syncs whenever it’s on the same Wi-Fi as your computer. Away from it, what you do waits and goes across later.
            </p>
            <button type="button" className="m-primary" title="Open Brainstead" onClick={() => setPairing({ [kind]: "paired" })}>
              Start
            </button>
          </>
        )}
      </main>
    </div>
  );
}
