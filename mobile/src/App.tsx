// Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
// See LICENSE for the full text.
// SPDX-License-Identifier: GPL-3.0-or-later

import { ReactNode, useEffect, useRef, useState } from "react";
import { useInbox, useProjects } from "../../src/gtd";
import { projectName } from "../../src/gtd";
import { Icon } from "../../src/icons";
import { HelpButton } from "./Help";
import { ImageViewerHost } from "../../src/ImageViewer";
import { nav, Place, place, samePlace, Screen } from "../../src/nav";
import { toClarify } from "../../src/needsYou";
import { useStore } from "../../src/store";
import { hideSplash } from "../../src/splash";
import { tasksFailed, useAllTasks, VIEWS } from "../../src/taskModel";
import { Toasts } from "../../src/Toast";
import { CaptureSheet, draftShared } from "./CaptureSheet";
import { labError } from "./lab";
import { useMedia, WIDE, WIDER } from "./media";
import { ClarifyPane, chosenItem, itemId } from "./Clarify";
import { Menu } from "./Menu";
import { firstProject, ProjectPage, ProjectsPage } from "./Projects";
import { InboxPage, ListPage, listName, ListsPage, TodayPage } from "./Lists";
import { Note } from "./Note";
import { SearchPage } from "./SearchPage";
import { SyncButton, SyncSheet } from "./SyncSheet";
import { followShared } from "./shared";
import { TaskPane, TaskSheet } from "./TaskSheet";
import { chosenTask, findChosen } from "./tasks";

/** Nothing chosen beside the list. */
const letGo = () => {
  chosenTask.set(null);
  chosenItem.set(null);
};

/** The screen, and which of the task lists: typing in Search isn't another place. */
const listOf = (p: Place) =>
  p.screen === "tasks" ? `tasks:${p.q ?? DEFAULT_LIST}` : p.screen === "projects" ? `projects:${p.path ?? ""}` : p.screen;

const TABS: { screen: Screen; label: string; icon: string }[] = [
  { screen: "today", label: "Today", icon: "today" },
  { screen: "inbox", label: "Inbox", icon: "inbox" },
  { screen: "tasks", label: "Tasks", icon: "tasks" },
  { screen: "projects", label: "Projects", icon: "project" },
  { screen: "search", label: "Search", icon: "search" },
];
/** A phone's bar has room for four: Tasks and Projects are the sides of To do there (Sides). */
const PHONE_TABS = TABS.filter((t) => t.screen !== "projects").map((t) => (t.screen === "tasks" ? { ...t, label: "To do" } : t));
const DEFAULT_LIST = "next";

export function App() {
  const now = useStore(place).place;
  const wide = useMedia(WIDE);
  const wider = useMedia(WIDER);
  const down = useStore(labError);
  const inbox = useInbox();
  const toClear = toClarify(inbox ?? []);
  const [sheet, setSheet] = useState<"capture" | "sync" | null>(null);
  // A note lies over the page it was opened from, which keeps its place; a tablet shows both,
  // until another screen or list is opened.
  const [under, setUnder] = useState<Place>(now.screen === "doc" ? { screen: "today" } : now);
  const [note, setNote] = useState<Place | null>(now.screen === "doc" ? now : null);
  if (now.screen === "doc" && (!note || !samePlace(note, now))) setNote(now);
  if (now.screen !== "doc" && !samePlace(under, now)) {
    setUnder(now);
    if (listOf(under) !== listOf(now)) setNote(null);
  }

  // Beside the list goes whichever was opened last, a task or a note.
  /** Counts what's been shared in, so a Capture sheet already open takes it too. */
  const [given, setGiven] = useState(0);
  useEffect(() => {
    return followShared((text) => {
      draftShared(text);
      chosenTask.set(null);
      setSheet("capture");
      setGiven((n) => n + 1);
    });
  }, []);
  const all = useAllTasks();
  // The splash stays until there's something to show: the tasks, or why there are none.
  const failed = useStore(tasksFailed);
  const ready = !!all || !!failed || !!down;
  useEffect(() => {
    if (ready) hideSplash();
  }, [ready]);
  const chosen = useStore(chosenTask);
  const itemKey = useStore(chosenItem);
  const item = wide && itemKey ? inbox?.find((i) => itemId(i) === itemKey) : undefined;
  const task = chosen && all ? findChosen(all, chosen) : undefined;
  // Where a note lies over the page, what was chosen there is still chosen when it's closed.
  useEffect(() => {
    if (now.screen === "doc" && wider) letGo();
  }, [now, wider]);
  // Another screen or list starts with nothing chosen.
  const where = listOf(under);
  useEffect(() => letGo, [where]);
  const page = useRef(under);
  useEffect(() => {
    page.current = under;
  });
  // Off the note, so that opening the same one again is a move.
  useEffect(() => {
    if ((chosen || itemKey) && place.get().place.screen === "doc") nav.go(page.current);
  }, [chosen, itemKey]);

  // An upright tablet has no room for both: the note takes the page's place, as on a phone.
  const over = !wider && now.screen === "doc";
  // Its search results have nothing to show beside them, so they get the width too.
  const beside = wide && (wider || under.screen !== "search");
  const list = under.screen === "tasks" ? under.q : undefined;
  // A phone goes from the lists to one of them; a tablet always shows one.
  const shownList = under.screen === "tasks" ? (list ?? (wide ? DEFAULT_LIST : undefined)) : undefined;
  // The same for projects, where the list has a column of its own.
  const projects = useProjects();
  const columns = wide && wider;
  const project = under.screen === "projects" ? (under.path ?? (columns ? firstProject(projects) : undefined)) : undefined;
  const up = wide ? (project && !columns ? "projects" : null) : project ? "projects" : list ? "tasks" : null;
  const title = project
    ? projectName(project)
    : under.screen === "tasks"
      ? shownList
        ? listName(shownList)
        : "Tasks"
      : (TABS.find((t) => t.screen === under.screen)?.label ?? "Today");

  let body: ReactNode;
  if (under.screen === "search") body = <SearchPage asked={under.q} />;
  else if (under.screen === "tasks") body = shownList ? <ListPage id={shownList} /> : <ListsPage />;
  else if (under.screen === "projects") body = project ? <ProjectPage path={project} /> : columns ? null : <ProjectsPage />;
  else if (under.screen === "inbox") body = <InboxPage />;
  else body = <TodayPage />;

  const capture = (
    <button type="button" className="m-add" aria-label="Capture" title="Capture a task or a thought" onClick={() => setSheet("capture")}>
      <Icon name="plus" size={26} />
    </button>
  );
  const tab = (t: (typeof TABS)[number]) => (
    <button
      type="button"
      key={t.screen}
      className="m-tab"
      aria-current={under.screen === t.screen || (!wide && t.screen === "tasks" && under.screen === "projects") ? "page" : undefined}
      title={t.label}
      onClick={() => nav.go(t.screen)}
    >
      <Icon name={t.icon} size={24} />
      <span>{t.label}</span>
      {t.screen === "inbox" && toClear > 0 && <i aria-label={`${toClear} to clarify`}>{toClear}</i>}
    </button>
  );

  return (
    <div className={`m-app ${wide ? "wide" : ""}`}>
      {down && (
        <p className="m-down" role="alert">
          {down}
        </p>
      )}
      <div className="m-panes">
        {wide && under.screen === "tasks" && wider && (
          <nav className="m-pane m-lists" aria-label="Task lists">
            <header className="m-bar">
              <h1>Tasks</h1>
            </header>
            <div className="m-scroll">
              <ListsPage chosen={shownList} />
            </div>
          </nav>
        )}
        {columns && under.screen === "projects" && (
          <nav className="m-pane m-lists" aria-label="Projects">
            <header className="m-bar">
              <h1>Projects</h1>
            </header>
            <div className="m-scroll">
              <ProjectsPage chosen={project} />
            </div>
          </nav>
        )}
        <main className={`m-pane m-main ${wide && !beside ? "full" : ""}`} inert={over}>
          <header className="m-bar">
            {up && (
              <button
                type="button"
                className="m-icon"
                data-back
                aria-label={up === "tasks" ? "All lists" : "All projects"}
                title={up === "tasks" ? "All lists" : "All projects"}
                onClick={() => nav.go(up)}
              >
                <Icon name="back" size={24} />
              </button>
            )}
            <h1 className={project ? "m-name" : undefined}>{title}</h1>
            <SyncButton onOpen={() => setSheet("sync")} />
            <HelpButton at={HELP[under.screen] ?? "Today"} />
          </header>
          {!wide && !up && (under.screen === "tasks" || under.screen === "projects") && <Sides on={under.screen} />}
          {wide && !wider && under.screen === "tasks" && (
            <div className="m-listpick">
              <Menu
                label="List"
                title="Choose a task list"
                choices={VIEWS}
                value={shownList!}
                onPick={(q) => nav.go({ screen: "tasks", q })}
              />
            </div>
          )}
          <div className="m-scroll" key={`${under.screen}:${shownList ?? project ?? ""}`}>
            {body}
          </div>
        </main>
        {beside && (
          <section className="m-pane m-reading" inert={over}>
            {item ? (
              <ClarifyPane key={itemKey} i={item} />
            ) : task ? (
              <TaskPane t={task} />
            ) : note && wider ? (
              <Note at={note} back={false} />
            ) : (
              <p className="m-empty">
                {under.screen === "search"
                  ? "Choose a note to read it here."
                  : under.screen === "inbox"
                    ? "Choose an item to clarify it here."
                    : "Choose a task to see it here."}
              </p>
            )}
          </section>
        )}
        {over && note && (
          <section className="m-pane m-over">
            <Note at={note} back />
          </section>
        )}
      </div>
      <nav className="m-tabs" aria-label="Main">
        {wide ? (
          <>
            {capture}
            {TABS.map(tab)}
          </>
        ) : (
          <>
            {PHONE_TABS.slice(0, 2).map(tab)}
            {capture}
            {PHONE_TABS.slice(2).map(tab)}
          </>
        )}
      </nav>
      {sheet === "capture" && <CaptureSheet key={given} onClose={() => setSheet(null)} />}
      {!wide && task && <TaskSheet t={task} onClose={() => chosenTask.set(null)} />}
      {sheet === "sync" && <SyncSheet onClose={() => setSheet(null)} />}
      <ImageViewerHost />
      <Toasts />
    </div>
  );
}

/** The guide's section for each screen (docs/mobile.md). */
const HELP: Partial<Record<Place["screen"], string>> = {
  today: "Today",
  inbox: "Inbox",
  tasks: "Tasks",
  projects: "Projects",
  search: "Search",
  doc: "Notes",
};

/** The two sides of a phone's To do. */
function Sides({ on }: { on: "tasks" | "projects" }) {
  return (
    <div className="m-seg m-sides" role="group" aria-label="Show">
      <button type="button" aria-pressed={on === "tasks"} title="Show the task lists" onClick={() => nav.go("tasks")}>
        Tasks
      </button>
      <button type="button" aria-pressed={on === "projects"} title="Show your projects" onClick={() => nav.go("projects")}>
        Projects
      </button>
    </div>
  );
}
