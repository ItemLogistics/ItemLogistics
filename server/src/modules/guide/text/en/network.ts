// The user guide in English, chapter "Network" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const network: ChapterText<'network'> = {
    title: 'Network',
    'remote-access': {
        title: 'Network & Remote Access',
        body: (g) => html`
<p>Every device in the same network opens the app in the browser at <code>http://&lt;server&gt;:5050</code>. For <code>&lt;server&gt;</code>, enter the name or the IP address of the server.</p>
<p>Two things need an address that starts with <code>https://</code>:</p>
<ul>
    <li>Phones and tablets open the camera and install the app only there.</li>
    <li>From outside, over the internet, the app should be reached only there. Never open port 5050 to the internet: passwords would travel unencrypted.</li>
</ul>
<p>${g.see('custom-https')} describes the ways to such an address. Afterwards, enter it as ${g.w('Public Base URL')} under ${g.path('Settings', 'General')}, so that the links in emails lead there.</p>
<p>If the server has a firewall, open port 5050 for your own network, and ports 80 and 443 for HTTPS.</p>`,
    },
    'custom-https': {
        title: 'HTTPS / TLS',
        body: (g) => html`
<p>With HTTPS, everything between the browser and the server is encrypted. This is for Admins and for the person who looks after the server. Choose one way:</p>
${g.table(['Your situation', 'Way'], [
    ['The server has no internet, or is reached only in your own network.', 'Certificate authority of the server'],
    ['The server is reached from the internet under a domain of your own.', "Automatic certificate from Let's Encrypt"],
    ['You already have a certificate.', 'Upload your own certificate'],
    ['Another program in front of the server already looks after HTTPS.', 'Behind a reverse proxy'],
])}

${g.part(null, 'Certificate authority of the server')}
<p>The server issues its certificate itself and needs no internet for it. The installer offers to set this up. To do it later, run on the server:</p>
${g.code(`# the certificate authority, only once
sudo itemlogistics-cert init
# a certificate for this server
sudo itemlogistics-cert issue
# switches HTTPS on, the app restarts
sudo itemlogistics-cert use
# the USB stick: put its name from lsblk in place of sdX1
sudo mkdir -p /media/usb
sudo mount /dev/sdX1 /media/usb
# writes ca.crt onto the stick
sudo itemlogistics-cert export-ca /media/usb
sudo umount /media/usb`)}
<p>Then install the file <code>ca.crt</code> on every phone, tablet and computer, once. Until then, the browser warns. The server renews its certificate by itself, at night.</p>
<p>How to install <code>ca.crt</code> on each kind of device is in <code>docs/https-local-ca.md</code>. This file is not on the server, but on the project page the package comes from. It also describes how to move to another server and how to use a certificate of your company.</p>

${g.part(null, "Automatic certificate from Let's Encrypt")}
<p>Let's Encrypt issues free certificates over the internet. It needs three things:</p>
<ul>
    <li>a domain whose DNS entry points to this server,</li>
    <li>ports 80 and 443, reachable from the internet. Check the router and the firewall.</li>
    <li>an app that may reach the internet itself, see ${g.see('internet')}.</li>
</ul>
${g.steps([
    html`Open ${g.path('Settings', 'Network')}.`,
    html`Under ${g.w("Automatic certificate (Let's Encrypt)")}, switch on ${g.w('Enable automatic HTTPS')}.`,
    html`Enter ${g.w('Domain')} and ${g.w('Email')}, and accept the terms of service.`,
    html`Click ${g.w('Save')}, then ${g.w('Restart Service')} further down.`,
])}
<p>After the restart, the app fetches the certificate. Until it is there, the browser warns. If it does not come, <code>sudo journalctl -u itemlogistics</code> on the server names the reason, and the app tries again later. It also renews the certificate by itself.</p>

${g.part(null, 'Upload your own certificate')}
<p>The app needs one <code>.pfx</code> file that holds the certificate and its private key. Two PEM files become one like this. The command asks for a new password for the file:</p>
${g.code('openssl pkcs12 -export -out https.pfx -inkey privkey.pem -in fullchain.pem')}
${g.steps([
    html`Open ${g.path('Settings', 'Network')}.`,
    html`Under ${g.w('Or upload your own certificate')}, switch on ${g.w('Enable HTTPS')}. Enter ${g.w('Domain')} and ${g.w('Port')}, usually 443.`,
    html`Choose the file under ${g.w('Certificate (.pfx)')} and enter its ${g.w('Certificate Password')}.`,
    html`Click ${g.w('Save')}. If the file is missing or the password does not fit it, the page says so and saves nothing.`,
    html`Click ${g.w('Restart Service')}.`,
])}
<p>A new certificate goes in the same way, before the old one expires. It counts from the restart on.</p>
${g.note(html`The certificate is not part of ${g.w('Download Backup')}. Keep a copy of the file and its password in a safe place.`)}

${g.part(null, 'After switching on')}
<ul>
    <li>Of the automatic and the uploaded certificate, the one saved last counts.</li>
    <li>While the automatic certificate is in use, ${g.w('Enable HTTPS')} is off in the form for your own. Switch it on there to change to your own.</li>
    <li>${g.w('Restart Service')} can be missing on a server that was not set up with the installer. Then restart the app by hand.</li>
    <li><code>http://</code> addresses without a port lead to the encrypted address. <code>http://&lt;server&gt;:5050</code> still answers in your own network, without encryption.</li>
    <li>Use only one address in each browser. After a sign-in at <code>https://</code>, signing in at <code>http://</code> with the same server name does not work there.</li>
</ul>

${g.part(null, 'Switching HTTPS off')}
<p>Switch off ${g.w('Enable automatic HTTPS')} or ${g.w('Enable HTTPS')}, click ${g.w('Save')} in the same form and restart the service. ${g.w('Remove Certificate')} deletes the uploaded file and switches off ${g.w('Enable HTTPS')}. The automatic certificate stays in use.</p>

${g.part(null, 'Behind a reverse proxy')}
<p>A reverse proxy such as nginx or Caddy holds the certificate and passes the requests on to the app. The app then answers on one port only.</p>
${g.steps([
    html`Copy the sample of the settings:
${g.code(`sudo mkdir -p /etc/systemd/system/itemlogistics.service.d
sudo cp /opt/itemlogistics/current/system/hosted.conf.sample /etc/systemd/system/itemlogistics.service.d/hosted.conf`)}`,
    html`Open <code>hosted.conf</code> in an editor. <code>Proxy__Port</code> is the port the proxy passes the requests to, 8080 in the sample. At <code>Proxy__TrustedProxies</code>, remove the <code>#</code> and enter the address of the proxy.`,
    html`Restart the app:
${g.code('sudo systemctl daemon-reload && sudo systemctl restart itemlogistics')}`,
    'Block this port in the firewall for everybody but the proxy.',
    html`Make sure that the proxy passes on <code>X-Forwarded-For</code>, <code>X-Forwarded-Proto</code> and <code>X-Forwarded-Host</code>. Without them, links and sign-ins lead to the wrong address.`,
])}
<ul>
    <li>The app no longer answers on ports 5050, 80 and 443. HTTPS settings that are saved in the app do not count.</li>
    <li>${g.path('Settings', 'Network')} only shows that the proxy looks after the address and the certificate.</li>
    <li><code>Proxy__RedirectToTls=true</code> sends <code>http://</code> addresses on to <code>https://</code>. Leave it at <code>false</code> if the proxy does that.</li>
</ul>
${g.warn(html`Under <code>Proxy__TrustedProxies</code>, enter only the address of the proxy as this server sees it, for example <code>10.0.0.5</code>. Ranges and names do not count. While it is empty, everybody who reaches the port can pretend to have another address. The wait after failed sign-ins then protects less.`)}`,
    },
    internet: {
        title: 'Connections to the Internet',
        body: (g) => html`
<p>The app works without internet. A few functions contact other servers. ${g.path('Settings', 'General', 'Connections to the internet')} shows Admins all of them.</p>
${g.table(['Function', 'Contacts', 'Switched under'], [
    [g.w('Map links'), 'Google Maps, when somebody clicks the address of a client. When off, the address is plain text.', g.path('Settings', 'General')],
    [g.w('Update check'), 'nobody, when the app was installed from the package. It then never looks for new versions by itself.', g.path('Settings', 'General')],
    [g.w('Online Product Lookup'), html`Open Library, UPC Item DB, Open Food Facts, and the servers with the product pictures, see ${g.see('product-lookup')}`, g.path('Settings', 'Modules')],
    [g.w('Safety Data Sheets'), html`PubChem, see ${g.see('safety-data-sheets')}`, g.path('Settings', 'Modules')],
    [g.w('Webhooks & Integrations'), html`the addresses entered there, see ${g.see('webhooks')}`, g.path('Settings', 'Modules')],
    [g.w('Email Delivery'), html`your mail server, see ${g.see('password-reset')}`, g.path('Settings', 'Modules')],
    [g.w('Notifications'), html`the ntfy server, see ${g.see('notifications')}`, g.path('Settings', 'Notifications')],
    [g.w("Automatic certificate (Let's Encrypt)"), html`Let's Encrypt, see ${g.see('custom-https')}`, g.path('Settings', 'Network')],
])}
<p>Under ${g.w('Connections to the internet')}, switch ${g.w('Map links')} and ${g.w('Update check')} directly and click ${g.w('Save')}. The list below them shows ${g.w('On')} or ${g.w('Off')} for the others. ${g.w('On, no mail server set')} means that the module is on, but no email can go out yet, ${g.w('On, no address entered')} the same for the webhooks. Click a name to get to the page where it is switched.</p>
${g.note(html`On a server without internet, switch off ${g.w('Online Product Lookup')} and leave ${g.w('Safety Data Sheets')} off. Otherwise each lookup can take up to 10 seconds before it gives up.`)}

${g.part(null, 'When the app may reach only certain networks')}
<p>The installer asks for the networks of the computers and phones. The app then reaches only this server and these networks, and is reached only from there. Everything on the internet is blocked for it, also <code>ntfy.sh</code>, the lookups and Let's Encrypt.</p>
<p>When devices in a new network should use the app, run this on the server. Name all networks, also the ones from before:</p>
${g.code('sudo sh /opt/itemlogistics/current/system/install.sh --lan "192.168.10.0/24 10.20.0.0/16"')}
<p>When the app needs the internet, remove the limit:</p>
${g.code('sudo sh /opt/itemlogistics/current/system/install.sh --no-airgap')}
<p>Both commands restart the app. It is away for a short time.</p>`,
    },
};
