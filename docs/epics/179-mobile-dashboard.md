# E179 A dashboard for the computer on the phone

Milestone: standalone (Mobile). Depends on: E178.

## Goal

After picking a computer, the phone opened on the project list. Nothing said how the computer
itself was doing until Status was opened, and even there it was a CPU bar, a memory bar and a line
for the network. The AI usage was in dollars only, and the phone never said which address the
computer had.

Now the first tab is a dashboard, like the desktop's. It says which computer this is, what it runs
and how long it has been up, shows CPU, memory and the graphics card as rings, the last two minutes
of activity as a chart, the network with the computer's public and local addresses, and how many AI
tokens went through today, this week and this month, split by provider.

## Design

- Two new manage methods, both `core` reads:
  - `dashboard.live`, every 4 seconds while the tab is open: CPU (total, per core, temperature),
    memory, network rates, graphics cards, disks and pings, from the same shared sample the
    desktop's dashboard draws.
  - `dashboard.info`, on open and once a minute: the computer's name, system, version, chip and
    uptime, its local addresses per adapter, its public address and country (the desktop's cached
    lookup, so nothing new goes out), the AI tokens and cost summed over the providers that answered,
    a 14-day token series, each provider's share, and how many agents work or wait.
- `status.system` keeps sending only what the status bar needs.
- The core keeps the last 30 samples (two minutes) for the charts and does every label, so both
  phones read the same.
- A computer on an older Runova answers neither method. The dashboard then says so, and its rings
  fall back to `status.system`.
- The bar is Dashboard, Projects, CLIs, Inbox and Pipelines. Status moves to the side menu.
- Tapping a local or public address copies it. The tokens card opens Status, where the limits are.
  The tiles open Projects and CLIs.

## Acceptance

- [x] AC1 The device screen opens on the dashboard, and Status is in the side menu
- [x] AC2 CPU, memory and the graphics card show as rings that turn amber at 75% and red at 90%
- [x] AC3 The last two minutes of CPU, memory and network show as a chart
- [x] AC4 The public and local addresses show, and a tap copies one
- [x] AC5 Today's, this week's and this month's AI tokens show, with each provider's share
- [x] AC6 A computer on an older Runova gets a note and still shows its CPU and memory
- [ ] AC7 Tried on a real phone

## Status

The desktop methods, the core and the Android screens are tested. A project tab asked for with no
project open still lands on the project list. The iOS screens and `DashboardTests.swift` are written
to match but have never been compiled; the Mac CI will be the first to build them.
