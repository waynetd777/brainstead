---
title: Scheduled jobs
kind: guide
screens: []
order: 15
summary: Let Brainstead write the daily brief and the daily and weekly summaries, prepare the weekly review and check the wiki each day.
---
Jobs run while Brainstead is running, even with its window closed. One missed while the computer slept catches up next time.

## Turn on the summaries
Open [Settings › Automations](app:settings/jobs) and turn on **Brainstead runs the daily and weekly summaries**. Then switch on **Daily summary** (06:30), **Daily brief** (07:00) and **Weekly summary** (Friday 16:00), and change the times if you like. The summaries say what you did; the brief says what changed since the last one, what's due soon and who to chase. They need Read-only off in [Settings › Vault](app:settings/vault).

## Pause the brief while you're away
Set **Away until** in [Settings › Automations](app:settings/jobs) to your first day back. Briefs wait until then, unless something new is due sooner, and that day's covers what you missed. The summaries carry on.

## Hold the summaries for you
To read each summary before it goes into the vault, turn on **Hold the summaries for me** in [Settings › Automations](app:settings/jobs). Each one then waits in [Changes](app:review) until you accept it.

## Prepare the weekly review
In [Settings › Automations](app:settings/jobs), set **Weekly review** to the day and time you do it. **Prepare the weekly review** then reads the week 4 hours before and saves suggestions for each step of the [Weekly review](app:weekly).

## Check the wiki every day
Turn on **Daily check** in [Settings › Automations](app:settings/jobs). Each day it checks the pages that changed for contradictions and makes the fixes; a fix that fails a check is held in [Changes](app:review). To refresh pages whose sources changed too, use the **Ingest** switches in [Settings › AI assistants](app:settings/assistants).

## Run a job now, or undo one
**Run now** runs a job at once and opens its chat in [Ask](app:ask); while it runs, the button becomes **Stop**. **Recent runs** in [Settings › Automations](app:settings/jobs) lists the last summaries, with **Open**, **Show** and **Undo**.
