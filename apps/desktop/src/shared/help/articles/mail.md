---
title: Mail, your own email server
category: Ship
order: 45
summary: Put Runova Mail on a server of yours with one press. It gives you mailboxes at your own domains, webmail, apps for phones, and everything to run it from here.
keywords: mail, email, e-mail, email server, mail server, mailbox, inbox, domain email, custom domain, own domain, self-hosted email, webmail, open my mail, smtp, mx, spf, dkim, dmarc, sendgrid, resend, brevo, sending service, email routing, catch-all, alias, forward, gmail alternative, google workspace alternative, install mail, update mail, mail backup, recovery key, two-factor, mail notifications, mail log
route: /mail
---

Runova Mail is an email server that runs on a server of yours. Cloudflare receives your mail and hands it over, the server keeps it, and a sending service such as SendGrid, Resend or Brevo sends what you write. People read their mail in the browser or in the Runova Mail app. It is free on every plan.

## What you need

- A Linux server with about 1 GB of memory, set up under [Deploy](deploy.md).
- A domain at Cloudflare. Your Cloudflare account is connected under **Deploy**, **Cloudflare**, see [Cloudflare](cloudflare.md).
- An account at SendGrid, Resend or Brevo to send mail. Receiving works without one.

No port has to be open on the server. Mail comes in through a tunnel that the server makes itself.

## Install it

Open **Mail**. Pick the **Server** and the **Domain** (or **Choose it later**), then fill in **Your name**, the **Email address** you want to sign in with (any address works) and a **Password**, and click **Install**. Runova then does this, and shows each step:

1. **Docker**, installed when it is missing
2. **The mail server and its storage**
3. **Start**
4. **Your account**, the owner
5. **A Cloudflare token of its own**, which can only change the account your domain is in
6. **The address**, such as `mail.example.com`
7. **Notifications on phones**, through your Runova account

If a step fails, it says why. **Try again** goes on from there and repeats nothing that is done.

> Your main Cloudflare token stays on this computer. If it may not make other tokens, Runova shows which permissions to pick and asks for one, once.

### The setup guide

When the install is done, **Set up your mail server** opens with four short steps: **Connect Cloudflare**, **Choose the address**, **Add your domains** and **Connect a sending service**. Steps the install already did are ticked. At **That is all**, click **Open it** to see your mail in the browser, or **Go to the overview**.

## The overview

**Overview** is the first page of the panel. **What is left to set up** lists what still needs you: **Connect Cloudflare**, **Choose the address**, **Add a domain**, **Connect a sending service**, **Save the recovery key**, **Keep backups somewhere else** and **Turn notifications on**. Below it are the number of people and domains, how much mail there is and how much space is free, charts of mail that came and went out, and the latest lines of the server's log.

The **Checks** card follows a message the whole way, from its sender to this server, and says what is wrong. An owner can click **Repair** to put it right. **Look again** checks once more.

## Read your mail

Everyone reads mail in the browser, at the server's address. Click the server's name at the foot of the panel's menu and then **Open it in the browser**. Somebody who is not an admin sees **Your mailbox is in the browser** instead of the panel, with **Open my mail**.

The Runova Mail app for phones signs in with the same email address and password (and a code when two-factor sign-in is on). It finds the server at `mail.` and your domain by itself, and asks for the address only when it is somewhere else.

## Add your domains

Under **Domains** is every domain of your Cloudflare account. Click **Add** next to one. Mail for it comes in from then on, and the records that let others trust your mail (SPF, DKIM and DMARC) are written for you.

If the domain already gets mail somewhere else, such as Google Workspace, Runova lists what would stop and asks first.

Open a domain to see how it receives and sends mail and which service it sends with. Under **Everything else** you choose what happens to mail for an address nobody has: **Give it to somebody** or refuse it. To stop using a domain, open it and click **Remove** in the **Remove this domain** card. That puts back what was there before.

## Send mail

Under **Sending**, click **Connect one** and paste a key from SendGrid, Resend or Brevo. With more than one, **Make it the usual one** picks the one domains use unless you set another for a domain. **New key** replaces a key, and **Remove** forgets the service.

## People and addresses

Under **People**, click **Add somebody** to give somebody a mailbox, as a person, a domain admin, an admin or an owner. They choose their own password the first time they sign in. Open a person to give them a new password, turn off their two-factor sign-in, turn the account off or delete it.

Under **Addresses** you decide what arrives where: one person can have many addresses, and one address can go to several people.

Nobody can read the mail of others, not even an owner.

## Watch the server

- **Log** says what became of each message. Subjects and texts are not in it.
- **Activity** says who changed what on the server.
- **Connection** shows how mail and people get to the server: the **Cloudflare** connection and the **Address** where everybody opens their mail.

## Connect to one that runs already

Click **Connect to one that runs already** and type the **Address of the mail server** (where you open your mail in a browser), your email address and your password. When your account has two-factor sign-in, type the code from your authenticator, or **Use a recovery code**. The mail server does not have to be installed with Runova. A domain admin sees only their own domains.

![The Mail page asking for the address of the mail server, your email address and your password.](images/mail-connect.webp)

Runova keeps the sign-in encrypted on this computer. **Disconnect**, in the menu with the server's name, forgets it. The server and all mail stay as they are. In the same menu, **Add a mail server** connects another one, and you switch between them there.

## Your account

**Your account on it**, in the menu with the server's name, opens your own account on the server: your **Password** and **Name**, **Two-factor sign-in** (click **Turn on**, and keep the recovery codes), and **Where you are signed in**, with **Sign all others out**.

## Notifications and updates

Under **Notifications and updates**, **Notifications** says whether phones are told about new mail, how many listen and when the last one was told. Phones are woken through runovahq.com, which learns that there is something new, and never who wrote or what. If they are off, the owner makes a key in their Runova account (**Open your account**), pastes it and clicks **Connect**. **Turn off** stops them.

To update, click **Look now**. When there is a newer version, click **Update to** and the version. Runova makes a backup first. If the new version does not start, the one before comes back by itself, with all its mail.

## Backups

Under **Backups** you find one for every night, and **Back up now** makes one at once. **Another place**, with **Choose a place**, keeps a copy away from the server.

In the **Recovery key** card, click **Show the key** and write it down or put it in a password manager, not on this server. Without it, nobody can open a backup, you included.

## When something does not work

- **The mail server does not answer.** Runova tries its address first and then goes through SSH, so the panel works while DNS is still changing. If both fail, look at its log under **Deploy**, **Apps**.
- **Mail does not come in.** Open **Overview** and look at **Checks**. It looks at every part from Cloudflare to the server, says what is wrong and offers to repair it.
- **Cloudflare can read mail on the way**, as with every service in front of a mail server. On your server, messages and files are encrypted.
