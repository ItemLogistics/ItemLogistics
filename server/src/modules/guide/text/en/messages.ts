// The user guide in English, chapter "Notifications and email" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const messages: ChapterText<'messages'> = {
    title: 'Notifications and email',
    notifications: {
        title: 'Notifications',
        body: (g) => html`
<p>ItemLogistics can send a message when something happens, for example when an item is checked out or stock runs low. It comes as a push message on the phone or ${g.see('email-notifications', 'by email')}. An Admin sets up both.</p>

${g.part(null, 'Push messages on the phone')}
<p>Push messages come through the free app <strong>ntfy</strong>. A message goes to a topic, and every phone that has subscribed to this topic shows it.</p>
${g.steps([
    html`Think of a topic that nobody can guess, for example <code>warehouse-7f3k9q</code>.`,
    html`Install the app <strong>ntfy</strong> on the phone, from the App Store or Google Play. Subscribe to the topic there.`,
    html`In ItemLogistics, open ${g.path('Settings', 'Notifications')} and enter the same topic under ${g.w('Topic')}.`,
    html`Under ${g.w('Events')}, switch on what should send a message.`,
    html`Click ${g.w('Save')}, then ${g.w('Send Test')}. The test message appears on the phone.`,
])}
${g.note(html`Whoever knows the topic can read its messages on the public service <code>ntfy.sh</code>. A topic can be protected in an account there or on an ntfy server of your own. ItemLogistics then needs the ${g.w('Auth Token')}.`)}
${g.table(['Field', 'Notes'], [
    [g.w('Server URL'), html`<code>https://ntfy.sh</code>, or the address of your own ntfy server.`],
    [g.w('Topic'), 'The topic the phones have subscribed to. While it is empty, no push message is sent.'],
    [g.w('Auth Token'), html`Only for a protected topic. The page never shows a saved token, and an empty field keeps it. ${g.w('Clear token')} removes it.`],
])}

${g.part(null, 'The events')}
${g.table(['Event', 'A message is sent when'], [
    [g.w('Item checked out'), 'an item or a kit is checked out.'],
    [g.w('Item returned (checked in)'), 'an item or a kit comes back, also into check.'],
    [g.w('Item marked lost'), 'something that is checked out or in check is marked as lost.'],
    [g.w('Low stock alert (after consume)'), 'stock has been used and only the minimum or less is left. For an item without a minimum, no message is sent.'],
    [g.w('User login'), 'somebody signs in.'],
    [g.w('Software or licence due'), html`an end is near or past, or a regular check is due, see ${g.see('software')}. It comes once a day from 07:00, and only while that module is on.`],
])}
<p>Items that are booked together come in one push message. Push messages are in the language the app had when ${g.path('Settings', 'Notifications')} was last saved.</p>

${g.part(null, 'When no push message arrives')}
<ul>
    <li>The test uses the saved settings, so click ${g.w('Save')} first. The result stands beside ${g.w('Send Test')}.</li>
    <li>${g.w('✗ Failed (HTTP {0})', 0)} means: no topic is saved, or the ntfy server did not answer. Check the address, and whether the server may reach it (${g.see('internet')}).</li>
    <li>The numbers 401 and 403 mean: the token is missing or wrong. No more messages are sent until the settings are corrected or a test gets through.</li>
    <li>While the ntfy server cannot be reached, messages wait and are sent later. After 6 hours they are dropped.</li>
</ul>

${g.part('email-notifications', 'Email notifications')}
${g.moduleOff('email')}
<p>The same events can come by email, together with a summary of what needs attention. The mail server has to be set up first: ${g.see('password-reset')}.</p>
${g.steps([
    html`Open ${g.path('Settings', 'Modules')}, and at ${g.w('Email Delivery')} click ${g.w('Configure')}. The section ${g.w('Email notifications')} is the last one on the page.`,
    html`Under ${g.w('Send to')}, tick the roles whose users should get emails. Other people are entered under ${g.w('More addresses')}.`,
    html`Under ${g.w('Events')}, switch on what should send an email.`,
    html`Under ${g.w('Summary')}, choose when it should come.`,
    html`Click ${g.w('Save')}.`,
])}
${g.table(['Field', 'Notes'], [
    [g.w('Send to'), html`Beside each role stands how many of its people have an email address. The address is entered under ${g.path('Settings', 'Users')}. Suspended users get no emails.`],
    [g.w('More addresses'), 'Up to 20 addresses, separated by commas, for example a shared mailbox. They get every event that is switched on, and the summary.'],
    [g.w('Events'), html`The events of the table above, with switches of their own. ${g.w('Item marked lost')}, ${g.w('Low stock alert (after consume)')} and ${g.w('Software or licence due')} are on at first.`],
    [g.w('Summary'), html`${g.w('Daily at 07:00')} or ${g.w('Mondays at 07:00')}, in the time zone of ${g.path('Settings', 'General')}. It lists low stock, maintenance that is overdue or due within 14 days, and items that have expired or expire within 30 days. While the module for ${g.see('software')} is on, it also lists those with an end that is near or past, or a check whose day has come. With nothing to report, no email is sent. ${g.w('Send summary now')} sends it at once, with the saved settings.`],
])}
<ul>
    <li>What happens within about a minute comes in one email.</li>
    <li>An item that is low on stock is reported once. It is reported again only after its stock was above the minimum in between.</li>
    <li>Who gets the summary in the morning gets no second email about the software and the licences in it.</li>
    <li>The emails are in the language the app had when this section was last saved.</li>
    <li>While the mail server cannot be reached, emails wait for up to 24 hours. The last line of the section says when the last email was sent, or why it was not.</li>
    <li>Everybody can switch off single emails for themselves, see ${g.see('my-account')}. This does not work for ${g.w('More addresses')}.</li>
</ul>
${g.note(html`When a service provider runs the server for somebody else, it can be set so that only the first Admin can change ${g.w('More addresses')}. The provider has to switch this on at the server, see <code>PROFESSIONAL_SERVICES_HOSTED</code> in <code>docs/operation.md</code> at <code>github.com/ItemLogistics/ItemLogistics</code>.`)}`,
    },
    'password-reset': {
        title: 'Email & Password Reset',
        body: (g) => html`
${g.part(null, 'Forgotten password')}
<p>An Admin can always set a new password: under ${g.path('Settings', 'Users')}, click ${g.w('Edit')} in the row of the user and fill in ${g.w('New Password')}. If the only Admin has forgotten the password, see ${g.see('admin-reset')}.</p>
<p>Once email is set up, everybody can do it alone:</p>
${g.steps([
    html`On the sign-in page, click ${g.w('Forgot your password?')}.`,
    html`Enter the username or the email address and click ${g.w('Send reset link')}.`,
    html`Open the link in the email, enter the new password twice and click ${g.w('Reset password')}.`,
])}
<p>The link works once and for 30 minutes. The new password signs the account out on all devices.</p>
<p>The page gives the same answer whether or not it knows the name. If no email arrives, the account may have no email address: ask an Admin. After 5 requests for the same name within 15 minutes, the page asks to wait.</p>

${g.part(null, 'Setting up email')}
<p>This is for Admins. ItemLogistics sends its emails through a mail server, either in your own network or at your email provider.</p>
${g.steps([
    html`Open ${g.path('Settings', 'Modules')}, switch on ${g.w('Email Delivery')} and click ${g.w('Configure')} there.`,
    html`Fill in the form as in the table below and click ${g.w('Save')}.`,
    html`Under ${g.w('Send test email')}, enter your own address and click ${g.w('Send test')}. If it fails, the page says why.`,
    html`Under ${g.path('Settings', 'General')}, enter the ${g.w('Public Base URL')}. It is the address at which people open the app, for example <code>https://inventory.example.com</code>. The links in the emails lead there.`,
])}
${g.table(['Field', 'Notes'], [
    [g.w('Server'), html`The name of the mail server, for example <code>mail.example.com</code>. It must be the name in its certificate.`],
    [g.w('Encryption'), html`${g.w('STARTTLS (port 587)')} or ${g.w('TLS (port 465)')}, as the provider says. ${g.w('None, only for a relay in your own network')} works only without a login.`],
    [g.w('Port'), 'It changes with the encryption. Change it only if the provider names another one.'],
    [g.w('User name (optional)'), 'The login of the mail account, often its email address. Leave it empty for a server without a login.'],
    [g.w('Password'), 'Some providers need an app password made for this. An empty field keeps the saved password. With another server name it has to be entered again.'],
    [g.w('From address'), 'The sender. Most mail servers accept only an address of the account.'],
    [g.w('From name'), 'The name people see as the sender. It may stay empty.'],
])}
${g.warn('The password of the mail account is saved as plain text and is part of every backup. Use an account that can only send.')}
<p>Without a ${g.w('Public Base URL')}, a reset link is sent only if the app was opened with the name or the IP address of the server itself.</p>
<p>If the app may reach only certain networks, the mail server has to be in one of them, see ${g.see('internet')}.</p>

${g.part(null, 'A mail server with a certificate of your own authority')}
<p>The certificate of the mail server is always checked. If your own certificate authority issued it, the server has to know that authority:</p>
${g.steps([
    html`Copy the certificate of the authority to <code>/usr/local/share/ca-certificates/</code> on the server. It has to be in PEM format, and the file name has to end in <code>.crt</code>.`,
    html`Run:
${g.code(`sudo update-ca-certificates
sudo systemctl restart itemlogistics`)}`,
])}
<p>If your network has no DNS, enter the address and the name of the mail server in <code>/etc/hosts</code>.</p>
${g.note(html`When a service provider runs the server for somebody else, it can be set so that only the first Admin can change the mail server and the ${g.w('Public Base URL')}. The provider has to switch this on at the server, see <code>PROFESSIONAL_SERVICES_HOSTED</code> in <code>docs/operation.md</code> at <code>github.com/ItemLogistics/ItemLogistics</code>.`)}`,
    },
};
