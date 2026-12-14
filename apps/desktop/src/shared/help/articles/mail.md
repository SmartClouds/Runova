---
title: Mail, your own email server
category: Ship
order: 45
summary: Put Runova Mail on a server of yours with one press. It gives you mailboxes at your own domains, webmail, apps for phones, and everything to run it from here.
keywords: mail, email, e-mail, email server, mail server, mailbox, inbox, domain email, custom domain, own domain, self-hosted email, webmail, smtp, mx, spf, dkim, dmarc, sendgrid, resend, brevo, email routing, catch-all, alias, forward, gmail alternative, google workspace alternative, install mail, update mail, mail backup
route: /mail
---

Runova Mail is an email server that runs on a server of yours. Cloudflare receives your mail and hands it over, the server keeps it, and a sending service such as SendGrid, Resend or Brevo sends what you write. It is free on every plan.

## What you need

- A Linux server with about 1 GB of memory, set up under [Deploy](deploy.md).
- A domain at Cloudflare. Your Cloudflare account is connected under **Deploy**, **Cloudflare**, see [Cloudflare](cloudflare.md).
- An account at SendGrid, Resend or Brevo to send mail. Receiving works without one.

No port has to be open on the server. Mail comes in through a tunnel that the server makes itself.

## Install it

Open **Mail**. Pick the server and the domain, type the email address and password you want to sign in with, and click **Install**. Runova then does this, and shows each step:

1. installs Docker when it is missing
2. installs the mail server and its storage
3. makes your account, the owner
4. makes a Cloudflare token for the mail server, which can only change the account your domain is in
5. gives the server its address, such as `mail.example.com`
6. connects it to your Runova account, so phones get notifications

If a step fails, it says why. **Try again** goes on from there and repeats nothing that is done. A step with a clock is left for the guide, which opens afterwards.

> Your main Cloudflare token stays on this computer. If it may not make other tokens, the guide shows which permissions to pick and asks for one, once.

## Add your domains

Under **Domains** is every domain of your Cloudflare account. Click **Add** next to one. Mail for it comes in from then on, and the records that let others trust your mail (SPF, DKIM and DMARC) are written for you.

If the domain already gets mail somewhere else, such as Google Workspace, Runova lists what would stop and asks first. **Remove** puts back what was there before.

## People and addresses

Under **People** you give somebody a mailbox. They choose their own password the first time they sign in. Under **Addresses** you decide what arrives where: one person can have many addresses, and one address can go to several people.

Nobody can read the mail of others, not even an owner.

## Connect to one that runs already

Click **Connect to one that runs already** and type its address, your email address and your password. The mail server does not have to be installed with Runova. A domain admin sees only their own domains.

Runova keeps the sign-in encrypted on this computer. **Disconnect**, in the menu with the server's name, forgets it. The server and all mail stay as they are.

## Updates and backups

Under **Notifications and updates** you see when there is a newer version. Click **Update**. Runova makes a backup first. If the new version does not start, the one before comes back by itself, with all its mail.

Under **Backups** you find one for every night. Write down the recovery key that is shown there. Without it, nobody can open a backup, you included.

## When something does not work

- **The mail server does not answer.** Runova tries its address first and then goes through SSH, so the panel works while DNS is still changing. If both fail, look at its log under **Deploy**, **Apps**.
- **Mail does not come in.** Open **Connection**. It looks at every part from Cloudflare to the server, says what is wrong and offers to repair it.
- **Cloudflare can read mail on the way**, as with every service in front of a mail server. On your server, messages and files are encrypted.
