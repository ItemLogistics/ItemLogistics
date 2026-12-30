// The user guide in English, chapter "Server" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const server: ChapterText<'server'> = {
    title: 'Server',
    installation: {
        title: 'Installation',
        body: (g) => html`
<p>ItemLogistics is installed once, on a Linux server. Everybody else opens it in the browser and installs nothing. This chapter is for the person who looks after the server.</p>

${g.part(null, 'What the server needs')}
<ul>
    <li>Debian 12, Debian 13, Ubuntu 24.04 or Ubuntu 26.04, 64-bit (x86-64), with systemd.</li>
    <li>Internet only for step 1. After that, everything works in a closed network.</li>
    <li>The package <code>itemlogistics-&lt;version&gt;-linux-x64.tar.gz</code> and its <code>.sha256</code> file, for example on a USB stick. Both are at <code>github.com/ItemLogistics/ItemLogistics/releases</code>.</li>
</ul>

${g.part(null, 'Install')}
${g.steps([
    html`Install four programs while the server still has internet:
${g.code('sudo apt update && sudo apt install libatomic1 curl iproute2 python3')}`,
    html`Copy both files into one folder on the server. Not into <code>/tmp</code>, as programs often cannot run there. Then check the package in this folder. For <code>&lt;version&gt;</code>, always enter the version from the file name:
${g.code('sha256sum -c itemlogistics-<version>-linux-x64.tar.gz.sha256')}
Go on only if the answer ends in OK.`,
    html`Unpack the package into a new folder and start the installer:
${g.code(`mkdir itemlogistics-<version>
tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C itemlogistics-<version>
sudo sh itemlogistics-<version>/app/system/install.sh`)}`,
    html`Answer the questions of the installer, see below.`,
    html`Open <code>http://&lt;server&gt;:5050</code> in a browser right away and create the first Admin, see ${g.see('first-login')}. Until then, anybody who opens this page can do it.`,
])}
<p>The installer asks in English:</p>
<ul>
    <li><strong>May the app reach the internet?</strong> With <code>y</code> nothing is blocked, and every device that can reach the server can open the app. A firewall can limit that. With <code>n</code> the app reaches only the server and the networks of the next question, and only devices in these networks can open it.</li>
    <li><strong>Networks of the clients</strong> (only after <code>n</code>): the networks of the computers and phones that use the app. Enter takes the networks of the server. Other networks are typed like this, with a space between them: <code>192.168.10.0/24 10.20.0.0/16</code>. A VPN and a reverse proxy in a container have networks of their own, which must be named too. How to change this later is in ${g.see('internet')}.</li>
    <li><strong>Set up HTTPS with a local CA now?</strong> With <code>y</code>, the server makes its own certificate. Phones need HTTPS for the camera, see ${g.see('custom-https')}. It can also be done later.</li>
</ul>
<p>If something is missing, the installer names it and changes nothing.</p>

${g.part(null, 'Look after the app')}
<p>The app runs in the background and starts with the server. These commands help:</p>
${g.code(`systemctl status itemlogistics          # does it run?
sudo journalctl -u itemlogistics -f     # watch the log, Ctrl+C ends it
sudo systemctl restart itemlogistics    # start it again`)}
<p>The program is in <code>/opt/itemlogistics</code>, the data in <code>/var/lib/itemlogistics</code>. The ${g.see('database', 'nightly backup')} has to be switched on once.</p>`,
    },
    updates: {
        title: 'Updates',
        body: (g) => html`
<p>${g.path('Settings', 'App Info')} shows the installed version. ItemLogistics does not look for new versions by itself. So look from time to time at <code>github.com/ItemLogistics/ItemLogistics/releases</code>.</p>
<p>An update needs two files and no internet: the package <code>itemlogistics-&lt;version&gt;-linux-x64.tar.gz</code> and its signature file with the ending <code>.sig.json</code>. An Admin installs it in the browser, or it is installed at the server.</p>

${g.part(null, 'Install in the browser')}
<p>This works over HTTPS, or in a browser on the server itself. Everybody who works with the app is interrupted for about a minute, so choose a quiet moment.</p>
${g.steps([
    html`Copy both files to this computer and open ${g.path('Settings', 'App Info')}.`,
    html`Under ${g.w('Install update from file')}, choose the signature file. The page then shows the new version and what is new in it.`,
    'Choose the package. It is sent to the server and checked.',
    html`Click ${g.w('Install update')} and confirm. The page can stay open: it says when the server is restarting and how the update ended.`,
])}
<p>If the page says that the server has not begun yet, run the command it shows at the server. After ten minutes without a start, the request is taken back and nothing was changed.</p>
<p>${g.w('Last update')} keeps the result. If there is no form, the page says why, or shows the command for the server.</p>

${g.part(null, 'Install at the server')}
${g.steps([
    'Copy both files onto a USB stick and plug it into the server.',
    html`Find the name of the stick, for example <code>sdb1</code>:
${g.code('lsblk')}`,
    html`Install the update. Put the name of the stick in place of <code>sdX1</code>:
${g.code(`sudo mkdir -p /media/usb
sudo mount -o ro,nosuid,nodev,noexec /dev/sdX1 /media/usb
sudo itemlogistics-update apply /media/usb/itemlogistics-<version>-linux-x64.tar.gz
sudo umount /media/usb`)}`,
    html`Look at the result:
${g.code('sudo itemlogistics-update status')}`,
])}
<p>The package is checked first. If something is wrong with it, the app keeps running and nothing changes. During the update, the app is away for about a minute, with a large database for up to 15 minutes.</p>
<p>The update saves all data before it changes anything. If the new version does not start properly, the old one comes back with its data. What was entered in the meantime is lost. With PostgreSQL the data does not go back, see ${g.see('database')}.</p>
<p>If a version has failed on this server, <code>apply</code> refuses it the next time. Once the cause is fixed, write <code>apply --reinstall</code> in place of <code>apply</code> in the command above.</p>

${g.part(null, 'Go back to the previous version')}
<p>This only says what would happen:</p>
${g.code('sudo itemlogistics-update rollback')}
<p>This goes back, with the data from before the update:</p>
${g.code('sudo itemlogistics-update rollback --yes')}
<p>This goes back and keeps the data of now:</p>
${g.code('sudo itemlogistics-update rollback --keep-data --yes')}
${g.warn(html`With <code>rollback --yes</code>, everything entered since the update is gone from the app. It is only kept in a backup on the server.`)}
<p>With PostgreSQL the data always stays as it is, also with <code>rollback --yes</code>, see ${g.see('database')}.</p>
<p>Both ways also bring back the networks the app was allowed to reach before the update. Networks added since then have to be entered again, see ${g.see('internet')}.</p>

<p>Versions before 1.3 do not know ${g.see('prepared-orders', 'prepared orders')}. If the data of now is kept, hand over or cancel every open prepared order before going back. If that was missed:</p>
<ul>
    <li><strong>The newer version will be installed again:</strong> leave the quantities as they are. Cancelling the prepared order there brings the consumables back.</li>
    <li><strong>It will never be installed again:</strong> correct the quantity of these consumables by hand. Reusable items are shown as in check, and ${g.w('OK, back to stock')} releases them.</li>
    <li><strong>It was corrected by hand, and the newer version came back after all:</strong> lower the quantity again before cancelling the prepared order.</li>
</ul>

${g.part(null, 'When the power fails during an update')}
<p>Switch the server on again. It puts things in order before the app starts: either the update is finished, or the old version is back with its data (with PostgreSQL the data stays as it is). <code>sudo itemlogistics-update status</code> says which.</p>

${g.part(null, 'A package without a signature')}
<p>A package you built yourself has no <code>.sig.json</code> file. Install it like this:</p>
${g.steps([
    html`Save the data with ${g.path('Settings', 'Database', 'Download Backup')}. With PostgreSQL, save the database on its server with <code>pg_dump</code> instead, see ${g.see('database')}.`,
    html`Check the package, unpack it into a new folder and start its <code>install.sh</code>, as in ${g.see('installation')}.`,
])}
<p>If the new version does not start properly, the old program comes back, but <strong>not the old data</strong>. Then restore the backup before anybody goes on working, see ${g.see('database')}. With PostgreSQL the steps are in <code>docs/database.md</code>.</p>
<p>More on updates, also on the free disk space they need, is in <code>docs/updating.md</code>. These files are not on the server, but at <code>github.com/ItemLogistics/ItemLogistics</code>.</p>`,
    },
    database: {
        title: 'Database Backup & Restore',
        body: (g) => html`
<p>A backup holds all data: items, clients, users, bookings and settings. Admins find it under ${g.path('Settings', 'Database')}.</p>
<p>The page says under ${g.w('Database in use')} where the data is. If it names PostgreSQL, the last part of this section counts.</p>

${g.part(null, 'Download a backup')}
<p>Click ${g.w('Download Backup')}. The browser saves a <code>.db</code> file with the date and time in its name. Everybody can go on working meanwhile.</p>
<ul>
    <li>Do this before every big change, such as an import.</li>
    <li>Keep the file on another computer, and where only Admins can open it. It can hold the password of the mail account.</li>
    <li>An uploaded HTTPS certificate is not in it.</li>
    <li>Licence keys are encrypted in it, see ${g.see('software')}. Only the file <code>licence.key</code> makes them readable, and that is not in it. On the server this file is in <code>/var/lib/itemlogistics</code>, and it is in the nightly backup too. When you move to another server, take it along.</li>
</ul>

${g.part(null, 'Back up every night')}
<p>The server can save all data by itself every night at 02:00. Switch this on once, on the server:</p>
${g.code('sudo sh /opt/itemlogistics/current/system/setup-autobackup.sh')}
<p>The backup is a <code>.tar.gz</code> file in the folder <code>~/backups/autobackups</code> of the user who ran the command. Only the newest one is kept, so copy it to another computer regularly.</p>
<p>The page ${g.path('Settings', 'Database')} cannot restore this file. The commands for it are in <code>docs/operation.md</code>. This file is not on the server, but at <code>github.com/ItemLogistics/ItemLogistics</code>. Keep a copy of these instructions with the backups.</p>

${g.part(null, 'Restore a backup')}
${g.warn('Restoring replaces all data. Everything entered since the backup is then missing.')}
${g.steps([
    html`Open ${g.path('Settings', 'Database')} and click ${g.w('Download Backup')}, so that the data of now is kept.`,
    html`Under ${g.w('Restore from Backup')}, choose the <code>.db</code> file at ${g.w('Backup File')}.`,
    html`Click ${g.w('Restore Database')} and confirm.`,
])}
<ul>
    <li>Users and passwords come from the backup too. Everybody else has to sign in again, with the password of that time.</li>
    <li>You stay signed in if your account is in the backup.</li>
    <li>The HTTPS settings of this server stay.</li>
    <li>A backup of an older version is brought up to date by itself.</li>
    <li>A damaged file, or one that is not from ItemLogistics, is refused. Nothing is changed then.</li>
    <li>The file may have up to 4096 MB.</li>
</ul>
<p>The server also keeps the previous data as <code>inventory.db.bak</code> in <code>/var/lib/itemlogistics</code>, until the next restore.</p>
<p>The app no longer knows the numbers of ${g.see('seals', 'seals')} that were used since the backup. Look at the sealed cases afterwards.</p>

${g.part(null, 'With PostgreSQL')}
<p>Normally the data is in one file on the server, with SQLite. Nothing has to be set up for that, and it is right for nearly everybody. The data can also be in PostgreSQL, a database server of its own. That makes sense where one already runs and is backed up. It does not make the app faster.</p>
<ul>
    <li>${g.path('Settings', 'Database')} then has no backup and no restore. The database is backed up on its server with <code>pg_dump</code>.</li>
    <li>The nightly backup above then saves only the certificates and keys. Both backups are needed.</li>
    <li>If an update fails or is taken back, only the program goes back. The data stays as it is.</li>
    <li>While the database cannot be reached, the pages at <code>http://&lt;server&gt;:5050</code> say so. With HTTPS set up in the app, the browser finds no server until then. The app goes on by itself afterwards. A message that was just being sent can arrive twice.</li>
</ul>
<p>To move the data from SQLite to PostgreSQL, first make a new, empty database, as described in <code>docs/database.md</code>. That file also has the address for a database on another computer. It is not on the server, but at <code>github.com/ItemLogistics/ItemLogistics</code>. Nobody can work during the move.</p>
${g.steps([
    html`Click ${g.w('Download Backup')}, then stop the app on the server:
${g.code('sudo systemctl stop itemlogistics')}`,
    html`Write the address of the database into the file <code>/etc/itemlogistics/database.env</code>. For a database on the same server:
${g.code(`sudo mkdir -p /etc/itemlogistics
sudo sh -c 'umask 077; echo "ITEMLOGISTICS_DATABASE=postgres:///itemlogistics?host=/run/postgresql" > /etc/itemlogistics/database.env'`)}`,
    html`Check the database. The last line must contain <code>database-ready</code>:
${g.code('sudo itemlogistics-server database check')}`,
    html`Move the data. The last line must contain <code>"event":"moved"</code>:
${g.code('sudo itemlogistics-server database move --from /var/lib/itemlogistics/inventory.db')}`,
    html`Start the app and look at a few items:
${g.code('sudo systemctl start itemlogistics')}`,
])}
<p>If the move is refused, the last line says why. Take the address out of the file again, and the app starts with the old data.</p>
<p>The old file stays. These commands make it usable again while the app is stopped, and end the sign-ins in it. Then rename <code>database.env</code> and start the app:</p>
${g.code(`sudo itemlogistics-server database use --db /var/lib/itemlogistics/inventory.db &&
sudo itemlogistics-server migrate --for-restore --db /var/lib/itemlogistics/inventory.db`)}
${g.warn('The old file has the data of the day of the move, also the accounts and passwords. Everything entered since then is missing in it.')}`,
    },
    'admin-reset': {
        title: 'Reset the Admin Password',
        body: (g) => html`
<p>If there is another Admin, the server is not needed: that person sets a new password under ${g.path('Settings', 'Users')}. If email is set up, ${g.w('Forgot your password?')} on the sign-in page helps too, see ${g.see('password-reset')}.</p>
<p>Otherwise, set a new password on the server while the app runs:</p>
${g.code('sudo sh /opt/itemlogistics/current/system/reset-admin-password.sh')}
<ul>
    <li>The command asks for the new password twice. It needs at least 8 characters.</li>
    <li>It applies to the oldest Admin account that is not suspended. If all of them are suspended, it takes the oldest one and reactivates it. At the end, the command names the account.</li>
    <li>This account is signed out on all devices.</li>
    <li>If the sign-in page still asks to wait after failed sign-ins, the wait ends within 15 minutes. It ends at once with <code>sudo systemctl restart itemlogistics</code>.</li>
</ul>
<p>If the service has another name than <code>itemlogistics</code>, add that name at the end of the command.</p>`,
    },
};
