---
title: Attack detection and blocking
category: Deploy
order: 43
summary: Have a server notice scans, password guessing, floods, injection probes, web shells, trap paths and what the firewall for requests caught on its websites, alert you in the app and on Telegram, and block an address with one click or by itself.
keywords: attack, security, scan, brute force, password guessing, flood, ddos, sql injection, xss, log4shell, web shell, webshell, c99, uploads, php, compromised, trap, trap path, honeypot, canary, waf, modsecurity, block, unblock, ip address, allowlist, auto-block, nginx, 444, telegram, alerts, deploy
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
| Trap paths | One address asks for one of the [trap paths](#trap-paths) set on the site, once. A trap that answered (2xx) is not counted. |
| Firewall for requests | The [firewall for requests](deploy-firewall-for-requests.md) on a site matched a request against its rules: noted in Detect only, refused in Block. |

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

## Trap paths

A trap path is a path no real visitor of a site has any reason to ask for, such as an old admin page or a file you never had. Scanners try them anyway, so the first request to one gives the address away, long before it reaches the scan threshold. With **Trap paths** ticked under [Auto-block](#block-attackers-automatically), that one request blocks the address at once, for the step of the ladder it is on.

In **Websites**, open a saved site and its **Security** tab. The **Trap paths** card lists the site's traps, how many addresses each caught, and the addresses caught lately, with **Blocked** beside the ones auto-block blocked. Every role sees them; Admins and Owners change them.

- **Add trap** opens a dialog. Type the path and pick **Exactly this path** or **This path and everything under it**. The path is checked as you type: it has to start with `/`, and holds no query, `#`, spaces or control characters. It is kept the way it is matched, in lower case, decoded, with `//`, `/./` and `/../` worked out and no trailing slash, so `/Secret-Admin/`, `//secret-admin` and `/%73ecret-admin` are one trap. A trap under a path catches whole parts only, so `/wp-admin` never catches `/wp-admin-guide`.
- Before you can add it, the server looks at the last 7 days: if real visitors got an answer (2xx) from that path, or from anything under it, the dialog says how many and the trap is refused, so a trap never catches your own visitors. Bots are not counted as visitors.
- **Add suggested traps** adds the usual ones for the kind of site: `/phpmyadmin` and everything under it, and `/.git/config`, everywhere; `/wp-login.php` and `/wp-admin` too on a site that is not WordPress. A site Runova recognises as WordPress never gets its own sign-in or admin pages as traps. Suggestions real visitors used are skipped, and the app says why.
- The bin beside a trap removes it.

Traps live only in the server's reading of the logs. They change nothing in nginx, take effect without **Save** or **Apply**, and a site looks exactly the same from outside with or without them. A site can have up to 50 traps. They need attack detection on, and catch nothing on a site left out of traffic. The alert is **Trap path hit**, a warning that turns critical when five addresses walk in. A new server ticks **Trap paths** in auto-block's kinds; a server set up before keeps its kinds until an Owner ticks it.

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

- the kinds of attack that block (a web shell that answered blocks with **Shell upload attempts**, one request to a trap with **Trap paths**, and requests the firewall refused in Block with **Firewall for requests**),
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

## Shared blocklists

**Security**, **Blocklists** lets the server refuse addresses that well-known lists already name as attackers, on every website, before they try anything. The server downloads the lists itself once a day, straight from their providers, and nginx answers every listed address with nothing at all. Your own blocks are kept apart and never change.

- **Spamhaus DROP**: networks hijacked or run by spammers and criminals. Small, and almost never wrong.
- **FireHOL level 1**: attackers and malware hosts gathered from several lists, chosen to block nothing legitimate.
- **AbuseIPDB**: addresses many people reported, at the highest confidence only. It needs an API key from your own AbuseIPDB account.

Every list is off to begin with. Each row links the provider's terms of use, and only the Owner can turn a list on: turning it on accepts those terms, and asks for the password again. The AbuseIPDB key is saved the same way. It is kept sealed on the server and never shown again; the row only says **Key saved**. Admins can turn a list off and press **Update now**.

A list never blocks your own way in. The server leaves out private and reserved ranges, Cloudflare's addresses, anything on your **Never flag or block** list, and the address this computer reaches the server from. The row says how many entries it left out and why.

If a list cannot be downloaded, the server keeps using its last good copy, tries again an hour later and raises a warning alert. Turning a list off removes its addresses at once.

Type an address under **Check an address** to see which list holds it and whether nginx refuses it.

nginx starts reading the lists after the next apply of your websites; until then the card says so. Behind Cloudflare, nginx sees the visitor's address only while the origin lock or the tunnel is on, so without them the lists never match.

## Detection settings

Admins and Owners change these in **Settings**, **Detection**:

- **Watch for attacks**: on or off. Off closes the open alerts.
- The thresholds of each kind and their windows.
- **Never flag or block**: one address or range per line, such as `203.0.113.7` or `10.0.0.0/8`.
- **Keep attacks**: how long attack events, with their addresses, are kept (7 to 365 days).
