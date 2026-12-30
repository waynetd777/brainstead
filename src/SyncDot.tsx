// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

// The top bar's sync dot, for Teams, Outlook and Slack (each when its sync is on): green when they
// are handing over a live sign-in, amber when something needs the user (gone stale, signed out, an
// old extension), grey when not signed in. Shown only while a sync is on. Clicking it opens
// Settings › Teams, Outlook & Slack.

import { useEffect, useState } from "react";
import { api, SlackSignIn, SyncSignIn } from "./api";
import { nav } from "./nav";
import { hasSync } from "./platform";
import { Store, settings, useStore } from "./store";
import { mailOn, syncStatus } from "./syncStatus";

/** Screenshot mode: a sign-in state to show instead of the real one (scene.ts `syncDot`). */
export const sceneSignIn = new Store<SyncSignIn | null>(null);

export function SyncDot() {
  const st = useStore(settings);
  const teams = !!st.syncEnabled;
  const mail = mailOn(st);
  const slackOn = !!st.syncSlack;
  const on = (teams || mail || slackOn) && hasSync;
  const scene = useStore(sceneSignIn);
  const [signIn, setSignIn] = useState<SyncSignIn | null>(null);
  const [slack, setSlack] = useState<SlackSignIn | null>(null);
  useEffect(() => {
    if (!on || scene) return;
    const check = () => {
      void api
        .syncSignInState()
        .then(setSignIn)
        .catch(() => setSignIn(null));
      void api
        .slackSignInState()
        .then(setSlack)
        .catch(() => setSlack(null));
    };
    check();
    // A hand-over arrives through the extensions' helper, not this window, so check now and then.
    const timer = window.setInterval(check, 60_000);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [on, scene]);
  if (!on) return null;
  const { tone, text } = syncStatus(scene ?? signIn, { teams, mail }, slackOn && !scene ? slack : undefined);
  return (
    <button
      type="button"
      className="ibtn syncdot"
      aria-label={text}
      title={`${text} Click for Settings › Teams, Outlook & Slack.`}
      onClick={() => nav.go({ screen: "settings", pane: "sync" })}
    >
      <span className={`d ${tone}`} />
    </button>
  );
}
