// The user guide in English, chapter "Notifications and email" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const messages: ChapterText<'messages'> = {
    title: 'Notifications and email',
    notifications: {
        title: 'Notifications',
        body: (g) => html`
<p>ItemLogistics can tell you when something important happens - an item is checked out, stock runs low, or someone logs in: as a push notification on your phone, or as an email (see ${g.see('email-notifications')} below).</p>
<p>Push notifications are sent through ntfy, a free and open-source service.</p>
<p>Go to ${g.path('Settings', 'Notifications')} (Admin only) to set up push notifications.</p>

${g.part(null, 'How ntfy works')}
<p>ntfy is a simple push notification service. You create a private "topic" (think of it like a private channel name), and anyone subscribed to that topic receives the messages sent to it. The free tier at <code>ntfy.sh</code> works for most teams, or you can run your own ntfy server if you prefer to keep everything self-hosted.</p>
${g.steps([
    html`Install the <strong>ntfy app</strong> on your phone (available for iOS and Android - search "ntfy" in your app store)`,
    html`In the app, subscribe to a topic of your choosing (e.g. <code>my-inventory-alerts</code>). Use a name that others are unlikely to guess to keep your alerts private`,
    html`In ItemLogistics, go to ${g.path('Settings', 'Notifications')} and enter the same topic name`,
])}
${g.note(html`If you want your notifications to be private, use a long or hard-to-guess topic name - anyone who knows your topic name can read your notifications on the public ntfy.sh service. Alternatively, set up a free ntfy account (<code>ntfy.sh/app</code>) and use an auth token to lock it down.`)}

${g.part(null, 'Setting up notifications')}
${g.table(['Field', 'Notes'], [
    [g.w('Server URL'), html`Leave as <code>https://ntfy.sh</code> unless you run your own ntfy server`],
    [g.w('Topic'), 'Your private channel name - must match what you subscribed to in the ntfy app. Leave blank to disable all notifications.'],
    [g.w('Auth Token'), 'Optional. If you have a paid ntfy account or a self-hosted server with access control, paste your token here to authenticate. Leave blank for the free public service.'],
])}

${g.part(null, 'Choosing which events send a notification')}
<p>Each event has its own on/off switch. Turn on only the ones that matter to you:</p>
${g.table(['Event', 'When it fires'], [
    [g.w('Item checked out'), 'Any time a reusable item is checked out to someone'],
    [html`<strong>Item returned</strong>`, 'Any time a checked-out item is returned, also into check'],
    [g.w('Item marked lost'), 'Any time a checkout record is marked as lost'],
    [html`<strong>Low stock alert</strong>`, 'After a consumable item is used and the quantity falls to or below the minimum level'],
    [g.w('User login'), 'Any time any user logs into the app'],
])}
<p>Notifications are sent one at a time, each as soon as ntfy answered the one before, so a single change usually arrives within a second or two. When ntfy answers that it is busy (HTTP 429 or a 5xx status), the next one waits about a second. While ntfy cannot be reached, they wait and are sent once it is back; notifications older than 6 hours are no longer sent. If ntfy refuses the auth token (HTTP 401 or 403), notifications stop until the server, topic or token is changed or ${g.w('Send Test')} gets through. Clearing the topic drops the notifications still waiting.</p>

${g.part(null, 'Testing your setup')}
<p>After filling in the Server URL and Topic, click ${g.w('Save')}, then click ${g.w('Send Test')}. A test notification is sent immediately. If you see it on your phone, everything is working. The result (HTTP status) is shown next to the button so you can diagnose any issues.</p>

${g.part(null, 'Clearing your token')}
<p>If you need to remove a saved auth token, click ${g.w('Clear token')} next to the token field. The token is deleted and future notifications are sent without authentication.</p>

${g.part('email-notifications', 'Email notifications')}
${g.moduleOff('email')}
<p>Who gets emails about what is set in the card ${g.w('Email notifications')} under ${g.path('Settings', 'Modules', 'Email Delivery', 'Configure')} (Admin only), below the mail server. Set up the mail server first, see ${g.see('password-reset')}.</p>
${g.table(['Field', 'Notes'], [
    [g.w('Send to'), html`The roles whose users get the emails. Beside each role the card shows how many of its people have an email address; the address is set in ${g.path('Settings', 'Users')}. Suspended users get none.`],
    [g.w('More addresses'), 'Up to 20 other addresses, separated by commas, for example a shared mailbox. They get every email that is switched on here.'],
    [g.w('Events'), html`The same five events as for push notifications, with switches of their own. ${g.w('Item marked lost')} and <strong>Low stock alert</strong> are on at first.`],
    [g.w('Summary'), html`One email with low stock, due maintenance and expiring items, daily or on Mondays at 07:00 in the time zone of ${g.path('Settings', 'General')}. Without anything to report no email is sent. ${g.w('Send summary now')} sends it at once with the saved settings, at most once a minute.`],
])}
<p>Nobody gets an email until a role is ticked or an address is entered. What happens within about a minute arrives as one email, so 20 checkouts are one email with 20 lines. An item that stays low on stock is reported once, not after every use. The emails are in the language of the admin who saved the card last.</p>
<p>While the mail server cannot be reached, the emails wait for up to 24 hours. The line at the bottom of the card says when the last email was sent, or why it could not be sent. It covers the last 7 days.</p>
<p>Everybody can switch off single emails for themselves under ${g.see('my-account')}. This does not apply to ${g.w('More addresses')}. The emails link to that page only if a ${g.w('Public Base URL')} is set under ${g.path('Settings', 'General')}.</p>
${g.note(html`On a hosted setup run by a service provider, only the primary admin account can change ${g.w('More addresses')}. Every admin can choose the roles, the events and the summary.`)}`,
    },
    'password-reset': {
        title: 'Email & Password Reset',
        body: (g) => html`
<p>Forgot your password? On the login screen, click <strong>Forgot password?</strong> and enter your username. If your account has an email address on file and the app has been set up to send email, you'll get a message with a link to choose a new password. The link expires after 30 minutes and can only be used once. The same name or email address can be entered at most 5 times within 15 minutes from one network address; after that the page asks to wait.</p>
<p>If email hasn't been set up yet, ask an Admin to reset your password for you from ${g.path('Settings', 'Users')} instead.</p>

${g.part(null, 'Setting up email (Admin)')}
<p>ItemLogistics sends these emails through a mail server (SMTP): one in your own network, or your email provider's. Go to ${g.path('Settings', 'Modules', 'Email Delivery', 'Configure')} and fill in:</p>
${g.table(['Field', 'Notes'], [
    [g.w('Server'), html`The name of the mail server without a port, for example <code>mail.example.com</code>. It must be the name in the server's certificate.`],
    [html`${g.w('Encryption')} &amp; ${g.w('Port')}`, html`<strong>STARTTLS</strong> usually uses port 587, <strong>TLS</strong> port 465. Most providers offer both. ${g.w('None')} is only for a relay in your own network that needs no login (often port 25).`],
    [html`<strong>User name</strong> &amp; ${g.w('Password')}`, 'The login of the mail account, often its full email address. Some providers need an app password made for this. Leave the user name empty for a server without a login.'],
    [g.w('From address'), 'The sender. Most mail servers accept only an address that belongs to the account.'],
    [g.w('From name'), 'The name recipients see, e.g. "ItemLogistics"'],
])}
<p>Click ${g.w('Save')}, then send a test email with the card below the form. If it fails, the card says why, for example a refused login, a wrong port or a certificate that is not trusted. The last card on the page, ${g.see('email-notifications')}, sets who gets emails about what happens in the inventory.</p>
<p>The password is stored as plain text in the database and is part of every backup, so use an account that can only send. The page never shows a saved password: an empty field keeps it. When the server name changes, the password must be entered again.</p>
<p><strong>A mail server with a certificate of your own authority:</strong> the certificate is always checked. To trust your own certificate authority, copy its certificate (PEM format, the file name ending in <code>.crt</code>) to <code>/usr/local/share/ca-certificates/</code> on the server that runs ItemLogistics, then run:</p>
${g.code(`sudo update-ca-certificates
sudo systemctl restart itemlogistics`)}
<p>Without DNS in your network, a line with the mail server's address and name in <code>/etc/hosts</code> is enough. If the app was installed with <code>--lan</code>, the mail server must be in one of the address ranges given there. The connection to the mail server does not use an HTTP proxy.</p>
<p>You'll also need a ${g.w('Public Base URL')} set under ${g.path('Settings', 'General')} - this is the web address your team uses to reach the app (for example <code>https://inventory.example.com</code>), so the reset link in the email points somewhere your team can actually open. Without it, reset emails are only sent if the app was opened with the name or IP address of the computer it runs on.</p>
${g.note('On a hosted setup run by a service provider, only the primary admin account can view or change the mail server and Public Base URL, to keep other admins from redirecting password-reset links off the account.')}`,
    },
};
