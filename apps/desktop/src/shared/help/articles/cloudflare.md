---
title: Cloudflare
category: Deploy
order: 90
summary: Connect your Cloudflare account with an API token, add domains, manage DNS records, zone settings and security rules, get Turnstile captcha keys for your forms, ask for an email code before a name opens, point a domain at a server, and use Cloudflare with your servers for DNS-01 certificates, Origin CA certificates, the Cloudflare-only origin lock and the Cloudflare Tunnel.
keywords: cloudflare, secure access, close ports, locked out, dns, domain, zone, add domain, new domain, api token, records, proxy, orange cloud, waf, firewall rules, cache purge, ssl mode, dns-01, wildcard certificate, origin ca, origin lock, point domain, nameservers, turnstile, captcha, bot protection, site key, secret key, cloudflare tunnel, cloudflared, closed ports, ssh through cloudflare, cloudflare access, cloudflare mesh, warp, break-glass, email code, one-time pin, otp, zero trust, access application, protect a url, login page, service token, limit by ip, ip allowlist, ip whitelist, restrict ip, office ip, allowed ips
route: /deploy?cloudflare=1
---

The Cloudflare page manages your domains on Cloudflare without leaving Runova. You connect each account once with an API token, then pick a domain (a zone) to edit its DNS records, its settings, its cache and its security rules, and to get Turnstile captcha keys for its forms. It also links Cloudflare to your servers in Deploy: you can point a domain at a server in one step, give a server a DNS token for wildcard certificates, install a Cloudflare Origin CA certificate, and lock a server so only Cloudflare can reach it.

## Where to find it

Open **Deploy** in the sidebar under Ship, then click **Cloudflare: domains and DNS** under the server rail. The Cloudflare page opens in Deploy's main area, the way a server or a site does, and the whole page scrolls so long DNS tables and rule lists are never cut off. If you have no saved servers yet, the Deploy page offers **Manage Cloudflare** instead. Click a server or a site in the rail to go back to it. The address is `/deploy?cloudflare=1`.

Cloudflare accounts are not tied to one server, so the page has its own row in the server rail rather than living under a server. The domain and tab you pick are kept, so coming back to Deploy lands you in the same place.

## Connect Cloudflare with a token

The first time (or after you remove every account), the page shows **Connect Cloudflare** with two steps side by side, so the field for the token is in view while you follow the first step.

![Cloudflare on Deploy, where you connect your account with an API token.](images/cloudflare-connect.webp)

1. **Create a token on Cloudflare.** Click **Open Cloudflare's token page**. It opens with the permissions below already chosen and the name "Runova". Under Zone Resources, include all zones or just the domains Runova should manage, then create the token and copy it.
2. **Paste the token here.** Type or paste it into **API token** and click **Save and check**. Runova checks it with Cloudflare, seals it on this computer the way it seals your server passwords, and never shows it again.

Runova rejects things that are not an API token: your Global API Key (which can do anything on your account), an Origin CA Key, a token with spaces, or one that is too short or too long. Create a proper API token instead.

The permissions the token should have:

| Permission | What Runova uses it for |
| --- | --- |
| Zone > Zone > Read | See your domains |
| Zone > DNS > Edit | Add, change and remove DNS records |
| Zone > Zone Settings > Edit | Development mode, security level, SSL/TLS and caching settings |
| Zone > Cache Purge > Purge | Purge cached files |
| Zone > Zone WAF > Edit | WAF custom rules |
| Zone > Firewall Services > Edit | IP access rules |

Five more permissions are asked for only when a feature needs them, so the main token can stay without them: **Zone > Zone > Edit** (adding a domain to Cloudflare), **Zone > SSL and Certificates > Edit** (Origin CA certificates for your servers), **User > API Tokens > Edit** (making a separate DNS token for a server), **Account > Turnstile > Edit** (Turnstile widgets on the Turnstile tab) and **Zone > Bot Management > Edit** (the AI bots card and the **Block AI bots** switch). The Cloudflare Tunnel adds three more account permissions, also asked for only when used: **Account > Cloudflare Tunnel > Edit** (the tunnel itself), **Account > Access: Apps and Policies > Edit** with **Access: Service Tokens > Edit** (SSH through the tunnel) and **Account > Cloudflare One Connectors > Edit** (adding a server to Cloudflare Mesh). Cloudflare's token page can't fill in account permissions for you, so add them by hand under Account permissions.

### The token card

Once a token is saved, the **Cloudflare token** card above the domain is one line: when the token was last checked, how many domains it can see, and a badge: **Active**, **Missing permissions**, **Expired** or **Disabled**. Click **Details** to open it. It then lists every permission as **Granted**, **Missing** or **Checked when first used**, and shows the buttons below. Some tokens are checked by reading only, which changes nothing, so edit access is confirmed the first time you make a change.

A card that needs attention opens by itself: a missing permission, an expired or disabled token, a token that sees no domains, or one that was never checked.

When something is missing, a yellow box lists the exact permissions to add. Click **Edit the token on Cloudflare**, add them, then click **Check again**. If the token sees no domains, include them under Zone Resources on Cloudflare.

Buttons inside **Details**:

- **Check again** re-reads the token and refreshes the lists.
- **Replace token** shows the setup steps beside the domain list (and **Keep the current token** backs out). A different token can see different zones.
- **Remove token** asks first. Runova forgets the token and stops managing your domains. The token keeps working on Cloudflare until you delete it there.

> [!NOTE]
> If your saved servers are locked with a passkey, the Cloudflare tokens are locked with them. A banner offers **Unlock**. Unlock first, then manage your domains.

### Several Cloudflare accounts

You can connect as many Cloudflare accounts as you like, for example your own and a client's. Each account has its own API token, made on that account.

- Open the domain picker and click **Add account** at the bottom of it (or **Add another account** when there is no domain list yet). The setup steps open on the page, with the permissions folded away under **Permissions the token needs**. Paste the token and, if you like, give the account a name such as "Client Co". Left empty, the name is "Account 2" and so on. **Cancel** goes back to your domains.
- With more than one account, the domain picker groups the domains under the account's name. Click a name to open that account's token card with its details showing. Opening a domain shows the card of the account that holds it.
- **Replace token** and **Remove token** on a card only touch that account. The other accounts keep working. If one account's token stops working, only its group shows the error and **Try again**.
- The same token can't be added twice.
- Servers use the right account on their own. An Origin CA certificate is signed by the account that holds the site's domains (a certificate can't mix domains from two accounts), and a DNS token for a server is made in the account that holds the zone.

If you used Runova before accounts existed, your saved token shows up as one account named "Cloudflare".

## Domains (zones)

At the top right of the page, the domain picker shows the domain you have open, with a dot for its state and how many domains there are. Click it to open the list of every zone your connected tokens can see with its state: **Active**, **Waiting for name servers**, **Setting up**, **Moved away** or **Paused**. Click one to manage it. If an account's list failed to load, the picker says so. If the list is empty, the token cannot see any domains yet: add one with **Add domain** under the list, or include your domains under Zone Resources on the token.

With two domains or more, a **Search domains** box sits at the top of the list, ready to type into as soon as it opens. Type part of a name, or paste a whole address such as `https://www.example.com/pricing` (the scheme, `www.` and the path are ignored). The list keeps only the matching domains, marks the matching part of each name, and the count reads like **2 of 14**. With several accounts, an account with no matches is left out while you search, but one whose list failed to load stays so you can see the problem.

- `Ctrl+F` (`Cmd+F` on a Mac) opens the picker on its search box from anywhere on the page.
- `Enter` opens the first match.
- The down arrow moves from the box into the list, and the arrows move along it. Up from the first domain goes back to the box.
- `Escape` or the **Clear filter** button empties the box, and `Escape` in an empty box closes the list. The domain you have open stays open even when the search hides it.

At the top of a zone you see its name, its plan and a state badge. For a zone waiting for name servers, a notice lists the name servers your registrar must use, each with a copy button and **Copy both** for all of them. Until the registrar uses them, changes here do not reach visitors. **Check name servers now** asks Cloudflare to look again straight away instead of waiting for its own check. Cloudflare allows only a few checks an hour and says so if you ask too often.

Three quick switches sit on the right of the zone's header, so they are one click away from every tab:

- **Development mode** shows **Off**, or **On** with the time left.
- **I'm Under Attack** turns Cloudflare's strongest check on for every visitor. Turning it off puts the security level back where it was before (Medium if Runova does not know).
- **Block AI bots** shows **Off**, **On, ad pages** or **On, everywhere**. Turning it back on blocks AI bots where they were blocked before (everywhere if Runova does not know). It needs Bot Management on the token; without it, only this switch is left out.

Next to them, **Purge cache** opens a short menu to purge Cloudflare's copies from any tab. See [Caching tab](#caching-tab).

A zone has six tabs: **DNS**, **SSL/TLS**, **Caching**, **Security**, **Servers** and **Turnstile**. An older link to the Settings tab opens SSL/TLS.

### Add a domain

You can add a domain you own to Cloudflare without leaving Runova.

1. Open the domain picker and click **Add domain** at the bottom of the list (it is also under the list when there are no domains yet). The **Add a domain** card opens on the page in place of the open domain.
2. Type the domain, such as `example.com`. A pasted web address works too: `https://example.com/pricing` becomes `example.com`. Runova says what is wrong before anything reaches Cloudflare, for example a name with no ending, an IP address or a wildcard.
3. If you type a `www.` name, Runova offers the main domain instead (**Use example.com**), since Cloudflare adds the main domain and `www` comes with it. If the domain is already in your list, it offers **Open** instead of adding it twice.
4. The card says which Cloudflare account the domain goes into. When your tokens reach more than one, pick it under **Cloudflare account**.
5. Click **Add domain** (or press `Enter`). `Escape` or **Cancel** goes back without adding anything.

Cloudflare makes the zone and copies the DNS records it can find for the domain. Nothing changes for visitors yet. The card then shows **Point example.com at Cloudflare** with three steps: sign in where you bought the domain (your registrar), replace its name servers with the two Cloudflare gave you (each has a copy button, or click **Copy both**), and wait for Cloudflare to notice, which usually takes a few minutes and can take up to a day. Click **Open example.com** to manage the new domain right away. It shows as **Waiting for name servers** until the registrar change goes through.

Adding a domain needs **Zone > Zone > Edit** on the token. If it is missing, the card says so and offers **Open Cloudflare's token page**. Edit the token there, add the permission, and try again. The token's Zone Resources must also include all zones from the account, not only some domains, or Cloudflare refuses to add new ones. If Cloudflare says the domain is already on Cloudflare (in another account) or is not a registered domain, the card shows that in words.

## DNS tab

The **DNS records** card lists every record in the zone with its **Type**, **Name** (relative to the zone, `@` for the zone itself), **Content**, **Proxy** and **TTL**. Long content is shown in full in a tooltip.

- The **Proxy** switch turns Cloudflare's proxy on or off for A, AAAA and CNAME records, and says **Proxied** or **DNS only** next to it. Proxied means visitors reach Cloudflare first. DNS only means visitors reach the server directly.
- The pencil edits a record and the trash deletes it (after a confirmation that says what stops answering). Record types Runova cannot edit here are listed with "Edit on Cloudflare".

### Add or edit a record

1. Click **Add record**, or the pencil on a row.
2. Choose the **Type** from the row at the top: A, AAAA, CNAME, TXT, MX, CAA or SRV. A line under it says what that type is for. The type is fixed when editing.
3. Type the **Name**. It is saved relative to the zone. Use `@` for the zone itself.
4. Fill in the fields for the type: an IPv4 address, IPv6 address, target, content, mail server with **Priority**, CAA **Flags**, **Tag** (issue, issuewild, iodef) and **Value**, or SRV **Priority**, **Weight**, **Port** and **Target**.
5. For A, AAAA and CNAME, choose whether to **Proxy through Cloudflare**. Proxied records always use the Auto TTL. Otherwise pick a **TTL** from Auto up to 1 day.
6. Optionally add a **Comment** (up to 500 characters, only you see it).
7. Check the **Preview** at the bottom. It shows the record as Cloudflare will hold it: the full name, what it points to, the proxy and the TTL. A name DNS cannot hold is flagged there as you type.
8. Click **Save record**. The change reaches Cloudflare as soon as you save.

### Point a domain to a server

**Point domain to a server** creates or updates the address records so a name reaches one of your saved servers (servers marked Development are not offered), and nothing else.

1. Click **Point domain to a server** on the DNS tab.
2. Choose the **Server** and the **Name** (`@` for the zone itself, or a name like `app`).
3. Turn **Also point www** on or off, and **Proxy through Cloudflare** on or off.
4. Click **Preview changes**. The list shows every record that would be added, changed or removed, with the server's addresses. Nothing happens that you have not seen. If the names already point at the server, it says there is nothing to change.
5. Click **Apply N changes**. Everything runs as one batch on Cloudflare, and running it again finds nothing to change.
6. A final screen offers **Add a website on <server>**. It closes this dialog and opens that server's Websites section with a new site already filled in with those names. See [Websites and certificates](deploy-websites-certificates.md).

If you proxy the records and Cloudflare's SSL/TLS mode is weak (Off or Flexible, or Full without strict), the preview adds a warning that you can fix on the **SSL/TLS** tab.

## SSL/TLS tab

These settings apply to everything in the zone, and changes apply within seconds. A setting your plan cannot change is shown but locked.

- **Encryption mode** sets how Cloudflare connects to your server for proxied records. Each of the four cards (Off (no HTTPS), Flexible, Full and Full (strict)) draws the trip from the visitor through Cloudflare to your server, with a closed lock on each leg that is encrypted and an open one on each leg that is not. Click a card, or move between them with the arrow keys and press `Enter`. Advice under the cards explains the risk of the current mode, and **Use Full (strict)** switches in one click. Full (strict) needs a trusted certificate on the server, such as one from Let's Encrypt. A zone on Strict (SSL-only origin pull), which only Cloudflare can set, says so.
- **Always Use HTTPS** sends visitors who ask for `http://` to the `https://` address.
- **Automatic HTTPS Rewrites** fixes mixed content by loading `http://` links on your pages over `https://`.
- **Minimum TLS version** is the oldest version a browser may connect with (TLS 1.0 to 1.3). At 1.0 or 1.1 a note suggests 1.2, with **Use TLS 1.2** to switch.
- **TLS 1.3** turns the newest version on or off. If Cloudflare has 0-RTT on, a **0-RTT** badge shows next to it.

## Caching tab

The **Caching** card:

- **Development mode** skips the cache for three hours so changes show at once. It shows the time left.
- **Caching level** decides which addresses count as the same cached file: **Standard** (a separate copy for every query string), **Ignore query string** (one copy whatever the query string) or **No query string** (only addresses without one are cached).
- **Browser cache TTL** is how long a visitor's browser keeps files before asking again, from 30 seconds to 1 year. **Respect existing headers** follows your server's own cache headers. Some short values need a paid plan, and Cloudflare says so if yours cannot use them.

The **Purge cache** card below it purges Cloudflare's cached copies. Pick what to list with **URLs**, **Folders** or **Hostnames** next to the box, type one per line (up to 30 at a time), and click the button under it. Each choice keeps its own list, so you can switch without losing what you typed.

- **URLs**: full addresses such as `https://example.com/styles.css`. Only those files go.
- **Folders**: a name and a path such as `example.com/blog/`. Everything under that path goes. You can paste it with `https://` and the app takes that off. A query string or `#` is not allowed.
- **Hostnames**: names such as `www.example.com` or `shop.example.com`. Everything cached for that name goes, which suits one subdomain.
- **Purge everything**: removes every cached file at once, so the next visits all reach your server. You must type the domain's name to confirm.

Every entry has to belong to the domain you have open. One on another domain is refused before anything is sent, since Cloudflare would quietly purge nothing.

The domain header also has a **Purge cache** button next to the quick switches, so you can purge from any tab. **Choose URLs, folders or hostnames…** opens the Caching tab with the cursor in the purge box, and **Purge everything…** asks for the domain's name as above.

## Security tab

Four cards manage who can reach the zone.

### Protection

**Security level** sets how suspicious a visitor has to look before Cloudflare checks them: Off, Essentially off, Low, Medium, High or I'm Under Attack. Under Attack shows every visitor a short check, with a reminder to turn it down afterwards. The header's **I'm Under Attack** switch changes the same setting.

### AI bots

The same choices as **Manage AI bot access** on Cloudflare's dashboard. It needs **Zone > Bot Management > Edit** on the token; without it the card says so.

- **Block AI bots**: **Off**, **On ad pages** (only hostnames that show ads) or **Everywhere**. The header's **Block AI bots** switch changes the same setting.
- **AI Labyrinth** sends AI crawlers that ignore your rules into a maze of decoy pages, which wastes their time instead of yours.
- **Bot Preference Sync** puts your AI bot choices at the top of the site's robots.txt, ahead of anything already in it. **Learn more** opens Cloudflare's page about it.
- **Bot Fight Mode** challenges traffic that looks like a known bot. Paid plans have Super Bot Fight Mode instead, which you change on Cloudflare, and the card says so.

### WAF custom rules

Lists the zone's custom rules in the order Cloudflare runs them, top to bottom (an allow rule skips the ones below it). Each row shows its description, its action (Block, Managed challenge, Interactive challenge, JavaScript challenge, Allow, Log) and its expression. A switch turns a rule on or off without losing it, and the trash deletes it after a confirmation.

Click **Add rule** to open the builder. Pick one of three kinds:

- **Block countries**: visitors from these countries get an error page. Enter two-letter codes separated by commas, such as `CN, RU` (T1 stands for Tor).
- **Challenge a path**: visitors to a page, such as a login, prove they are human first. Enter the **Path** (for example `/wp-login.php`) and choose **Match** as exactly this path or this path and everything under it.
- **Allow IP addresses**: requests from these addresses skip the other custom rules. Enter addresses and ranges, one per line or separated by commas. This rule goes first.

The dialog shows the **Description** (editable) and the exact expression and action Cloudflare will run, so nothing is added that you have not seen. Click **Add rule**.

IP limits made on the Access tab are custom rules too. They show in this list as Block rules named **Only listed IPs**.

### IP access rules

Block, challenge or allow an address, a range, a country or a network (ASN) for the whole zone. Type the value (for example `203.0.113.0/24`, `DE` or `AS13335`). The form says how it reads it (IP address, IPv6 address, IP range, Country or Network). Choose the **Action** (Block, Interactive challenge, JavaScript challenge, Managed challenge or Allow), add **Notes** if you like, and click **Add access rule**. Existing rules are listed with a trash button.

## Access tab

The **Access** tab puts an email code in front of any name in the zone, the way Cloudflare Access does. Someone who opens the name types their email address, Cloudflare mails them a short code, and only the people you listed get in. Each name has its own switch, its own list of people and its own time before they have to type a code again.

The tab lists every name in the zone (its A, AAAA and CNAME records, wildcards left out) and says what each one is to your servers: **Core server** for a server core's domain, **Site** with the site's name, **SSH** for the name SSH goes through on a Cloudflare Tunnel. Names come first in that order, then the rest. With nine names or more, a search box finds one.

### Turn on email codes once

The first time, a box at the top asks to **Turn on email codes for this Cloudflare account**. Email codes come from Cloudflare Zero Trust:

- If the account has never used Zero Trust, pick a **Team name**. People see it in the address of the sign-in page (for example `acme.cloudflareaccess.com`). Use lower case letters, digits and dashes.
- Click **Turn on email codes**. Runova sets Zero Trust up when it has to and turns on its **One-time PIN** login. Nothing changes for any name until you turn its switch on.

### Ask for a code on a name

1. Turn on the switch next to the name.
2. In **Who can get a code**, type an email address and press Enter (or a comma or space). Type `@company.com` (or just `company.com`) to let in everyone with an address there. You can paste a whole list, even one copied from a mail app as `Name <address>`; anything that is not an address or a domain is listed under the field with the reason. A new gate starts from the last list you used.
3. Pick how long people **Stay in for** after the code: 30 minutes, 6 hours, 24 hours (the default), 7 days or 30 days.
4. Read the sentence under the field, which says who can open the name and for how long, then click **Turn on email code**.

Try it in a private window: open the name, type your address and enter the code Cloudflare mails you. The pencil button changes the list or the time; **Turn off** in that dialog, or the switch, takes the gate off after asking. The open button next to it opens the name in your browser.

A gate only works on names that go through Cloudflare's proxy (the orange cloud). A name with the proxy off shows **Turn on proxy**, which turns it on for that name's records. A name that already has an Access application made somewhere else shows its name and **Open in Cloudflare**; Runova leaves it alone.

Runova also leaves the certificate challenge path (`/.well-known/acme-challenge/`) open on every gated name, so Let's Encrypt can still renew its certificate.

### The core server's domain

When the core domain goes **Through Cloudflare**, you can put the gate on it too. The app itself does not type codes: when the gate goes on, this computer gets its own pass (a Cloudflare Access service token, kept encrypted on this computer) and sends it with every request to the core domain.

Another computer of yours has no pass yet, so its app takes another way in (direct TLS or SSH). To let it through, connect the same Cloudflare account on that computer, open the Access tab or the core domain card there and click **Let this computer through**. The core domain card's check also says when the gate stopped this computer. Turning the gate off removes every computer's pass at Cloudflare.

### Shortcuts

The **Core domain** card (Through Cloudflare) and the **Domains** tab of a saved site show an **Email code on** or **Email code off** pill next to each name a connected zone holds. Click it to change the gate without leaving the page. If email codes are not turned on for the account yet, it opens this tab.

This needs **Account > Access: Apps and Policies > Edit**, **Account > Access: Service Tokens > Edit** and **Account > Access: Organizations, Identity Providers, and Groups > Edit** on the token. Without one of them, the tab names it and offers **Open Cloudflare's token page**.

### Limit by IP address

The **Limit by IP address** card lets only the addresses you list open a name, or one path on it. Everyone else gets Cloudflare's block page before anything reaches your server. Use it to keep an admin page to your office, or a whole name to your VPN.

1. Click **Add IP limit**.
2. Pick the **Name**, or **Every name in** the domain. Only names behind Cloudflare's proxy (the orange cloud) are listed, since the others go straight to your server.
3. Under **Covers**, keep **Every page**, or pick **One path** and type it (for example `/admin`). **Path and below** also covers everything under it, such as `/admin/users`; **Only this path** covers that one address.
4. In **Addresses that get in**, type an address or a range like `198.51.100.0/24` and press Enter (or a comma or space). A pasted list is split up, and anything that is not an address or a range is listed under the field with the reason. **This computer** adds the address this computer reaches the internet from.
5. Read the sentence under the field, which says who can open what, and click **Add limit**.

If this computer is not on the list, the dialog says so, since it would get the block page too. Let's Encrypt's certificate checks still get through a limit on a whole name, so renewals keep working.

Each limit shows what it covers and its addresses. The switch pauses a limit without losing it, the pencil changes it, and the trash deletes it after asking. A limit is a WAF custom rule, so it needs **Zone > Zone WAF > Edit** on the token and also shows on the Security tab. Cloudflare's Free plan holds five custom rules per domain; past that, the dialog shows Cloudflare's message.

## Servers tab

The **Servers** tab holds the DNS tokens your servers keep for this zone.

### DNS tokens on your servers (DNS-01)

A server that holds a DNS token for the zone can get wildcard certificates and certificates for names behind the Cloudflare proxy, using Let's Encrypt's DNS-01 check. Each token edits this zone's DNS and nothing else. Only servers with the server core installed are listed. If none are, the card tells you to install the core in Deploy first.

For each server you see whether it **Holds a DNS token** (with when it was last used) or has none for the zone, plus any last error. The buttons are:

- **Make a DNS token** (or **Make a new token** to replace one). Runova asks Cloudflare, with your account token, to create a token limited to this zone's DNS and sends it to the server. This needs the **User > API Tokens > Edit** permission on your main token.
- **Paste a token** opens a field where you paste a token you made yourself on Cloudflare, with only Zone > DNS > Edit on this zone. Click **Check and send**. Use this if your main token cannot create tokens.
- **Remove** asks first. If Runova made the token, it is also deleted at Cloudflare. A token you pasted stays on Cloudflare, so delete it there if nothing else uses it. Wildcard certificates on that server stop renewing until it has a token again.

When Cloudflare refuses a step for want of a permission, a yellow box names the permission to add to the token and offers **Open Cloudflare's token page**.

Once a server has the token, the **Issue a certificate** dialog on a site's SSL tab can use **Validate over DNS (Cloudflare DNS-01)**. See [Websites and certificates](deploy-websites-certificates.md#certificates).

## Turnstile tab

Turnstile is Cloudflare's free captcha. It stops bots on your forms, and most visitors never see a puzzle. A form needs a widget: the **site key** goes in your page, and the **secret** stays on your server, where it checks each visitor's token with Cloudflare.

Widgets belong to the Cloudflare account, not to one domain, and a widget can cover up to 10 domains. The tab shows the widgets that cover the open domain (or one of its subdomains). Click **All in account** to see every widget in the account, and **This domain** to go back. With seven widgets or more, a search box finds one by name, domain or site key.

This needs **Account > Turnstile > Edit** on the token. Without it, the tab names the permission and offers **Open Cloudflare's token page**. Add the permission, then click **I added it, try again**.

### Add a widget

1. Click **Add widget** (or **Add a widget for example.com** when there is none yet). The name and the domain start as the open domain.
2. Change the **Name** if you like, for example "Contact form".
3. Pick how it checks people: **Managed** (recommended, most visitors only see a short check, and a checkbox shows when a visit looks off), **Non-interactive** (the widget shows but never asks anyone to click) or **Invisible** (nothing shows at all).
4. Add or remove **Domains**. Paste a list or a URL and it is cleaned up to bare domains. The counter shows how many of the 10 are used.
5. **Advanced** holds options most sites leave alone: **Pre-clearance** (a solved widget also lets the visitor past Cloudflare challenges of that level on your site), and, on Enterprise plans only, **Region**, **Hide Cloudflare branding** and **Ephemeral IDs**. If your plan can't use one, Cloudflare's answer shows in the dialog.
6. Click **Create widget**.

The dialog then shows **Your widget is ready** with the site key, the secret (click **Show secret** to read it) and the code to paste: **HTML**, **React**, a **PHP check** and a **Node.js check**. The server code reads the secret from `TURNSTILE_SECRET`, so set that on your server rather than putting the secret in your code.

**Testing on localhost? Use Cloudflare's test keys** opens Cloudflare's dummy site keys and secrets. They always pass, always block or always ask the visitor to click, so a form can be tried on your own machine or in automated tests. Pair a test site key with a test secret.

### Manage a widget

Each widget shows its mode, its domains, its site key with a copy button, and **Get secret**, which reads the secret from Cloudflare only when you ask. Runova never keeps it.

- **Add to your site** opens the site key, the secret and the code again.
- The pencil edits the name, the mode, the domains and the advanced options. The site key stays the same, so your pages keep working.
- **Rotate secret** makes a new secret. By default the old one keeps working for 2 hours, so you have time to update your servers. Pick **Stop the old secret now** if the secret leaked. The new secret is shown right away.
- The trash deletes the widget after a confirmation. Forms that use it stop passing checks right away.

## Cloudflare on each server

Besides this page, Cloudflare shows up in a server's own sections:

- **Websites, SSL tab**: the **Cloudflare Origin CA** button has Cloudflare sign a certificate for a key the server makes. Only Cloudflare trusts it, so keep the site's records proxied and set SSL/TLS to Full (strict). It needs the SSL and Certificates permission. See [Websites and certificates](deploy-websites-certificates.md#cloudflare-origin-ca).
- **Websites, Domains tab**: arriving from **Point domain to a server** starts a new site with the pointed names.
- **Firewall section, Cloudflare-only origin card**: see below.

### Secure access

The easy way to close a server to everyone but you is **Secure access**. In **Deploy**, pick the server, click **Security**, then the **Connection** tab. As an Owner:

1. Keep the name that is filled in, or type your own, and pick one of your domains. Runova looks the name up as you type. A name that already has a DNS record for something else is refused, never overwritten.
2. Leave **Close SSH as well** on, or turn it off if other SSH programs have to get in.
3. Click **Turn on secure access**.

Runova gets nginx ready, connects the server to Cloudflare with a tunnel, adds the DNS record, puts the server core on the name, and then gets in through that name from this computer. Only when that worked does it close ports 80 and 443, and SSH last. If a step fails, the card says why, and the ports stay as they are. **Try again** goes on from there, **Undo** takes back what was made. You can leave the page while it works, but keep Runova open.

Things to know before you press the button:

- **Permissions.** The token needs **Account > Cloudflare Tunnel > Edit**. With **Account > Access: Apps and Policies > Edit** and **Account > Access: Service Tokens > Edit** as well, SSH moves behind Cloudflare and terminals and files in Runova keep working. Without those two, they stop until you open SSH again. The card says which it will be.
- **Your websites.** The sites Runova manages go through Cloudflare too. If one of them cannot (its domain is not in your Cloudflare account, or it receives mail), the card names it and leaves the ports and SSH open, unless you tick **Close the ports anyway**. Websites you set up on the server outside Runova stop answering when the ports close.
- **If the name stops answering**, because a DNS record was deleted for example, the server opens SSH again by itself after 15 minutes and closes it once the name is back. The app then tries the server's own address when Cloudflare does not let it in. This needs an up to date server core. On an older one SSH stays open.

Once it is on, **Check now** tests the name again. **Turn off** opens the ports, makes sure you get in over SSH, and only then removes the name, the tunnel and the records it made. Your websites point straight at the server again.

The first time, use a server whose provider gives you a console, so there is a way in that does not depend on the network.

The two sections below describe the same parts one by one, for when you want to set them up yourself.

### Cloudflare-only origin

In **Deploy**, pick the server, click **Firewall**, and find the **Cloudflare-only origin** card. It stops visitors from going around Cloudflare to the server's own address, in one of two ways you pick at the top under **How Cloudflare reaches this server**:

- **Cloudflare Tunnel**: the server runs cloudflared, which dials out to Cloudflare. Ports 80 and 443 close to everyone, and there is no address list to keep up to date. You also choose who may still open SSH.
- **Cloudflare IPs only**: ports 80 and 443 stay open, but only to Cloudflare's published addresses.

Only one is on at a time. The card shows the one that is on, and otherwise the one you looked at last.

### Cloudflare Tunnel

The tunnel needs nginx running on the server (it hands every request to nginx) and, if you use the server core's own domain, that domain set to **Through Cloudflare**. The card shows one of these states:

- **Off: no tunnel on this server**
- **Setting up: installing cloudflared and connecting**
- **Connected, but ports 80 and 443 are still open to everyone**: close them next.
- **Waiting for you to keep the firewall change**
- **On: no open web ports, everything comes through the tunnel**
- **On, but the firewall lets someone in again**: the card lists the rules.
- **Down: the tunnel lost its connection to Cloudflare**: the sites and the core domain do not answer. cloudflared restarts by itself; the server must reach Cloudflare on port 7844.

To set it up:

1. Click **Set up tunnel**.
2. Pick the Cloudflare account if you have more than one. The dialog lists every name on the server (the sites, and the core domain when it is on) and says whether it will go through the tunnel. A name that is not in that account stops answering once the ports close, so you have to tick that you understand.
3. Leave **Give SSH a name on the tunnel** on if you may want to close SSH's own port later. Nothing about SSH changes now.
4. Read the firewall commands, then click **Set up tunnel**. The dialog shows each step: the tunnel is made at Cloudflare and cloudflared is installed, it connects, the names are pointed at it, and only then do ports 80 and 443 close. If a step fails it stops there and says why; nothing in the firewall has changed until the last step. Click **Try again** to carry on from that step.
5. Keep the firewall change from the countdown banner, as with any firewall change.

**Change SSH access** decides who may open SSH while the tunnel is on:

- **Open as the firewall has it**: SSH works as it does today.
- **Cloudflare only**: SSH goes through the tunnel behind Cloudflare Access, and only this app holds the service token. Click **Test** first; **Apply** stays off until a test connection got in through the tunnel. From then on every SSH connection the app makes to this server (terminals included) goes through the tunnel. Other SSH tools need cloudflared and a token of their own.
- **Cloudflare Mesh only**: only your devices on Cloudflare Mesh reach SSH, at the server's Mesh address. Click **Add to Mesh** to make the server a Mesh node, install the Cloudflare One Client on this computer and sign in to your organization, then click **Test**. Apply stays off until SSH got in over Mesh.
- **Closed to everyone**: no SSH at all, and the app reaches the server through its core domain only. Only an Owner can choose it, and it needs the core domain set to Through Cloudflare, the confirmation phrase and your password. The change is kept over a new connection through the core domain.

Each SSH change is applied over the way in that will remain, so the server's lockout check proves you can still get in that way.

With SSH closed, every later change (opening SSH again, closing ports that opened again, turning the tunnel off) also goes through the core domain. The server cannot see an SSH connection then, so its lockout check asks for the phrase **apply without the ssh check** and your password before it applies anything. The change is kept over a new connection through the core domain, as before.

**Reopen SSH if the tunnel stays down** (break-glass, Owners only) is off by default. When on, and SSH is not open, the server opens SSH to everyone by itself after the tunnel has been down, or the core domain has not answered, for the minutes you pick (30 by default), raises an alert, and closes SSH again once both have been back for a few minutes. [Secure access](#secure-access) turns it on for you. With it off, a tunnel that fails while SSH is closed can only be fixed from your provider's console.

**Turn off** opens SSH to everyone again and either opens ports 80 and 443 to everyone or keeps them closed for the IP lock. cloudflared stops once you keep the change; then the names point straight at the server again (proxied, if you leave that ticked) and the tunnel, SSH's Access application and the Mesh node are removed at Cloudflare. To move to the IP lock without the sites going dark, turn the IP lock on first while the tunnel still runs, then turn the tunnel off and keep the ports closed for the lock.

While the tunnel is on, **Point domain to a server** points a name at the tunnel with a proxied CNAME instead of at the server's addresses.

While the tunnel is on, Cloudflare serves HTTPS for every name on it, so the sites need no Let's Encrypt certificate. The server pauses Let's Encrypt: it issues and renews nothing, raises no renewal alerts, and keeps the certificates it already has until the tunnel is off. **Force HTTPS** and **HSTS** work without a certificate. See [Behind the Cloudflare Tunnel](deploy-websites-certificates.md#behind-the-cloudflare-tunnel).

The tunnel's token never leaves the server once it is sent: the server keeps it encrypted and writes it only for cloudflared, readable by root alone. The account token stays in this app.

### Cloudflare IPs only

With **Cloudflare IPs only** chosen, the card shows one of four states:

- **Off: every address reaches ports 80 and 443**
- **Waiting for you to keep the firewall change**
- **On: only Cloudflare reaches ports 80 and 443**
- **On, but the firewall no longer matches** (the card lists rules not allowed yet, rules still open to everyone and rules that are no longer Cloudflare's)

It also shows how many IPv4 and IPv6 ranges the core has from Cloudflare and when it fetched them (the core refreshes the list daily), and whether Authenticated Origin Pulls are on.

Admins can click **Lock to Cloudflare** (or **Bring up to date** when it is already enabled), and **Turn off** to open the ports to everyone again.

1. Click **Lock to Cloudflare**. A dialog explains that ports 80 and 443 will only answer Cloudflare's published addresses and that nginx will log each visitor's own address.
2. Optionally tick **Also require Cloudflare's client certificate on HTTPS (Authenticated Origin Pulls)**. It is turned on for the zones of this server's sites first.
3. Check **Site domains on this server**. Any domain that is not proxied (DNS only, no record, or not in your Cloudflare account) is flagged, because it would stop answering once the lock is on. Turn the proxy on for those names first. The server core's own domain is listed too when it is on.
4. Read the exact firewall commands. If the safety guard blocks the change, it says why and the button stays disabled.
5. Click **Lock to Cloudflare** to apply. A firewall countdown starts, and you must keep the change from the banner over a new SSH connection or it is undone. See [Firewall and security](deploy-firewall-security.md).

If the firewall changed but nginx did not take its part, a warning points you to the Websites section.

The lock works with the server core's own domain when that domain is set to **Through Cloudflare** (Security, Connection tab): the app keeps reaching the core through Cloudflare, with each request signed by your computer's device key. A core domain set to **Straight to the server** would be cut off, so the lock refuses until you switch it to Through Cloudflare or turn it off. See [Core domain](deploy-websites-certificates.md#core-domain).

## Tips

- Start with the token card. If anything seems off, **Check again** tells you which permission is missing.
- Preview before you apply when pointing a domain, and keep the proxy on if you plan to use the origin lock.
- Use **Development mode** while you are changing a site, then switch it off.
- Prefer **Full (strict)** with a real certificate on the server.
- Use the **Help** page (`F1`) and its **Ask the guide** chat for more. See [Help center](help-center.md).

## Related

- [Deploy overview](deploy.md)
- [Websites and certificates](deploy-websites-certificates.md)
- [Firewall and security](deploy-firewall-security.md)
- [Servers and setup](deploy-servers-setup.md)
- [Remote](remote.md)
- [Help center](help-center.md)
