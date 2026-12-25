// The user guide in English, chapter "First steps" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const start: ChapterText<'start'> = {
    title: 'First steps',
    'first-login': {
        title: 'First Login',
        body: (g) => html`
<p>Open <strong>http://&lt;your-server-ip&gt;:5050</strong> in a browser. You will see a one-time setup page - create your admin username and password (minimum 8 characters) and choose the time zone. This page disappears permanently once an account is created.</p>
<p>All pages show times in the zone set under ${g.path('Settings', 'General', 'Time Zone')}, so set it to the zone of your location. If none is set, everybody sees the times of their own device.</p>
<p>To share access with your team, create additional user accounts in ${g.path('Settings', 'Users')}.</p>
<p>On the sign-in page, ${g.w('Stay signed in on this device')} keeps you signed in for 30 days from the last use, also after closing the browser or the app. Leave it off on a shared device: then the sign-in ends when the browser is closed, or after 8 hours without use. Signing out ends the sign-in on this device. A new password, a suspended account or a changed role ends the sign-in on all other devices at once; the device where the change was made stays signed in. To end the sign-in on a lost device, change the password. After 5 failed sign-ins for one account from one network address within 15 minutes, the sign-in page asks to wait 15 minutes before that account can be tried again from there, also with the right password; it says how long. The account itself is never locked: other addresses, and a browser that has signed in to the account before, can still sign in. A new password set through the emailed link ends the wait at once.</p>`,
    },
    'phone-app': {
        title: 'Use it as an app on the phone or tablet',
        body: (g) => html`
<p>ItemLogistics can be installed on iPhones, iPads and Android phones and tablets, without an app store. The installed app opens with its own icon and without the address bar of the browser. It is the same ItemLogistics: everything stays on your server.</p>

${g.part(null, 'HTTPS is needed')}
<p>Phones and tablets install apps and open the camera only from a secure address that starts with <code>https://</code>. A plain <code>http://</code> address in the local network works in the browser, but cannot be installed, and ${g.w('Install as app')} says so. Two ways give the app an https address:</p>
<ul>
    <li>${g.see('remote-access', 'A reverse proxy')} in front of the server, which holds the certificate</li>
    <li>${g.see('custom-https')} with your own domain, for example with a free certificate from Let's Encrypt, or on a server without internet with its own local certificate authority</li>
</ul>

${g.part(null, 'Install it')}
<p>Open ItemLogistics on the phone or tablet, sign in, then open ${g.w('Menu')} (at the bottom right; on a wide screen the person icon at the top right) and choose ${g.w('Install as app')}.</p>
<ul>
    <li><strong>Android</strong> (Chrome, also Edge and Samsung Internet): the phone asks right away. Tap ${g.w('Install')}. The app appears on the home screen.</li>
    <li><strong>iPhone and iPad</strong> (Safari): a short dialog shows the two steps. Tap <strong>Share</strong> (on newer iPhones it is in the <strong>⋯</strong> menu of Safari), choose <strong>Add to Home Screen</strong>, then ${g.w('Add')}.</li>
    <li><strong>On a computer</strong>: the dialog shows a QR code of the page. Scan it with the camera of the phone to open ItemLogistics there, then install it on the phone. Chrome and Edge can also install it on the computer.</li>
</ul>
<p>In the installed app the entry is not shown. On Android phones with Google Play, a long press on the icon offers ${g.w('Scan')}, ${g.w('Terminal')} and ${g.w('Inventory')} (Terminal only for users who may use it). The ${g.see('terminal', g.w('Terminal'))} can be installed as an app of its own for a tablet at the counter: open it, then use <strong>Add to Home Screen</strong> or <strong>Install app</strong> from the menu of the browser.</p>
<p>The name and the shortcuts of the app follow the language chosen in ItemLogistics. The phone takes a new language over when it checks the app again, which can take a day.</p>
<p>To stay signed in after closing the app, tick ${g.w('Stay signed in on this device')} when signing in (see ${g.see('first-login')}).</p>

${g.part(null, 'Without a network')}
<p>When the server cannot be reached, the app shows its own page ${g.w('No connection')}. It continues by itself as soon as the connection is back.</p>
<p><strong>Nothing is booked offline.</strong> A checkout, return or other booking that cannot be sent says so, and what was typed stays on the screen: send it again when the connection is back. If the connection breaks while a booking is on its way, the app cannot know whether the server saved it. It then says <strong>No answer from the server</strong> and, where it can, shows the item as it is now: check it before sending again. Bookings are never kept to be sent later, because two people could otherwise take the same item and the stock would be wrong.</p>
<p>After an update of ItemLogistics the app uses the new version the next time a page is opened. There is nothing to clear by hand.</p>

${g.part(null, 'Supported versions')}
<p>Supported is every version that still gets security updates from Apple or Google. As of December 2026:</p>
${g.table(['', 'Supported from', 'Oldest devices'], [
    ['iPhone', 'iOS 18', 'iPhone XS, XR'],
    ['iPad', 'iPadOS 18', 'iPad 7th generation, Air 3, mini 5'],
    ['Android phones and tablets', 'Android 14', 'depends on the maker'],
])}
<ul>
    <li>The browser is Safari on iPhone and iPad, and the current Chrome on Android. Samsung Internet and Edge should work too, because they use the same technology.</li>
    <li>Older devices are not locked out. Chrome still runs on Android 10 and newer, so the app will probably work there, but it is not tested.</li>
    <li>When Apple or Google drop a version, ItemLogistics drops it too.</li>
</ul>`,
    },
    'my-account': {
        title: 'My Account',
        body: (g) => html`
<p>Click the person icon in the top navigation bar and choose ${g.w('My Account')}. The page is open to every role.</p>
<ul>
    <li><strong>My emails:</strong> a switch for each kind of email an admin has turned on for your role. Turn off what you do not want and click ${g.w('Save')}. It changes only your own emails. An address that is also listed under ${g.w('More addresses')} gets all emails, so there are no switches for it. If no email address is stored for your account, an admin can add it.</li>
    <li><strong>Password:</strong> ${g.w('Change Password')} leads to the form for a new password. For Staff, an admin sets a new password.</li>
</ul>`,
    },
    'dark-mode': {
        title: 'Dark Mode',
        body: (g) => html`
<p>ItemLogistics includes a built-in dark theme. Click the <strong>moon icon</strong> in the top navigation bar to switch to dark mode. Click the <strong>sun icon</strong> to return to light mode.</p>
<p>If your operating system is set to dark mode and you have not chosen a preference in the app, the app (including the login page) will automatically follow your system setting.</p>
<p>Your preference is remembered per device and persists across sessions. Changing the theme on one device does not affect other devices or other users.</p>
${g.note('Dark mode applies to the full app UI including panels, tables, cards, and forms. It does not affect printed reports - those always print in light mode.')}`,
    },
};
