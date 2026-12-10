---
title: Firewall for requests (WAF)
category: Deploy
order: 44
summary: Check every request to a website against the OWASP Core Rule Set with ModSecurity, start in Detect only, allow what trips on real visitors, then switch to Block.
keywords: waf, web application firewall, firewall for requests, modsecurity, owasp, core rule set, crs, sql injection, xss, detect only, block, paranoia, exclusion, false positive, 403, nginx, deploy
route: /deploy
---

The firewall for requests sits inside nginx and looks at every request to a site before it reaches the app. It uses ModSecurity with the OWASP Core Rule Set, which knows SQL injection, script injection, path traversal, shell commands, Log4Shell and many other attacks. It is optional and set per site. It is not the server's [host firewall](deploy-firewall-security.md), which decides which ports are open at all.

## Install it on the server

In **Websites**, open a site and its **Security** tab. Until the firewall is on the server, the **Firewall for requests** section offers **Install the firewall** to Admins and Owners. nginx has to be set up by Runova first. Installing changes no site; it runs as a job you can follow:

- It installs libmodsecurity from the distribution's packages, on Debian, Ubuntu, Rocky, Alma and other RHEL family systems.
- For the distribution's own nginx it installs the distribution's ModSecurity module.
- For nginx from nginx.org it builds the module for that exact nginx version. When Docker is on the server, the build runs in a throwaway container. Otherwise it runs on the server, and the packages it needed for building are removed again. nginx is then held at its version, because the module only loads into the nginx it was built for.
- It downloads the Core Rule Set from its official release, checked against a pinned checksum, and loads it once for all sites with the engine off.

If nginx refuses the module, nginx is put back exactly as it was and the job log says why.

## Off, Detect only and Block

Each site picks a mode:

- **Off**: requests reach the app without the firewall looking at them. Every site starts here.
- **Detect only**: every request is checked and what the firewall would refuse is noted, but everything is let through. Always start here.
- **Block**: requests that match the rules get 403 and never reach the app.

Block can only be picked once the site has been saved in Detect only, so no site goes straight from nothing to refusing requests. Like the rest of a site's settings, the mode goes live with **Save** and **Apply**.

The **paranoia level** sets how many rules run. **Standard** (level 1) catches the common attacks and rarely trips on real visitors. **Strict** (level 2) catches more and trips on more normal requests too, so watch Detect only for a while after choosing it.

## What it would have blocked

Once the site runs in Detect only, the section lists the last 7 days of what the firewall would have refused, grouped by rule and path: the rule's number and what it looks for, how many requests from how many addresses, when it last happened and an example of what matched. **Read again** asks the server for the newest.

Requests marked **look normal** came from an address that did nothing else suspicious, got an ordinary answer and tripped only this one rule. Those are often false alarms: a search box that takes quotes, a rich text editor, a webhook sending odd JSON.

What the firewall finds is read together with [attack detection](deploy-attacks.md), so keep detection on for the site under **Traffic**.

## Allow this here

**Allow this here** beside a finding opens a dialog that shows, before anything changes, exactly what the exclusion lets through, in words and as the rule the server will write. Pick how far it reaches:

- **Rule N on this path**: only that rule, only for requests under the path. Usually the right one.
- **Rule N on the whole site**: that rule checks nothing on this site.
- **Every rule on this path**: nothing under the path is checked at all. Only for a path that takes odd input by design, such as a webhook.

A path matches by its start, so `/search` also covers `/search/advanced`. It starts with `/` and holds only letters, digits and `/ - . _ ~ ! * ( ) + , = @ :`. **Add exclusion** puts it in the site's **Exclusions** list, and it goes live with **Save** and **Apply**. A finding an exclusion already covers is marked **Allowed**. A site has up to 100 exclusions. Turning the firewall off keeps them for next time.

## Switching to Block

When requests that look normal tripped the firewall in the last 7 days, picking **Block** asks first, saying how many of the requests it caught looked like real visitors. **Keep Detect only** leaves the site as it is so you can allow those first; **Switch to Block** goes ahead.

## Alerts and auto-block

The alert is **Firewall for requests on a website**. In Detect only it is a notice, since nothing was refused; once Block refuses requests it is a warning. It reaches the app, the phone and [Telegram](deploy-telegram-notifications.md) like the other attacks. With **Firewall for requests** ticked under [Auto-block](deploy-attacks.md#block-attackers-automatically), an address whose requests Block refused is blocked as well. A new server ticks it; a server set up before keeps its kinds until an Owner ticks it. What Detect only lets through never blocks anyone.

## Limits

- It protects the sites nginx serves, not the server core's own address, and not a site that only redirects.
- It uses the Core Rule Set as it comes; it does not take rules of your own.
- nginx from nginx.org is held at its version while the firewall is installed, so the module keeps loading. To move to a newer nginx, release the hold on the server (`apt-mark unhold nginx`, or `dnf versionlock delete nginx`), upgrade, then install the firewall again so the module is built for the new version.
