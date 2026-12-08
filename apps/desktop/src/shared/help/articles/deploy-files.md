---
title: Server files
category: Deploy
order: 35
summary: Browse a Deploy server's files in the two-pane file manager. Pick the server's own disk, a container or a Docker volume, then upload, download, rename, delete, change permissions and edit text files.
keywords: files, file manager, changed files, file integrity, manifest, new script, web shell, expected files, release, browse files, container files, volume files, docker volume, docker cp, upload, download, database dump, backup, uploads folder, config file, edit in container, permissions, chmod, stopped container, distroless, partial listing, admin, sftp, server disk
route: /deploy
---

The **Files** section of a server in Deploy is the same file manager as [SSH files](ssh-files.md): this computer on the left, the server on the right, and a **Transfers** card at the bottom. What makes it different is the source picker at the top. You can browse the server's own disk, the file system inside a container, or a Docker volume.

That covers the jobs that used to need a terminal and `docker cp`: pulling a database dump out of a volume, putting an uploads folder into one, or fixing a config file inside a running container.

## Where to find it

Open a server in **Deploy** and click **Files** in the section strip, between **Containers** and **App Store**. There are two shortcuts as well:

- In the **Containers** section, open a container and click **Browse files** in its panel.
- On the **Volumes** tab of the **Containers** section, click the folder button on a volume's row.

Both open the Files section already pointed at that container or volume. The choice is part of the page address, so a refresh or a link brings you back to the same place.

## Pick a source

The first box says what you are browsing:

| Source | What you see | What it needs |
| --- | --- | --- |
| **Server disk** | The server's own files over SFTP, starting in your login's home folder | Only the SSH login you saved in Remote |
| **Container** | The file system inside one container, running or stopped | A sign-in to the server core with the Admin role, and Docker running |
| **Volume** | One Docker volume, shown from its root as `/` | A sign-in to the server core with the Admin role, and Docker running |

When you pick **Container** or **Volume**, a second box lists what the server has. Containers show their state next to the name, for example `shop-api-1 (running)` or `migrate-once (exited)`. Type in the box to find one by name.

The DevHost has no SSH, so it offers only **Container** and **Volume**, and starts on containers.

## What you can do

Everything in [SSH files](ssh-files.md) works here: drag files and folders between the panes, answer the overwrite question with **Overwrite**, **Keep both** or **Skip**, cancel and retry transfers, create folders, and keep working on another page while files move. Transfers show in the status bar, and you can move the file manager to the bottom panel or a window of its own, as with any SSH server.

In a running container that has a shell, and in any volume, you can also rename, delete, change permissions and edit text files in place. An uploaded file gets the owner of the folder it lands in, and with a shell it appears all at once (it is written under a temporary name first, then moved into place).

### Stopped containers and containers without a shell

A stopped container, or one built without a shell (a "distroless" image), can still be listed, and you can still upload, download and create folders. **Rename**, **Delete**, **Permissions** and **Edit** are turned off. A note above the server pane says why, for example "The container is stopped. Start it to rename, delete or change permissions." Hover a turned off menu item to read the same reason. **Permissions and properties** still opens, but only to look.

Without a shell, uploads are written straight into place, not under a temporary name.

### Only part of a folder is listed

In a stopped or shell-less container, a folder is read from an archive Docker makes of it, and for a very large folder (such as `/usr`) that read stops after a size limit. The pane then says **Only part of this folder is listed**. Open a folder further down, or start the container to see everything.

## When it cannot open

| Message | What to do |
| --- | --- |
| **Not signed in** | Sign in to the server core in the card underneath. The server disk works without a sign-in. |
| **Files in containers and volumes are for Admins** | Your role on this server is lower than Admin. Ask an Owner to raise it. The server disk still works. |
| **Docker is not installed** or **Docker is not running** | Click **Open Containers** to install or start it. |
| **No containers** or **No volumes** | The server has none yet. They show up once an app or a compose stack makes them. |
| **(name) is not on (server) anymore** | The container or volume in the address was removed or renamed. Pick another one. |

## Changed files on a website

Every website that an app Runova deployed has a **Files** tab of its own: open the site in the **Websites** section and pick **Files**. It compares what is on the server now with the release Runova deployed, so a file someone planted, such as a web shell in an upload folder, stands out.

When a release is deployed, the core writes down every file in its folder (name, size, permissions and a SHA-256 hash). The check compares the folder with that list, and also asks Docker which files changed inside the app's containers since they started. It runs every hour, at once when a web shell answers on the site, and when you click **Check now**. Files whose size and time did not move are not read again, so a check of a big site stays quick.

The tab lists what it found in three groups: **Added** (a rename counts here), **Changed** (also files whose permissions changed) and **Deleted**. A **new script** (a `.php`, `.sh`, `.py` or similar file, anything starting with `#!`, or a file someone may run) is red and comes first, and it raises a critical **Files changed on a website** alert, which [Telegram](deploy-telegram-notifications.md) can send too. A script that was already in the release and changed is red as well, without an alert. Links are listed with where they point and never followed.

Admins can do more on each row:

- **Show** opens the start of the file (64 KB at most) as plain text, read-only. A file that changed since the release shows what changed against the copy the release kept.
- **Open in Files** opens the folder in this section: the release folder on the server's disk, or the container.
- Pick rows and click **This is expected** to stop them showing, with a reason that goes to the audit trail. You can expect a whole folder instead, such as an uploads folder; a new script in it still shows. An expected file that changes again shows again.

Some things are not covered: a release deployed before this feature has no list of its files, so the tab says **No manifest for this release** and checks only the containers until the next deploy. Volumes and folders mounted from the server are not checked. A website that points at an address rather than an app Runova deployed has nothing to compare with.

To look inside the files for web shells and backdoors, including volumes and mounted folders, use the website's [Malware](deploy-malware-scan.md) tab.

## Safety

Browsing a container or volume goes through the server core, never through folders on the host. Each path is kept inside the container or the volume, and file names never reach a shell. Every download and every change (upload, new folder, rename, delete, permissions) is written to the server's audit trail, which Admins can read in the **Security** section.

A volume is opened through a small helper container that the core starts for it, with no network. It is removed after five minutes without use. Links inside a volume stay inside it: a link to `/config` means the volume's own `/config`, and a link that climbs out with `..` stops at the volume's root.

## Related

- [SSH files (SFTP)](ssh-files.md)
- [Malware scan of a website](deploy-malware-scan.md)
- [Deploy: containers and stacks](deploy-containers-stacks.md)
- [Deploy: firewall and security](deploy-firewall-security.md)
- [Deploy](deploy.md)
