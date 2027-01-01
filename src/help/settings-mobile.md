---
title: Settings › Mobile sync
kind: screen
screens: [settings/mobile]
order: 36
summary: Keep Brainstead on your phone and tablet the same as this computer, over your own network.
---
Brainstead on a phone or tablet is a companion to this computer: capture, clear the Inbox, work through tasks and projects, search, and read or share your notes. It keeps a copy of the vault, so it works anywhere, and syncs whenever it's on the same network as this computer. The **?** at the top of each of its screens has its own short help.

## Pair a phone or tablet
1. In Brainstead on this computer, open Settings › Mobile sync and turn on **Sync with phones and tablets**.
2. Press **Pair a phone or tablet**. A six-digit code shows for two minutes. On Windows, the first time, a **Windows Security Alert** asks about Brainstead: tick both private and public networks and click **Allow access**.
3. On the phone or tablet, open Brainstead, tap **Find my computer**, choose this computer and type the code. The first copy takes the longest; keep Brainstead open there until it's done.

If it doesn't find this computer, tap **It isn't here** and type the address shown under the code.

## If it can't find this computer
A paired phone or tablet finds this computer again by itself when you both move to another network. Some work and guest networks hide computers from phones. On those, open the sync panel on the phone, tap **Can't find it? Enter its address** and type **This computer's address**, shown here under Phones and tablets. The address changes with the network.

On Windows, its firewall may be blocking Brainstead, which happens if that alert was cancelled or missed. In the Start menu, search for **Allow an app through Windows Firewall**, click **Change settings**, tick **Brainstead** with both **Private** and **Public**, and click **OK**.

If nothing answers there either, the network keeps devices apart altogether. Syncing then needs another network, such as the phone's own hotspot. What you do on the phone waits until then.

## When it syncs
While Brainstead is open on the phone or tablet, it sends what you do there within a couple of seconds, and looks for changes made here every 15 seconds. It also syncs when you open it, and sends anything waiting as you leave it. It doesn't sync while it's closed. **Sync now**, in its sync panel, is for when you don't want to wait.

## What syncs
- Notes, tasks, projects, the wiki and images. Emails, chats and other captures go too while they wait in your [Inbox](app:inbox), and leave the phone once they're dealt with. **Include sources** adds the rest of `sources/`, which is off to begin with because it's usually the largest part of a vault. Turning it off again removes them from the phone at its next sync.
- What you do on the phone is done here at the next sync, and listed in [Changes](app:review) under the device's name, where you can revert it.
- This computer's files win. If a task or note was changed here first, the phone's change isn't made, and the phone says so.
- Folders left out in [Settings › General](app:settings/general) don't go. A file this computer can't read, such as one still in the cloud, can't go either: the phone's sync panel says how many.
- Some things are only on this computer: changes held for you, suggestions, the weekly review, daily drafts and anything else an assistant does.
- While Brainstead is read-only, what's done on the phone waits there.
- Brainstead has to be open on this computer, in the menu bar at least.

## Is it safe?
Everything sent is encrypted with a key that only the two devices have, agreed when you type the code. Nothing goes through the internet or a server, and this computer answers only addresses on the local network. On the phone or tablet the notes are in Brainstead's own private storage and are left out of its backups.

Pairing also locks Brainstead there: it asks for Face ID, a fingerprint or the device's passcode when it's opened, or come back to after a minute away. Turn that off with **Lock Brainstead** in its sync panel. A device with no passcode of its own can't be locked this way.

## Add from another app
Share a link or some text from any app and choose **Brainstead**. On an iPhone or iPad a small panel asks whether it's a task or a thought; it goes into the Inbox when you next open Brainstead there. On Android it opens Brainstead's Capture with the words filled in. A link is named after its page.

## Clear the Inbox
A task or thought in the Inbox has the same choices as on this computer, **File as reference** among them: it's added to the end of a note you pick, or starts a new one. Its words can be changed there too.

An email, chat or other capture can be read there, made a task or a project, kept in Sources or moved to the Trash. A PDF, a picture or another file that isn't text shows by name, to open here. Ingesting, drafting a reply and making a meeting note are done on this computer.

## Share a note
Open a note on the phone and tap the share button. **PDF** has the same looks as here, portrait or landscape, with narrow margins; **Markdown** is the note's own file, without its pictures. On Android, **Save to this device** puts the file in Downloads; on an iPhone or iPad, use **Share**, then **Save to Files**.

## Remove a phone or tablet
**Remove** stops a device from syncing. It can't reach out and delete what's already there: to do that, tap **Unpair** on the device itself, in its sync panel.
