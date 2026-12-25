// The user guide in English, chapter "First steps" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const start: ChapterText<'start'> = {
    title: 'First steps',
    'first-login': {
        title: 'First sign-in',
        body: (g) => html`
<p>The first visit creates the account of the first admin. After that, everybody signs in with an account of their own.</p>

${g.part(null, 'Set up the app')}
${g.steps([
    html`Open <strong>http://&lt;your-server-ip&gt;:5050</strong> in a browser. The page ${g.w('Welcome to ItemLogistics')} opens.`,
    'Enter a username with at least 3 characters and a password with at least 8. Name and email address are optional.',
    html`Choose the ${g.w('Time Zone')} of the place where the items are. All pages then show times in this zone.`,
    html`Click ${g.w('Create Admin Account')}.`,
])}
<p>This page appears only once. An admin can change the time zone later under ${g.path('Settings', 'General', 'Time Zone')}.</p>

${g.part(null, 'Accounts for the others')}
<p>Under ${g.path('Settings', 'Users')} an admin creates more accounts with ${g.w('Add User')}. What each role may do is listed under ${g.see('roles')}.</p>

${g.part(null, 'Sign in')}
<p>Enter username and password, then click ${g.w('Sign In')}. The link below the form changes the language.</p>
<ul>
    <li><strong>On your own device:</strong> tick ${g.w('Stay signed in on this device')}. The sign-in then ends only after 30 days without use.</li>
    <li><strong>On a shared device:</strong> leave it off. The sign-in then ends when the browser is closed, or after 8 hours without use.</li>
    <li><strong>Lost device:</strong> change the password. This ends the sign-in on all other devices.</li>
</ul>
<p>After 5 wrong passwords within 15 minutes, wait 15 minutes. Until then not even the right password works. The page says how long to wait. How to get a new password is described under ${g.see('password-reset')}.</p>`,
    },
    'phone-app': {
        title: 'Use it as an app on the phone or tablet',
        body: (g) => html`
<p>ItemLogistics can be installed on phones and tablets, without an app store. It then has its own icon and opens without the address bar of the browser. All data stays on your server.</p>
${g.picture('phone', 'The overview on a phone, with the bar for the pages at the bottom')}

${g.part(null, 'HTTPS is needed')}
<p>Phones and tablets install apps and open the camera only from an address that starts with <code>https://</code>. With <code>http://</code> the pages work, but ${g.w('Install as app')} only says what is missing. An admin has two ways to set up HTTPS:</p>
<ul>
    <li>${g.see('remote-access', 'A reverse proxy')} in front of the server, which holds the certificate</li>
    <li>${g.see('custom-https')}, with a certificate in ItemLogistics itself</li>
</ul>

${g.part(null, 'Install it')}
${g.steps([
    'Open ItemLogistics on the phone or tablet and sign in.',
    html`Tap ${g.w('Menu')} at the bottom right. On a wide screen, tap the person icon at the top right.`,
    html`Tap ${g.w('Install as app')}.`,
    'Follow the dialog for your device:',
])}
<ul>
    <li><strong>Android:</strong> the phone asks right away. Tap ${g.w('Install')}.</li>
    <li><strong>iPhone and iPad (Safari):</strong> tap <strong>Share</strong>, choose <strong>Add to Home Screen</strong>, then ${g.w('Add')}. On newer iPhones, Share is in the <strong>⋯</strong> menu.</li>
    <li><strong>Computer:</strong> the dialog shows a QR code. Scan it with the camera of the phone and install the app there. In Chrome and Edge, ${g.w('Install')} installs the app on the computer itself.</li>
</ul>
<p>In the installed app this entry is gone. The ${g.see('terminal', g.w('Terminal'))} can be installed as an app of its own: open it on the tablet, then use the menu of the browser.</p>
<p>On Android, a long press on the icon offers ${g.w('Scan')}, ${g.w('Terminal')} and ${g.w('Inventory')}. Viewers do not get the ${g.w('Terminal')}.</p>

${g.part(null, 'Without a network')}
<p>If the server cannot be reached, the page ${g.w('No connection')} appears. The app continues by itself once the connection is back.</p>
${g.warn(html`<strong>Nothing is booked offline.</strong> If a booking cannot be sent, the app says so and keeps what you typed. Send it again when the connection is back. If the app says that there was no answer from the server, look at the item first: the booking may have been saved.`)}

${g.part(null, 'Supported versions')}
<p>Supported is every version that still gets security updates from Apple or Google. As of December 2026:</p>
${g.table(['Device', 'Supported from', 'Oldest devices'], [
    ['iPhone', 'iOS 18', 'iPhone XS, XR'],
    ['iPad', 'iPadOS 18', 'iPad 7th generation, Air 3, mini 5'],
    ['Android phones and tablets', 'Android 14', 'depends on the maker'],
])}
<p>Use Safari on iPhone and iPad, and the current Chrome on Android. Samsung Internet and Edge should work too. Older devices are not locked out, but they are not tested.</p>`,
    },
    'my-account': {
        title: 'My account',
        body: (g) => html`
<p>Here each user sets what applies only to their own account. Open it with the person icon at the top right and ${g.w('My Account')}. On a phone it is under ${g.w('Menu')}.</p>
<ul>
    <li>${g.w('My emails')}: turn off the emails you do not want, then click ${g.w('Save')}. Only the kinds that an admin has turned on are listed. If your account has no email address, an admin can add it.</li>
    <li>${g.w('Accent colour')}: choose one of seven colours for buttons and links, then click ${g.w('Save')}. The colour applies on every device where you sign in.</li>
    <li>${g.w('Change Password')}: enter the current password and the new one twice, then click ${g.w('Update Password')}. This device stays signed in, all others are signed out.</li>
</ul>
<p>An address that is listed under ${g.w('More addresses')} gets all emails. There are no switches for it.</p>
<p>To change the language, click the person icon and then the name of the other language. On a phone it is under ${g.w('Menu')}, on the ${g.see('terminal', g.w('Terminal'))} below your name.</p>`,
    },
    'dark-mode': {
        title: 'Light and dark',
        body: (g) => html`
<p>The app can be shown light or dark. Click the person icon at the top right, then ${g.w('Toggle theme')}. On a phone it is under ${g.w('Menu')}, on the ${g.see('terminal', g.w('Terminal'))} it is the button with the moon or the sun.</p>
<p>The choice applies only to this device and is kept there. Without a choice the app is light, also when the device itself is set to dark.</p>
<p>Printed pages are always light.</p>`,
    },
};
