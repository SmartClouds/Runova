---
title: WordPress sites
category: Deploy
order: 84
summary: Connect a WordPress site with the Runova Connector plugin, pull its themes and plugins into a project, change them with your agents and deploy them back, with every deploy checked and easy to roll back.
keywords: wordpress, wp, wp-admin, runova connector, connector plugin, connection key, change key, new key, read only key, read and write key, theme, plugin, must-use plugin, mu-plugin, pull, deploy, roll back, rollback, snapshot, conflicts, ignore files, http sign-in, basic auth, plain http, audit log, disconnect, revoke, multisite
route: /deploy
---

Runova works on a WordPress site through a small plugin on the site, the **Runova Connector**. Once a site is connected, you pull its themes and plugins into a project on this computer, let your agents work on them, and deploy the changes back. The site keeps a snapshot before every deploy, so a deploy can always be rolled back.

## Where to find it

Open **Deploy**. Under the servers in the rail on the left is the **WordPress sites** group with a count, and at its end the **Connect a WordPress site** button. Each site in the group shows its host, when Runova last reached it, and a **Read-only** or **Plain HTTP** chip when that applies. If Deploy has nothing in it yet, the empty page has the same button and a **Get the Runova Connector** card.

WordPress sites are kept with your servers, so when those are locked with a passkey, the site page asks you to unlock them first. See [Deploy](deploy.md).

## Put the connector on the site

1. Click **Download the plugin** on the **Get the Runova Connector** card, or in the **Connect a WordPress site** dialog. The site needs WordPress 6.0 and PHP 7.4 or newer.
2. In wp-admin, open **Plugins**, **Add New**, **Upload Plugin**, then install and activate the zip.
3. Open **Tools**, **Runova Connector** (on a multisite network it is in the network admin). Under **Create a connection key**, pick the **Access**: **Read only** if you only want to pull, or **Read and write** to deploy as well. Give it a **Label** if you like, choose how long the connection lasts (**Until revoked**, or 1 to 90 days) and click **Create key**.
4. Click **Copy key**. The key is shown only once. It starts with `rnwp1`, works once, and only for 15 minutes.

> [!TIP]
> The **Connections** tab of the connector page lists every computer connected to the site, and **Revoke** cuts one off.

## Connect a site

Click **Connect a WordPress site** and paste the key into **Connection key**. Runova reads it before anything is sent and shows the **Site**, the **Access** and how many minutes the key still works.

![The Connect a WordPress site dialog, with the connection key field and the link to download the plugin.](images/deploy-wordpress-connect.webp)

- **Name in Runova (optional)** is the name the rail shows.
- Turn on **The site asks for an HTTP sign-in** when the site sits behind a browser password, and fill in **User name** and **Password**. If the site answers that it needs one, the switch turns on by itself.
- A site on plain `http://` needs **Allow plain HTTP for this site** before **Connect** works. Requests are still signed, but anyone on the network can read the files on the way. Use HTTPS if the host offers it. A site on your own computer (`localhost`) needs no such choice.

Click **Connect**. The site's page opens.

## The site's page

The strip at the top has **Overview**, **Themes and plugins**, **Projects**, **Deploys** and **Access**.

- **Overview** shows the **Site** (WordPress and PHP versions, the active theme, HTTPS and the connection, with **Check again**), the **Connector** (its version, signing, the rescue guard and the health check) and **File changes** (whether deploys, the built-in editors and the file system may write). When a newer connector is out, the **Version** row offers **Update to** that version.
- **Themes and plugins** lists the **Themes**, **Plugins** and **Must-use plugins**, with **Active** and **Network active** chips. See [Themes, plugins and projects](#themes-plugins-and-projects).
- **Projects** lists the projects linked to the site, with **Open** and **Pull** on each.
- **Deploys** lists the latest deploys and their state, from **Started** to **Deployed** or **Rolled back**. See [Roll back a deploy](#roll-back-a-deploy).
- **Access** holds the connection, the key, the name, the HTTP sign-in and the audit log. See [Access and keys](#access-and-keys).

## Themes, plugins and projects

A project holds one or more of the site's themes and plugins as folders. There are three ways to get there:

- **From the site.** On **Themes and plugins**, a theme or plugin that is in no project yet says so, with **Add to a project**. The folder button next to it makes a new project with just that one.
- **A new project.** On **Projects**, click **New project**, or open **Projects** in the menu, click the arrow next to **New Project** and pick **WordPress site**. Pick the site (**Which site?**), then **Which themes and plugins?**, then a **Name** and **Folder**, and click **Create project**. Runova pulls the files and offers **Open the project**.
- **A project you have.** On **Projects**, click **Link an existing project**. Or open the project's **Edit project** dialog and, at **Project type**, click **Switch to a WordPress project**. Folders that already hold files are left as they are; use **Pull latest** afterwards to compare.

A linked project gets a **WordPress** tab on its page. It shows the site and whether the key may deploy, the **Changes since the last sync** (added, modified and deleted files), the themes and plugins in the project (**Add** brings in more, **New theme or plugin** starts one), and the files the project ignores. **Unlink** ends the link and leaves the files where they are.

## Pull from the site

Click **Pull latest** on the project's **WordPress** tab, or **Pull** next to the project on the site. The **Pull** dialog lists the **Incoming changes** and what is **Left out**. When a file changed on both sides, you choose per file: **Keep mine** (the default) or **Take the site's**, or for all of them at once **Keep all of mine** or **Take all from the site**. Click **Pull**. Afterwards, **Copies kept for the conflicts** lists the versions that were not kept, so nothing is lost.

## Deploy to the site

Click **Review and deploy**. The dialog lists the **Changes**, what is **Left out** and what is **Ignored for this project**. Click a file to compare it with the site's copy. Some changes need you to say yes first: tick **Deploy these anyway** for warnings, and **Overwrite the site's version** when the site changed the same file since your last pull. Click **Continue**, read the summary and click **Deploy now**.

The site takes a snapshot, writes the files and checks that it still works. If the check fails, it puts the snapshot back by itself. The finished deploy shows its **Health checks**.

> [!NOTE]
> A deploy never activates a plugin or switches the theme. Your agents' files and Runova's own files never leave this computer.

### Leave files out

Click the eye button on a file (**Leave out of the sync…**) to ignore that file, its folder, or every file with that extension. Tick several files to ignore them at once; the message has **Undo**. The **Ignored files and folders** section on the **WordPress** tab lists every pattern, written like a `.gitignore`, and where it applies, with **Stop ignoring** to bring a file back.

## Roll back a deploy

On the site's **Deploys**, click **Roll back** next to a deploy and confirm. The site keeps its last five snapshots. If files changed on the site since that deploy, Runova says so first, and **Roll back anyway** throws those changes away.

## Access and keys

The **Connection** card on **Access** shows whether this computer has a **Read-only key** or a **Read and write key**, the site's address, how requests travel, when it was connected and last reached, the connector's version and when the key expires.

### Change key

Use **Change key** to give this computer more access, less access, or a fresh key, for example after you revoked the old one or reinstalled the connector:

1. Click **Change key**. Step 1, **Make a key on the site**, has **Open Runova Connector**, which opens the connector page in wp-admin. Make a key there and copy it.
2. Paste it into **New connection key**. Runova shows the access now and with the new key, how long the key still works, and what changes: whether this computer will be able to deploy, or can still pull but not deploy.
3. Click **Change key**.

The name, the linked projects and the HTTP sign-in stay as they are. Runova then revokes the old key on the site. If it cannot, it says so, and you revoke it under **Tools**, **Runova Connector**, **Connections**.

A key made on another site is refused right away, and it still works for its own site. When something else stops the change (the vault is locked, the HTTP sign-in is wrong, a pull or deploy is running), the key has not been used, so you can try again with the same one.

### Name, HTTP sign-in and plain HTTP

- **Name** changes the name in Runova. Click **Save**.
- **HTTP sign-in** stores the browser password the site asks for, with **Change** and **Remove**.
- On a plain HTTP site, a notice says the files travel unencrypted. Turning off **Allow plain HTTP for this site** stops Runova from reaching it.

### Audit log

The **Audit log** lists what was done on the site through the connector: **When**, **What**, by which **Connection** and **From** which address. **Load older entries** goes further back. wp-admin shows the same log.

### Disconnect

**Disconnect** removes the site from Runova. **Also revoke this computer's key on the site** is on by default and recommended, so the key cannot be used again. Projects linked to the site keep their files and offer **Link to a connected site**.

## Good to know

- A read and write key lets Runova change code on the site. Make read-only keys for computers that only need to pull.
- **Overwrite the site's version** and **Roll back anyway** both throw away changes made on the site. Pull first when in doubt.
- Your agents can also work with WordPress sites through [AI access](ai-access.md), but connecting a site always happens here.

## Related

- [Deploy](deploy.md)
- [Projects](projects.md)
- [FTP and SFTP sites](deploy-ftp-sftp.md)
