---
title: Attack detection and blocking
category: Deploy
order: 43
summary: Have a server notice scans, password guessing, floods, injection probes and web shells on its websites, alert you in the app and on Telegram, and block an address with one click or by itself.
keywords: attack, security, scan, brute force, password guessing, flood, ddos, sql injection, xss, log4shell, web shell, webshell, c99, uploads, php, compromised, block, unblock, ip address, allowlist, auto-block, nginx, 444, telegram, alerts, deploy
route: /deploy
---

The server's core watches the access logs of its websites for attacks while they happen. It reads the same lines as [traffic statistics](deploy-traffic.md), and works with statistics on or off.

## What it notices

| Attack | When |
| --- | --- |
| Scans | One address asks for files and admin pages such as `/.env`, `/.git` or `/phpmyadmin` (20 in 5 minutes), or for 50 pages that are not there. |
| Password guessing | One address sends 20 logins in 5 minutes to pages such as `/wp-login.php`, `/xmlrpc.php` or `/login`. |
| Floods | One address sends 600 requests a minute, or a site gets ten times its usual traffic. |
| Injection probes | One address sends 5 requests in 10 minutes carrying SQL injection, script injection, path traversal, shell commands or Log4Shell. |
| Shell upload attempts | One address looks for a web shell 5 times in 10 minutes and misses (403 or 404): a script in an upload folder such as `/wp-content/uploads/x.php`, a known shell such as `c99.php`, or a command such as `?cmd=id`. |

Addresses on the server's own network, loopback, Cloudflare's addresses and your **allowlist** are never counted.

## Alerts

Each kind opens one alert per site, naming the busiest addresses with their country.

A web shell path that **answers** (2xx) is different: one such answer means the site may be compromised, so it opens a separate critical alert, **Web shell answered**, at once. It names the path that answered, comes back only when another path answers, and stays open for 24 quiet hours instead of ten minutes. Its notification opens that attack in full. It goes to the app's notifications, to the phone, and to [Telegram](deploy-telegram-notifications.md) when that is set up. Ten quiet minutes close it. Clicking the notification opens the site's **Traffic** section at its **Security** card. On the phone, tapping the alert opens that site's **Attacks** tab, where an Admin or Owner can block the address (see [Traffic on your phone](deploy-traffic.md#on-your-phone)).

## The Security card

At the bottom of **Traffic**, the **Security** card shows the attacks of the last 7 days by kind, the recent addresses with their country, what they did, how often and the paths they tried, and the blocked addresses.

### An attack in full

Click any row in **Recent attacks** (or press Enter on its address) to see everything the server kept about it:

- **Who and where**: the address with a copy button, its country, the kind of attack and the site it hit, and whether it is still going on.
- **At a glance**: how many requests it sent, how long it lasted, its pace, and the site, which opens in your browser.
- **A strip of its newest requests** along their own time, coloured by how the server answered, so a single burst and a slow crawl look different.
- **How the server answered**: answered, redirected, refused or not found, and server errors.
- **Newest requests**: the last 25, each with its time in the server's time zone, method, answer, path and host.
- **User agents**: the tools behind it, such as `zgrab` or `curl`.
- **Other attacks from this address** over the last 7 days, on any site. Click one to open it.

When a scan or an injection probe got an answer (a 2xx), a warning at the top lists those paths. Check that they do not serve anything private, such as a backup of a config file.

When a web shell path answered, a red banner says the site may be compromised, lists the paths, and says what to do now: block the address, open the file in **Files** and delete it if you did not put it there, turn on **Block scripts in upload folders**, and check the site's other files and change its passwords.

## Block scripts in upload folders

In **Websites**, open a site and its **Security** tab, then turn on **Block scripts in upload folders**. nginx then answers 403 to PHP and other scripts under `uploads`, `wp-content/uploads`, `upload`, `files`, `images`, `media`, `assets/uploads` and `sites/default/files`, so a shell that does get uploaded never runs. Images, PDFs and other files there still load. Runova suggests it for sites it recognises as WordPress. Apply the site to put it live.

Use **Previous** and **Next**, or the arrow keys, to go through the table. An Admin or Owner can **Block** or **Unblock** the address from here too.

Attacks recorded before your server's core kept requests show the paths they tried instead. A server with an older core says to update it from the **Overview** to see each request. On the phone, tap an attack in the **Attacks** tab for the same details.

## Block an address

1. In **Recent attacks**, press **Block** beside the address. You need to be an Admin or Owner.
2. Read what happens: nginx refuses the address on every site on this server and answers nothing at all.
3. Press **Block**.

Blocking writes one small file and reloads nginx. It does not apply pending site changes, and it works behind Cloudflare too, where a firewall rule would only see Cloudflare. The address shows under **Blocked addresses** with its country, why and when it was blocked, and when the block ends. Click it to open the newest attack from it in full, or the block alone if no attack from it is kept. **Unblock** lets it back in within seconds.

The address your app connects from, loopback and networks wider than /8 cannot be blocked, so you never lock yourself out.

## Block attackers automatically

**Settings**, **Auto-block** lets the server block an address the moment it attacks. It is off to begin with, and only an Owner can turn it on, after confirming their password. Choose:

- the kinds of attack that block (a web shell that answered blocks with **Shell upload attempts**),
- how long a block lasts, as a ladder of steps (see below),
- the most addresses blocked at once.

Automatic blocks are marked **Automatic** in the blocked list and end on their own, unless a step blocks for good. Addresses on your own network are never blocked automatically.

### Longer blocks for repeat attackers

An address that comes back is blocked for longer each time. **Block for** lists the steps: by default 1 hour the first time, 1 day the second and 7 days from the third on. Past the last step the last one repeats. Add up to 10 steps, remove them, move them up or down, and make the last one **for good** if you like. **Count earlier blocks over (days)** sets how far back earlier blocks count (30 days to begin with), so an address that stays away that long starts again at the first step. The sentence under the steps says in words what the ladder does, or what is wrong with it, as you edit.

The same ladder blocks SSH password guessers, except that an SSH block lasts at most 30 days. Blocks you make by hand do not count and do not climb.

An address blocked before shows a chip such as **3rd time** in the blocked list and in its details. Click it to see the earlier blocks that count, when they were and why.

Pressing **Unblock** on an automatic block asks how to let it in:

- **Just let them in now** lifts the block but keeps its count, so if it attacks again it takes the next step.
- **Forgive (reset the count)** lifts the block and forgets its earlier blocks, so its next block is the first step again.

## Detection settings

Admins and Owners change these in **Settings**, **Detection**:

- **Watch for attacks**: on or off. Off closes the open alerts.
- The thresholds of each kind and their windows.
- **Never flag or block**: one address or range per line, such as `203.0.113.7` or `10.0.0.0/8`.
- **Keep attacks**: how long attack events, with their addresses, are kept (7 to 365 days).
