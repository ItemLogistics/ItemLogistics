// The user guide in English, chapter "Server" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const server: ChapterText<'server'> = {
    title: 'Server',
    installation: {
        title: 'Installation',
        body: (g) => html`
<p>ItemLogistics runs on a Linux server. Everybody uses it in a browser, on a computer, a phone or a tablet; there is nothing to install on those.</p>

${g.part(null, 'Install on an air-gapped server')}
<p>ItemLogistics runs quietly in the background as a service on one Debian or Ubuntu server with systemd, and you reach it from your browser. The server needs the internet only for its first setup; after that, everything works in the closed network.</p>
${g.steps([
    html`While the server still has internet, install the packages it needs. They are the same on Debian 12 and 13 and on Ubuntu 24.04:
${g.code('sudo apt install libatomic1 curl iproute2 python3')}`,
    html`Copy the package <code>itemlogistics-&lt;version&gt;-linux-x64.tar.gz</code> and its <code>.sha256</code> file to the server, for example on a USB stick, and check it with <code>sha256sum -c</code>.`,
    html`Unpack it into a new folder and run its installer:
${g.code(`mkdir itemlogistics-<version>
tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C itemlogistics-<version>
sudo sh itemlogistics-<version>/app/system/install.sh`)}`,
])}
<p>The installer first checks the server: the system, systemd, the packages from step 1 that the app needs to run, and port 5050. If something is missing, it says what and changes nothing. Then it asks for the networks of the computers and phones that will use the app. The app may then reach only the server and these networks, nothing on the internet; press Enter to take the server's own network. It also offers to set up HTTPS, see ${g.see('custom-https')}. It installs the app in <code>/opt/itemlogistics</code>, keeps the data in <code>/var/lib/itemlogistics</code>, starts the app at boot and waits until it answers.</p>
<p>When it finishes, open <strong>http://&lt;your-server-ip&gt;:5050</strong> right away and create your admin account, before anyone else can reach the server.</p>
<p>To check on the app or read its logs later, use:</p>
${g.code(`systemctl status itemlogistics     # is it running?
journalctl -u itemlogistics -f     # watch the logs
sudo systemctl restart itemlogistics`)}
${g.note(html`<strong>Linux requirements:</strong> a 64-bit (x86-64) Debian or Ubuntu system with systemd, and the four packages from step 1. Everything else comes with the package. Unpack it on a normal disk: programs often cannot run from <code>/tmp</code> or a USB stick. <code>python3</code> is only for the nightly backup, which does not run until you ${g.see('database', 'set it up')}.`)}

${g.part(null, 'Upgrading')}
<p>A new version arrives as two files: the package <code>itemlogistics-&lt;version&gt;-linux-x64.tar.gz</code> and its signature <code>itemlogistics-&lt;version&gt;-linux-x64.tar.gz.sig.json</code>. The server needs no internet for it. Copy both files onto a USB stick, plug it into the server and run:</p>
${g.code(`sudo mkdir -p /media/usb
sudo mount -o ro,nosuid,nodev,noexec /dev/sdX1 /media/usb    # lsblk shows the stick's partition
sudo itemlogistics-update apply /media/usb/itemlogistics-<version>-linux-x64.tar.gz
sudo umount /media/usb`)}
<p>Before it stops anything, the updater checks the signature, that the version is newer than the installed one, the package's checksum and every file in it, and the free disk space. If a check fails, it says why and the app keeps running untouched. Then it stops the app, saves a copy of the database and the other data (sign-in keys, certificate), switches to the new version and starts it. If the new version does not answer properly, it goes back to the old version with the database exactly as it was before; whatever was entered in those few minutes is lost. The app is away for about a minute, longer while a large database is upgraded. Once the app is stopped, pressing <kbd>Ctrl</kbd>+<kbd>C</kbd> or losing the SSH connection does not interrupt the update; <code>status</code> shows how it ended.</p>
${g.code(`sudo itemlogistics-update status          # installed and previous version, how the last update ended
sudo itemlogistics-update rollback --yes  # back to the previous version and its database`)}
<p><code>rollback --yes</code> returns to the version before the last update and to the database as it was before that update: everything entered since then is lost, but it is kept in a backup copy first. Without <code>--yes</code> it only tells what it would do. To keep the current data instead, use <code>rollback --keep-data --yes</code>. A rollback also puts back the network settings of the air-gap drop-in as they were at that update.</p>
<p>If the power fails or the server is switched off during an update, the server puts itself in order the next time it starts, before the app starts: if the new version had not been running healthy yet, the old version comes back with its data exactly as before the update; if it had, the update is finished. The update is never tried again by itself. <code>status</code> shows how it ended. A version that had to be rolled back is not installed again until you run <code>apply --reinstall</code> with it, once the cause is fixed. Details are in <code>docs/updating.md</code>.</p>
<p>A package without a signature file, for example one you built yourself, is installed with its own installer: take a backup (${g.path('Settings', 'Database', 'Download Backup')}), check the package with <code>sha256sum -c</code>, unpack it into a new folder and run its <code>install.sh</code> as above. The new version is installed beside the old one and uses the same data.</p>
<p>If it does not start properly, the installer switches back to the old program, but <strong>not to the old data</strong>: the new version may have changed the database already. In that case, restore the backup under ${g.path('Settings', 'Database')} before anybody continues to work. <code>docs/operation.md</code> describes the way without the browser.</p>`,
    },
    updates: {
        title: 'Updates',
        body: (g) => html`
<p>${g.path('Settings', 'App Info')} shows the installed version. ItemLogistics does not look for new versions by itself, so ask the person who looks after your server for the newest package from time to time.</p>
<p>To update, copy the new package and its <code>.sig.json</code> file to the server and run <code>sudo itemlogistics-update apply &lt;package&gt;</code>, as in ${g.see('installation', 'Upgrading')}. It restarts the service and waits for it: the restart can take up to 15 minutes while a large database is upgraded. If the new version does not start properly, the old one comes back with its database.</p>`,
    },
    database: {
        title: 'Database Backup & Restore',
        body: (g) => html`
<p>Go to ${g.path('Settings', 'Database')} (Admin only) to download a backup of your data or restore from a previous backup.</p>

${g.part(null, 'Downloading a backup')}
<p>Click ${g.w('Download Backup')}. The app creates a clean snapshot of your data while staying fully online, then downloads it as a <code>.db</code> file named with the current date and time.</p>
${g.note('Store backups in a safe location outside the server machine. A good habit is to download a backup before any major change (bulk import, user restructure) and before upgrading the app.')}
<p>The server can also save all data every night at 02:00. This does not run until somebody switches it on, once, on the server:</p>
${g.code('sudo sh /opt/itemlogistics/current/system/setup-autobackup.sh')}
<p>The archive is in <code>~/backups/autobackups</code> of the user who ran the command. Only the newest one is kept, so copy it to another machine regularly. How to restore it is in <code>docs/operation.md</code>.</p>

${g.part(null, 'Restoring from a backup')}
${g.steps([
    html`Go to ${g.path('Settings', 'Database')}.`,
    html`Click <strong>Choose File</strong> under ${g.w('Restore from Backup')} and select a <code>.db</code> file previously downloaded from this page.`,
    html`Click ${g.w('Restore Database')} and confirm the prompt.`,
])}
<p>The app automatically saves a copy of your current data before overwriting, giving you a safety net if the restore needs to be undone. Others can keep working, but whatever they change during the restore is lost too. A file that is damaged or does not come from ItemLogistics is refused, and nothing is changed. A backup from an older version is updated automatically. Accounts and passwords also come from the backup, so everybody else signs in again, with the password from the backup. You stay signed in if your account is in the backup.</p>
${g.warn(html`<strong>Restore replaces all current data.</strong> Every item, user, checkout record, and setting is overwritten with the contents of the backup file. Only the HTTPS settings of this server stay, because its certificate is not in the backup. Always download a fresh backup immediately before restoring so you have a copy of the current state.`)}`,
    },
    'admin-reset': {
        title: 'Reset the Admin Password',
        body: (g) => html`
<p>An admin can set a new password for any other user in ${g.path('Settings', 'Users')}. If the admin password itself is lost and email is not set up for ${g.w('Forgot your password?')}, set a new one on the server while the service runs:</p>
${g.code('sudo sh /opt/itemlogistics/current/system/reset-admin-password.sh')}
<p>The script asks for the new password twice. It also signs the admin account out on every device. It comes with the package. If the service has another name than <code>itemlogistics</code>, give the name as the first argument. A wait after failed sign-ins is not ended by a new password set here or in ${g.path('Settings', 'Users')}: it runs out within 15 minutes, or restart the service.</p>`,
    },
};
