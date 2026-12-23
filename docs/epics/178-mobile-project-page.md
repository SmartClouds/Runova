# E178 The project page on the phone

Milestone: standalone (Mobile). Depends on: E173.

## Goal

On the phone a project was something to pick on the first tab before the CLIs or Git tab made
sense. Git showed one project's changes without saying which project, and Tasks said "Choose a
project" from the More list. Seeing another project's Git meant going back to Projects, picking
it, and finding the Git tab again.

Now a project opens to its own page, as on the desktop. Its name and picture sit at the top, with
its CLIs, Git, Pipelines and Tasks as tabs right under them. A tap on the name opens a switcher with
every project, so the next one's Git is two taps away and the tab stays the same. The CLIs tab of
the bar keeps every project's CLIs, and Git and Tasks leave the bar and the More list, since they
only mean something inside a project.

## Design

- The core works out `AppView::project_page` before every publish, as it does the CLIs list: the
  project open (from the projects in use or the archive), its sections, the projects to switch
  to (pinned first, no archive), and what runs in each project.
- Sections: CLIs, Git, Pipelines (only with a repository) and Tasks. CLIs carries a count and is
  marked when one waits for an answer. Pipelines carries the project's run state from the
  overview, so a failure shows before the tab is opened. Each has words for a screen reader.
- `Engine::open_project` opens the page, or closes it with `None`. It chooses the project and
  makes the pipelines the project's own, not the overview's.
- Each project row in the list and the switcher says what runs in it: "1 needs input" in amber, or
  "2 CLIs" in green, in place of its description.
- The page keeps its tab while switching. Back, or Projects in the bar, closes the page and lets the
  project go, so the CLIs tab shows every project again.
- Opening a project from its menu or from a CI badge goes straight to that tab of the page.
- The bar is Projects, CLIs, Status, Inbox and More. The Inbox takes Git's place, since the
  phone is where a waiting agent or a failed run is noticed first.
- The tab ids carry the page's tab ("project", "project/git" and so on). "git" and "tasks" still
  open the page on those tabs, for anything that remembers the older names.
- "New CLI" on the CLIs tab starts one in the project. The computer answers `clis.choices` with the
  AI CLIs installed on it, the project's usual one first, and `clis.start` opens the one picked in
  the project's folder, with a tab on the desktop. The phone then shows its terminal. Both need the
  terminal permission. A computer with an older Runova is asked for its update.

## Acceptance

- [x] AC1 A project opens to a page with its CLIs, Git, Pipelines and Tasks as tabs
- [x] AC2 The tabs say how many CLIs run, whether one waits, and how the pipelines stand
- [x] AC3 The switcher opens another project on the same tab, without going back
- [x] AC4 Each project in the list and the switcher says what is running in it
- [x] AC5 Git and Tasks are no longer tabs of their own, and the CLIs tab shows every project
- [ ] AC6 Tried on a real phone
- [x] AC7 A new CLI can be started in the project from its page, and opens on the phone

## Status

The core and the Android screens are tested. The iOS screens are written to match but have never
been compiled.
