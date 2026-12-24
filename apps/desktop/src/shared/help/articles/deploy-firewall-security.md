---
title: Deploy firewall and security
category: Deploy
order: 60
summary: Change a server's firewall rules with a safety net that undoes mistakes, and use the Security center to harden SSH, make backups, restore them and export the audit trail.
keywords: firewall, ufw, firewalld, ports, rules, safe apply, lockout, security, hardening, ssh, password login, password guessing, brute force, ssh sign-ins, new place, known places, sign-in alert, trusted networks, block address, auto-block, backup, restore, audit, checklist, exposure, make private, cloudflare origin lock
route: /deploy
---

The **Firewall** and **Security** sections of a server's page in Deploy let you control who can reach the server and keep an eye on how safe it is. Firewall changes are staged, reviewed and applied with a countdown, so a bad rule cannot lock you out for long. The Security section holds a checklist with one-click fixes, users, devices, the audit trail, backups and the connection settings.

Both sections talk to the Runova server core on the server, so the server needs its core installed and you need to be signed in to it. See [Deploy servers and setup](deploy-servers-setup.md) if you have not done that yet.

## Where to find it

Click **Deploy** in the sidebar under Ship, pick a server in the rail on the left, then click **Firewall** or **Security** in the section strip above the content. You can also open them from the command palette by typing Deploy. If you are not signed in to the server's core, both sections ask you to sign in first.

## Roles and what they allow

Everyone who is signed in can read the Firewall section. Changes need more.

| Action | Role needed |
| --- | --- |
| See the firewall, rules, history and exposure | Any role (Viewer and up) |
| Make a container private from the Exposure card | Operator or higher |
| Add, edit or remove rules, turn the firewall on or off, keep or revert a change | Admin or higher |
| Security checklist and audit trail | Admin or Owner |
| See SSH sign-in attempts and blocked addresses | Any role (Viewer and up) |
| Block or unblock an address from SSH, change how guessing is watched | Admin or higher |
| Turn auto-block for SSH guessers on or off | Owner, after confirming the password |
| See recent SSH sign-ins | Any role (Viewer and up) |
| Change who hears about SSH sign-ins | Owner, after confirming the password |
| See server changes and check now | Admin or Owner |
| Say "This was me" for a server change, or undo an added SSH key | Admin or Owner, after confirming the password |
| See suspicious processes and a container's processes, Kill a process, Stop its container, Mark reviewed | Admin or Owner |
| Change how sshd lets people in (SSH fixes), Users tab, Backups tab | Owner |

The core checks the role again on every call, so the buttons you cannot use are hidden or disabled with a hint.

## The Firewall section


![The Firewall section of the DevHost server with its rules.](images/deploy-firewall-section.webp)
### The status card

The card at the top says **Firewall on** or **Firewall off** with a lock icon and a short sentence. If the server has neither ufw nor firewalld, it says **No firewall found**. Next to it you see these facts:

- **Backend**: ufw or firewalld (with the zone name for firewalld).
- **Incoming**: the default for incoming traffic (Allow, Deny or Reject). Admins can change it from a dropdown (**Deny by default** is the safe choice). Changing it stages a change, it does not apply it yet.
- **Outgoing**: the default for outgoing traffic.
- **IPv6**: whether IPv6 is filtered too.
- **SSH ports**: the ports sshd really listens on. The guard that protects you from lockouts uses these.

Admins also get a **Turn on** or **Turn off** button. Turning the firewall off asks you to type the server name to confirm, then stages the change for review. Warnings from the server (for example a rule the app cannot read) show under the card.

### Staged changes

Nothing you do in the Firewall section reaches the server straight away. Every add, edit, remove, default change and on/off switch is staged first. A blue bar called **N changes staged, not applied yet** lists each change in one line. You can:

- Click the small button on a line to take that change out.
- Click **Discard** to drop all of them.
- Click **Review and apply** to open the review dialog.

### The rules table

The **Rules** card lists the rules in order, because the first rule that matches decides. Each row shows the action (Allow, Deny, Reject or Limit), the ports, the protocol, the source and a comment. Hover the source to see whether the rule covers IPv4, IPv6 or both. Outgoing rules are marked "(outgoing)".

Admins (while no change is waiting for confirmation) can:

- Click **Add rule** to stage a new rule.
- Click the pencil on a row to edit it. An edit is staged as removing the old rule and adding the new one.
- Click the trash icon to stage the removal. The row stays in the list, struck through and marked "Will be removed", with a **Keep** button to take the removal back.

Rules the app cannot manage (added by hand, or firewalld services) show **Read only** with a hint explaining why.

### Add or edit a rule

The **Add a rule** (or **Edit rule**) dialog has these fields:

- **Action**: Allow (lets the traffic in), Deny (drops it without an answer), Reject (turns it away with an answer) or Limit (lets it in, but blocks an address that connects 6 times in 30 seconds).
- **Protocol**: TCP, UDP or Any.
- **Ports**: a single port such as `8080`, or a range such as `6000-6007`.
- **Source**: leave empty for anywhere, or type an address such as `203.0.113.7` or a network such as `10.0.0.0/8`. It is checked as you type.
- **Comment**: what the rule is for.

Click **Stage the rule** (or **Stage the edit**). The dialog shows an error under the form if something is invalid.

### Presets

The **Presets** card offers ready-made rules for SSH (on the ports sshd really uses), HTTP, HTTPS and common databases. Click **Stage** next to one to add its rules. A preset that is already allowed from anywhere shows **Open** instead. Database presets open the rule dialog first, with a hint that they are best kept to your own network, so you do not open a database to the whole internet.

### Review and apply

Click **Review and apply** to open **Review the firewall change**. It shows:

- A summary of the change.
- The exact commands the server will run.
- What the firewall will look like afterwards (on or off, default for incoming, number of rules) and any notes.
- A lock icon and a note if the change asks for your password again.

The dialog tells you how many seconds you will have to keep the change (60 by default). Click **Apply** to go ahead, or **Cancel**.

#### The SSH guard

If the change could cut off this computer's SSH access (for example, removing the SSH rule or turning the default to deny without allowing SSH), a red box says **This could lock this computer out of SSH** and lists the reasons. The button becomes **Apply anyway** and stays disabled until you type the phrase shown in the box. Even then, the countdown below still protects you.

### Keep or revert (the countdown)

After you apply, the change is live but on probation. A banner with a clock counts down:

- **Keep changes** opens a brand-new SSH connection to the server as a test and, if it works, makes the change permanent. A new login still getting in is the proof you are not locked out.
- **Revert** puts the old rules back right away.
- If the clock reaches zero, or the server cannot be reached, the server puts the old rules back by itself.

If keeping fails, the countdown keeps running and the server's own timer still reverts the change. People who are not Admins see the countdown and a note saying who it is waiting on. When a change ends because nobody kept it, a toast says so.

### Change history

The **Change history** card lists every change set, newest first: what it did, who made it, from which address, and how it ended (**Kept**, **Reverted**, **Rolled back: nobody kept it in time**, **Rolled back when the core restarted**, **Failed** and so on). Click a row to see the date and the exact commands it ran. A change applied by overriding the guard shows an **SSH check overridden** tag.

### Exposure

The **Exposure** card answers "what can be reached on this server?". It has two lists:

- **Listening ports**: every listening socket with its address, port, protocol, the program behind it, who can reach it (**Public**, **Private network** or **This machine only**) and what the firewall does with it (**Open**, **Some sources**, **Blocked**, **Firewall off** and so on).
- **Container ports**: every port Docker publishes. Docker publishes ports around the host firewall, so these are marked **Bypasses the firewall** when they listen on all addresses. The card explains this and suggests making them private and serving them through Websites.

#### Make private

Next to a publicly reachable container port there is a **Make private** button (Operator or higher).

- For a container that belongs to a Runova app, it asks for confirmation, then redeploys the app as a new revision with the service bound to `127.0.0.1`. You can follow the deploy in Apps, and when it is live the card links you to Websites to put it on a domain.
- For a container started some other way (plain `docker run`, or a compose project that was not deployed from Runova), a dialog shows the exact change to make where it was defined, with a **Copy the change** button.

### Cloudflare-only origin

If a server's sites sit behind Cloudflare, the Firewall section also has a **Cloudflare-only origin** card. It either runs a **Cloudflare Tunnel**, which closes ports 80 and 443 altogether and can limit or close SSH too, or locks the ports to Cloudflare's address ranges. Both are described in [Cloudflare](cloudflare.md). Their changes are normal firewall change sets, so the countdown banner covers them too. A change made with SSH closed is kept over a new connection through the core domain instead of SSH.

### Open the firewall fix from the checklist

The Security checklist item **Firewall on** has a **Turn on the firewall** button. It jumps to the Firewall section, stages SSH's own rules if they are missing, then stages turning the firewall on and opens the usual review. This avoids locking yourself out while enabling it.

## The Security section

The Security section is split into tabs. Which tabs you see depends on your role.

| Tab | Who sees it |
| --- | --- |
| **Checklist** | Admin, Owner |
| **SSH sign-ins** | Everyone |
| **Changes** | Admin, Owner |
| **Processes** | Admin, Owner |
| **Users** | Owner |
| **Devices and sessions** | Everyone |
| **Audit trail** | Admin, Owner |
| **Backups** | Owner |
| **Connection** | Everyone |

If you are not signed in to the core, you see only a sign-in card, plus (for servers you reach over SSH) a **Restore a backup over SSH** button. That is the way back when nobody can sign in to a core any more.

### The security checklist

The **Security checklist** card shows a score ring and a list of items. Each arc of the ring is one item, sized by how much it matters. The headline says how many things are left to fix, or **Nothing left to fix**. **Check again** reruns the checks. The status of each item is written as a word (**Done**, **Worth fixing**, **Needs fixing**, **Not checked**) as well as an icon.

The items are:

| Item | What it checks | Fix button |
| --- | --- | --- |
| **Firewall on** | ufw or firewalld is active | **Turn on the firewall** |
| **SSH password login off** | sshd only accepts keys | **Turn off passwords** |
| **Root signs in with a key only** | PermitRootLogin does not allow passwords | **Keys only for root** |
| **Automatic security updates** | unattended-upgrades or dnf-automatic is on | **Turn on** |
| **No reboot waiting** | no installed update needs a reboot | **Open Overview** |
| **No unexpected public ports** | only SSH and web ports are reachable from anywhere | **Review in Firewall** |
| **Certificates healthy** | no certificate expired or close to ending | **Renew now** |
| **Server core up to date** | the core matches the release this app installs | **Update the core** |
| **Two-factor for every Owner** | every Owner has two-factor on | **Turn on two-factor** |
| **Container ports kept private** | no running container publishes a port past the firewall (web ports 80 and 443 are fine) | **Bind to 127.0.0.1** for a Runova app, **How to fix** otherwise |
| **No container holds the Docker socket** | no container mounts `/var/run/docker.sock` (read-only does not help) | **How to fix** |
| **Containers kept apart from the server** | no container runs privileged or with `pid: host`; `network_mode: host` is worth fixing | **How to fix** |
| **No dangerous capabilities** | no container adds `SYS_ADMIN`, `SYS_MODULE` and the like | **How to fix** |
| **Containers run as a user** | containers do not run as root | **How to fix** |

Every fix shows what it will change before it runs:

- **Automatic security updates** asks to confirm, installs the tool if it is missing and has it install security updates every day. It runs as a job you can follow in Overview.
- **Renew now** orders each certificate again from Let's Encrypt. The sites keep serving the current certificate until the new one is in. Follow the jobs in Websites.
- **Open Overview** takes you to the Overview section, where you can reboot.
- **Update the core** opens the install panel to update the core (not available for the development host).
- **Turn on two-factor** opens the two-factor dialog, see [Deploy servers and setup](deploy-servers-setup.md#two-factor-sign-in).
- Fixes need a role: SSH fixes need Owner, the others need Admin or Owner.

### Container checks

Docker writes its own firewall rules, so a port a container publishes on every address is open to the internet even with ufw on. The five container items look at every container on the server, the ones Runova deployed and the ones it did not.

- **Show N containers** under an item lists the containers behind it, worst first. Each row names the container, the app it belongs to (**App shop**, or **Not from Runova**) and one sentence on the risk. A stopped container still counts, one step lower, since the setting comes back when it starts.
- **Bind to 127.0.0.1** appears on a port row of an app Runova deployed. It first shows the exact change: each binding before and after, the override file the core writes, the websites that keep working through 127.0.0.1, and what stops working. When no website in Websites serves the port, people probably open the app on it directly, and you have to tick that they may lose that before **Bind and deploy**. The app is then deployed again as a new revision, and the item follows the deploy until it is live. Ports the server needs itself (80, 443, the direct TLS port and the core's own ports) are refused in the preview.
- **How to fix** shows the compose lines to change, removed lines in red and added lines in green, with **Copy the lines**. For a container started with `docker run`, it shows the flag to drop or change instead.
- The eye button ignores a container (or a whole item without containers) after you say why. Ignored rows and items stay in the list, faded, with the reason and who ignored it, and they no longer count in the score. Every ignore and every **Stop ignoring** goes in the audit trail. Ignoring needs Admin or Owner.

### SSH hardening fixes

The two SSH fixes (**Turn off passwords** and **Keys only for root**) cannot lock you out, because of how they work:

1. The **Review the SSH change** dialog shows the exact file the core writes, the commands it runs in order, and whether the core could prove that this computer signs in with a key. If key login is not proven, **Apply** stays off and the core refuses anyway.
2. After **Apply**, sshd runs the new settings but the change is on probation, with its own countdown banner: **Keep the SSH change?**
3. **Keep the change** signs in once more with the key over a new connection, under the new settings. **Revert** puts the old settings back. At zero the server puts the old settings back by itself.

Open SSH sessions stay open, only new logins get the new settings. Only an Owner can keep or revert it.

### SSH sign-ins

Every server on the internet gets SSH password guessing. The core reads sshd's log (the journal, or `/var/log/auth.log` and `/var/log/secure` when there is no journal) and counts every wrong password by address and by the user name tried. It picks up where it stopped after a restart and follows the log through rotation.

The **SSH sign-ins** tab shows:

- How many wrong passwords came in over the last 24 hours and the last 7 days.
- The addresses behind them, with their country and when each last tried. An address that is blocked says so and when the block ends.
- The user names they tried, such as `root`, `admin` or `oracle`.
- The addresses blocked from SSH at the firewall, why, by whom, and when each block ends.

If sshd still accepts passwords, a yellow box says so. That is the real fix: with password sign-in off only keys work, and guessing stops mattering. **Turn off password sign-in** opens the checklist, where the **Turn off passwords** fix does it safely (see [SSH hardening fixes](#ssh-hardening-fixes)).

**The alert.** When one address gets 10 passwords wrong within 10 minutes (you can change both), the core raises one **Someone is guessing SSH passwords** alert, in the app and on Telegram if you set that up. It names the busiest addresses with their country and count. The alert is raised only while sshd accepts passwords, since guessing cannot get in once it does not. It resolves after 10 quiet minutes, or as soon as passwords are turned off.

**Block an address.** An Admin can press **Block** next to an address. The dialog says what happens first: the firewall (ufw or firewalld) drops that address's connections to sshd's port for the block length (60 minutes by default). Websites and every other port stay reachable. An IPv6 address is blocked with the rest of its /64, since one machine usually holds many addresses in it. Every block ends by itself, and **Unblock** lets the address back in at once. The firewall has to be on for a block to do anything, so the button is hidden while it is off. A blocked address shows as a locked rule in the Firewall section, and a firewall change never touches it.

Some addresses are never blocked, by hand or by auto-block: this server's own addresses, the address this computer (or any computer signed in to the core) connects from, and anything on the traffic allowlist (**Traffic**, **Settings**, **Detection**). Auto-block also leaves alone private addresses and any address that signed in to SSH successfully in the last day.

**Settings.** The **Settings** button sets how many wrong passwords in how many minutes flag an address (3 to 100 in 1 to 1440 minutes), how long a block lasts (up to 30 days), and whether guessing is watched at all. **Block guessers by itself** (auto-block) is off until an Owner turns it on after confirming their password. With it on, the firewall blocks a flagged address right away, for as long as the auto-block ladder in **Traffic**, **Settings**, **Auto-block** says: by default 1 hour, then 1 day, then 7 days for an address that keeps coming back. An SSH block lasts at most 30 days, so a longer or permanent step blocks SSH for 30 days. The block length in these settings is for blocks you make by hand. A repeat guesser shows a chip such as **2nd time**, and **Unblock** offers to just let it in (its count stays) or to forgive it (the count starts over).

#### Recent sign-ins

The **Recent sign-ins** card at the top of the tab lists every SSH sign-in sshd accepted, newest first: the user, how they got in (**Key**, **Password**, **Password (PAM)**), the address with its country, and when. A sign-in from somewhere that user never came from before is marked **New place**, and the first sign-in the server has seen for a user is marked **First sign-in**. Sign-ins from this app's own connection are marked **This app**, and those from a trusted network **Trusted**.

**Known places.** For each user the core remembers the countries and networks they signed in from. A network is the address's /24 for IPv4 and its /64 for IPv6, so a home connection that changes its last digits stays known. A sign-in is from a new place when its country is new for that user, or its network is, even inside a known country. When the country of an address is not known (no country database, or a private address), only the network counts. A place is forgotten after a year without a sign-in from it. Deleting old sign-ins does not make a place new again.

**The alert.** By default a sign-in from a new place raises a **SSH sign-in from a new place** warning, in the app and on Telegram if you set that up. It says who signed in, from which address and country, how, and why the place is new, and ends with what to do if it was not you. A mobile network or a VPN can hand out addresses from many networks, so expect a few of these at first; add such a network to the trusted list to quiet it. The alert clears by itself after a day, and Telegram sends no "resolved" note for it, since a sign-in is something that happened, not a problem that goes away.

These never raise an alert, but are still listed and still teach known places:

- This app's own connection, and any address this app connected from in the last day.
- Addresses and networks on the trusted list.
- Sign-ins from before the feature first ran on the server, so updating the core does not flood you.

**Open an address.** Click an address to see where it is, why the sign-in counted as a new place, the key sshd logged for it (a fingerprint such as `ED25519 SHA256:...`, or a note that sshd logged none), and every sign-in from that address. An Admin can press **Block** there, which is the same block as for guessers above. If a sign-in was not you, block the address, then change that user's password or replace the SSH keys it signs in with, and check the audit trail.

**Settings.** The card's **Settings** button sets who hears about sign-ins: **Only from new places** (the default), **Every sign-in** (new places as a warning, the rest as a quiet note), or **Never** (still listed, nobody told). It also holds the trusted addresses and networks (one a line, such as `203.0.113.0/24`, up to 100) and how many days sign-ins are kept (7 to 365, 90 by default; at most the newest 20,000 are kept). Since these settings can silence the warning about a break-in, only an Owner changes them, after confirming their password. The change is in the audit trail.

### Server changes

Someone who breaks into a server usually makes sure they can come back: they add an SSH key, a user, a sudo rule, a cron job, a systemd unit, a library that loads into every program, or a SUID file that gives them root. The **Changes** tab watches those places and tells you when one changes.

**What is watched.** The card lists it when nothing waits:

| Place | Files |
| --- | --- |
| SSH keys | `/root/.ssh/authorized_keys` and each user's in `/home` (and `authorized_keys2`) |
| Users | `/etc/passwd` |
| sudo | members of the sudo and wheel groups in `/etc/group`, and the rules in `/etc/sudoers` and `/etc/sudoers.d` |
| Passwords | `/etc/shadow`, only that it changed (nothing from it is ever shown or kept) |
| Cron | `/etc/crontab`, `/etc/cron.d`, the scripts in `/etc/cron.hourly` and `/etc/cron.daily`, and the users' crontabs in `/var/spool/cron` |
| Units | `/etc/systemd/system` and its `.wants` and `.d` folders |
| Preload | `/etc/ld.so.preload` |
| SUID files | SUID and SGID files in the usual program folders and in `/tmp`, `/var/tmp` and `/dev/shm` |
| SSH settings | `/etc/ssh/sshd_config` and `/etc/ssh/sshd_config.d` |

**How it checks.** The first check after the core starts takes a baseline and raises nothing. After that the core checks every five minutes. It looks at each file's size and times first and only reads the ones that moved, and reads everything again every six hours anyway. The SUID search walks the program folders every thirty minutes, slowly so it does not load the server, and stops after 50,000 files with a note on the card.

**What a change looks like.** Each change is one line you can read, newest first, such as "New SSH key for root: ED25519 SHA256:... comment 'laptop'" or "New cron line in /etc/cron.d/updater: ...". The chevron shows the lines that were added or removed. Keys are shown by their type, fingerprint and comment only, never the whole key, and nothing from `/etc/shadow` is shown, logged or sent. Filter by kind with the chips, and switch between **Waiting** and **All** to see what was settled before.

**How serious.** A new SSH key, user, sudo member or rule, or preloaded library is **Critical**; so is a user whose uid becomes 0. Everything else is a **Warning**. While anything waits there is one alert, **Something changed on your server**, in the app and on Telegram if you set that up. It names the first three changes, is raised again only when a new change appears, and clears when nothing waits. The Problems list shows it too.

**Runova's own changes.** When Runova itself changes a watched place (SSH hardening and its revert, the firewall, the cloudflared and core units, or packages it installs), it leaves a note first. A change it covers goes into the baseline without an alert and is written to the audit trail instead. The note only covers what Runova wrote, so someone else editing the same file at the same time is still caught. Package upgrades you run yourself are not recognised: their new units or SUID files show as warnings, and **This was me for all shown** settles them in one go.

**This was me.** Press **This was me** on a change (or on all of them) when it was you. You can add a note. The change goes into the baseline, the card shows who accepted it and when, and the audit trail keeps it with the note. Since this tells the core to stop warning, it asks for your password again.

**Undo an added key.** For a new SSH key there is also **Undo**. The core reads the file again and removes exactly that one line, keeping every other line and the file's owner and permissions. It refuses when the line is gone, when the same key is there more than once, and for the key this app signs in to the server with (the key of this SSH connection, and the key saved for the server on this computer), so you cannot lock yourself out. It asks for your password again, and the audit trail keeps the removal or the refusal.

### Suspicious processes

An attacker who gets in through a website usually runs something: a shell started by PHP or Node, a download piped into `sh`, or a crypto miner that eats the CPU. The **Processes** tab (Admins and Owners) shows what the core's process watch caught.

**How it watches.** Every minute the core reads the server's processes from `/proc`, for the server itself and for every running container. It flags a process when:

| Reason | What it means |
| --- | --- |
| A web runtime started a shell or a network tool | php-fpm, php, Apache, nginx, Node, Python, Java, Ruby or .NET started `sh`, `bash`, `nc`, `socat` or `telnet` |
| Inline code | a web runtime (or a shell it started) ran `python -c`, `perl -e` or `php -r` |
| A download piped into a shell | `curl ... \| sh` or `wget ... \| bash`, anywhere |
| Runs from a temp folder or from memory | its program is in `/tmp`, `/var/tmp` or `/dev/shm`, or has no file at all |
| Its program was deleted | the program file was removed after it started (in a container) |
| Looks like a crypto miner | its name or arguments mention xmrig, kinsing, kdevtmpfsi, `stratum+tcp` or `--donate-level` |
| Sustained CPU | it used 80% of a core or more for 10 minutes in a row (not the container's main process or its workers) |
| A mining pool port | it is connected to an outside address on a port mining pools use, such as 3333 or 4444 |

A few things stay quiet on purpose: the image's own HEALTHCHECK, a shell you opened with `docker exec` or the app's console, Node running `git`, and php-fpm or nginx workers.

**What you get.** Each flagged process is kept as evidence with its reasons, where it ran, when it was first and last seen, and a snapshot of the container's process tree at that moment, so you can still read it after the process is gone. It raises one **Critical** alert per container (or for the server itself), **Suspicious process on your server**, in the app and on Telegram if you set that up. The alert names the reasons and the program, never the command line, since a command line can hold a secret. Clicking it opens this tab on the newest evidence for that container.

**What to do.** Open a piece of evidence with the chevron to see the tree as it was, with the flagged process outlined.

- **Kill** on a process ends just that process (see the container's [Processes tab](deploy-containers-stacks.md#the-container-panel)).
- **Stop container** stops the whole container. The site it serves is down until you start it again, so use it when killing the process is not enough, for example when it keeps coming back.
- **Mark reviewed** closes the evidence, with an optional note for the audit trail. The alert clears once nothing open is left for that container. Kill and Stop do not clear it on their own: the way the attacker got in is still there until you deal with it. If the same thing runs again later, it opens again.

None of these ask for your password again, so you can act fast. Every one goes into the audit trail. Reviewed evidence is kept for 90 days.

### Users, devices and sessions

The **Users**, **Devices and sessions** and sign-in parts are explained in [Deploy servers and setup](deploy-servers-setup.md#users-devices-and-sessions).

### Audit trail

The **Audit trail** tab lists every sign-in, change and refusal on the core, newest first, 50 at a time (**Load older events** shows more). Each row shows when, who (and from which computer), what, what it was done on and the result (**Succeeded**, **Refused**, **Failed**, **Cancelled**). Actions run over SSH by an administrator show as "Command over SSH".

Filters above the table:

- **Who**: a user name.
- **Action**: every action, or a group such as Sign-ins and accounts, Users, Devices and enrollment, Sessions, Package updates, Service restarts, Reboots, Jobs, Alerts, Commands over SSH.
- **Result**: any, Succeeded, Refused, Failed or Cancelled.
- **When**: any time, last hour, last 24 hours, last 7 days or last 30 days.

Two buttons sit in the card's header:

- **Check the chain**: every entry is chained to the one before it. The check tells you either that the trail is intact (all N events check out) or at which event it is broken. Someone with root on the server could still rewrite the whole file, the check shows any change short of that.
- **Export**: choose **As CSV** or **As JSON**, then pick where to save. The export respects your current filters. If more events match than one export holds, the file has the newest and a message tells you to narrow the filters.

### Backups

The **Backups** tab (Owners only) makes and restores backups of the server core.

This is the quick backup of the core alone. For backups of the whole server (apps, volumes and firewall rules too), on a schedule and sent to other places, use the server's **Backups** section. See [Server backups](deploy-server-backups.md).

A backup holds the core's database (users, computers, sites, certificates, settings), the keys that open what it keeps encrypted, and the apps' files. It is encrypted on the server with a passphrase you choose (AES-256-GCM, key stretched with PBKDF2), saved on your computer and deleted from the server.

#### Make a backup

1. Click **Back up now**.
2. Type a **Passphrase** of at least 12 characters, then type it again in **Passphrase again**. A hint under the fields tells you if it is too short or the two do not match.
3. Click **Choose where to save**, pick a location, and the file is saved. A toast shows the path.

> [!WARNING]
> Without the passphrase the backup cannot be opened, by you or anyone. Runova does not keep it. Write it down somewhere safe.

The action may ask for your password again (a step-up).

#### Restore a backup

Restoring works over SSH as root, so it also works on a brand new server once the core is installed. It is disabled for the development host, which has no SSH.

1. Click **Restore a backup** (on the Backups tab, or **Restore a backup over SSH** if you are not signed in).
2. Click **Pick the backup file** and choose the file.
3. Type the **Backup passphrase**.
4. Under **Owner in the backup**, type the user name of an Owner in the backup, and their password in **Their password**. This computer enrolls again as that Owner.
5. Optionally fill **sudo password (optional)**. Leave it empty to use the saved login password.
6. Click **Restore** and confirm by typing the server name.

The backup is checked with its passphrase before anything changes. Then the core's state is swapped for the backup, the core restarts, and you are signed in again. Steps show as they go. A core that does not come back goes back to what it had. The result says which backup was restored and where the previous state is kept on the server (root only).

> [!WARNING]
> Restoring replaces everything the core knows: users, computers, apps, sites, certificates and keys. Every session ends. Apps are not started by the restore, so deploy them again and apply in Websites so nginx serves the restored sites.

### Connection

The **Connection** tab starts with **Secure access**: pick a name and press one button, and Runova sets up the DNS record, the tunnel and the firewall, and closes the ports once this computer got in through the name. See [Secure access](cloudflare.md#secure-access).

Under **Advanced** are the core domain and direct TLS settings that decide how this app reaches the core when SSH is not available, for setting them up by hand. See [Core domain](deploy-websites-certificates.md#core-domain) and [Direct TLS](deploy-websites-certificates.md#direct-tls).

## Tips

- Always keep **Keep changes** within reach after applying. If your connection drops, the old rules return by themselves, which is the whole point.
- Stage several firewall changes and review them together, they apply as one change set.
- Use **Make private** for containers that only a website in front of them needs to reach.
- Export the audit trail before you remove the core if you need a record.
- Blocking SSH guessers helps, but turning password sign-in off is what stops guessing for good.

## Related

- [Deploy overview](deploy.md)
- [Deploy servers and setup](deploy-servers-setup.md)
- [Deploy websites and certificates](deploy-websites-certificates.md)
- [Deploy containers and stacks](deploy-containers-stacks.md)
- [Cloudflare](cloudflare.md)
- [Deploy AI assistant and logs](deploy-assistant-logs.md)
