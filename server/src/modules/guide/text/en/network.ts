// The user guide in English, chapter "Network" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const network: ChapterText<'network'> = {
    title: 'Network',
    'remote-access': {
        title: 'Network & Remote Access',
        body: (g) => html`
<p>The server answers every device in its own network. To reach it from outside, there are two ways:</p>
<ul>
    <li><strong>HTTPS on the server itself</strong>, with a certificate of your own or a free one from Let's Encrypt, when the server has a public address: see ${g.see('custom-https')}. It is set up under ${g.path('Settings', 'Network')} (Admin only).</li>
    <li><strong>A reverse proxy</strong> in front of the server, which holds the certificate and passes the requests on. How to set it up is in <code>docs/operation.md</code>; Settings → Network then says that the proxy looks after the address and the certificate.</li>
</ul>
<p>Then enter the public address as ${g.w('Public Base URL')} under ${g.path('Settings', 'General')}, so that links in emails lead there.</p>`,
    },
    'custom-https': {
        title: 'HTTPS / TLS',
        body: (g) => html`
<p>If you own a domain, you can run ItemLogistics over a secure <code>https://</code> address on port 443. This is the right choice when the server is reachable from the internet on a fixed address. There are two ways to do it: let the app get a free certificate for you automatically, or upload one you already have.</p>
<p><strong>On a server without internet</strong> (installed with <code>install.sh</code>), Let's Encrypt cannot work; the server's own local certificate authority (CA) gives it an <code>https://</code> address instead. A first <code>install.sh</code> offers to set it up; later run <code>sudo itemlogistics-cert init</code>, then <code>issue</code> and <code>use</code>. The certificate renews itself at night when it is due. Each phone, tablet and computer needs the CA certificate once: <code>sudo itemlogistics-cert export-ca &lt;folder on a USB stick&gt;</code>. A company certificate goes in with <code>itemlogistics-cert import</code>. Details, also on moving a server: <code>docs/https-local-ca.md</code> (in German: <code>docs/https-local-ca.de.md</code>).</p>

${g.part(null, "Automatic certificate (Let's Encrypt)")}
<p>This is the easiest option. ItemLogistics will fetch a free certificate from Let's Encrypt, turn on HTTPS, and renew the certificate on its own before it ever runs out, all in the background.</p>
<p><strong>What you need first:</strong></p>
<ul>
    <li>A domain name whose DNS points at this server's address</li>
    <li>Ports <strong>80</strong> and <strong>443</strong> open and reachable from the internet (check your router or firewall, and any cloud provider's security group)</li>
</ul>
<p><strong>Steps:</strong></p>
${g.steps([
    html`Go to ${g.path('Settings', 'Network')} (Admin only)`,
    html`Open the ${g.w('HTTPS / TLS (Port 443)')} section`,
    html`Under ${g.w("Automatic certificate (Let's Encrypt)")}, turn on ${g.w('Enable automatic HTTPS')}`,
    html`Enter your <strong>domain</strong> (for example <code>inventory.mycompany.com</code>) and an <strong>email</strong> address for renewal notices`,
    "Tick the box to accept the Let's Encrypt Terms of Service",
    html`Click ${g.w('Save')}, then restart the service`,
])}
<p>After the restart, the app contacts Let's Encrypt, gets the certificate, and switches on HTTPS. From then on it renews the certificate by itself, so you do not have to think about it again.</p>
${g.note(html`When automatic HTTPS is on, visitors who type the plain <code>http://</code> address are sent to the secure one. The app still answers on <code>http://&lt;your-server-ip&gt;:5050</code> for use on your own network. The service is allowed to use ports 80 and 443 even though it does not run as the root user.`)}

${g.part(null, 'Upload your own certificate')}
<p>If you already have a certificate, you can use it instead of the automatic option.</p>
<p><strong>What you need:</strong></p>
<ul>
    <li>A domain name pointing to your server's IP address (via your DNS provider)</li>
    <li>An SSL certificate in <strong>.pfx format</strong> (certificate + private key bundled together)</li>
    <li>Port 443 open on your firewall/router forwarding to the server</li>
</ul>

${g.part(null, 'Creating a .pfx file')}
<p>If you have a certificate from Let's Encrypt or another provider in PEM format (two separate files - a certificate and a private key), combine them into a single .pfx with:</p>
${g.code('openssl pkcs12 -export -out https.pfx -inkey privkey.pem -in fullchain.pem')}
<p>You will be asked to set a password for the .pfx - keep this, you will need it in the next step.</p>

${g.part(null, 'Setting up HTTPS with your own certificate')}
${g.steps([
    html`Go to ${g.path('Settings', 'Network')} (Admin only)`,
    html`Open the ${g.w('HTTPS / TLS (Port 443)')} section`,
    html`Under ${g.w('Or upload your own certificate')}, enter your domain name and port (default 443)`,
    html`Upload your <strong>.pfx</strong> file and enter its password`,
    html`Check ${g.w('Enable HTTPS')}`,
    html`Click ${g.w('Save')}`,
    'Restart the service - the app will stop and start back up with HTTPS on',
])}
<p>After restart, ItemLogistics will be available at both <code>http://&lt;your-server-ip&gt;:5050</code> (HTTP in your network) and <code>https://inventory.example.com</code> (HTTPS on your chosen port).</p>
${g.note(html`The certificate password is stored in the app database. The .pfx file is stored next to your database in the app's data folder (<code>/var/lib/itemlogistics</code>). Back up your certificate separately.`)}

${g.part(null, 'Removing HTTPS')}
<p>To turn off automatic HTTPS, untick ${g.w('Enable automatic HTTPS')}, click ${g.w('Save')}, and restart the service. To remove an uploaded certificate, click ${g.w('Remove Certificate')} in the HTTPS / TLS section, then restart the service. Either way the app reverts to HTTP only.</p>

${g.part(null, 'Changing the certificate')}
<p>Upload a new .pfx file and click ${g.w('Save')}, then ${g.w('Restart Service')}. The old certificate is replaced immediately.</p>

${g.part(null, 'Running behind a reverse proxy')}
<p>If something already sits in front of your server handling web addresses and secure connections - a reverse proxy, a load balancer, or a hosting provider - ItemLogistics can run behind it instead of managing its own certificate. Give it a single port to listen on and it will stay out of the way of everything else on the machine.</p>
<p>Add the settings to the service. Create <code>/etc/systemd/system/itemlogistics.service.d/hosted.conf</code> (a ready-made <code>hosted.conf.sample</code> ships with the app):</p>
${g.code(`[Service]
Environment=Proxy__Port=8080
Environment=Proxy__RedirectToTls=false`)}
<p>Restart the service afterwards. From then on:</p>
<ul>
    <li>The app answers on that port only. It no longer uses ports 80 or 443, and it does not request or serve a certificate of its own - the proxy in front handles secure connections.</li>
    <li>Any HTTPS settings still saved in the app are ignored, so there is nothing to undo before switching over.</li>
    <li><strong>RedirectToTls</strong> sends anyone arriving at a plain, unsecured address on to the secure one. Leave it off if your proxy already does that.</li>
    <li><strong>${g.path('Settings', 'Network')} is disabled</strong>, with a message explaining that these settings are managed by the hosting environment. Remote access, HTTPS, and certificates all belong to the proxy.</li>
</ul>
${g.note(html`Make sure your proxy passes on the original web address and visitor details (the <code>X-Forwarded-For</code>, <code>X-Forwarded-Proto</code>, and <code>X-Forwarded-Host</code> headers - most proxies do this by default). Without them, sign-in redirects and links can point back at the internal address rather than the one your users typed. Also add <code>Environment=Proxy__TrustedProxies=</code> with the proxy's own address, as this server sees it, and only that address (a single address: a range or a host name is left out), and block the app's port in the firewall for every address but the proxy's. While the list is empty, the app takes these headers from whoever reaches its port, so a client that goes around the proxy can set the address the app sees, also the one the sign-in limit counts. With the list set, the sign-in limit sees each visitor's own address. Without proxy mode every visitor has the proxy's address, and failed sign-ins for one account from all visitors count together.`)}`,
    },
    internet: {
        title: 'Connections to the Internet',
        body: (g) => html`
<p>The app works without internet. A few functions contact other servers, and ${g.path('Settings', 'General', 'Connections to the internet')} (Admin only) lists all of them.</p>
<ul>
    <li>${g.w('Map links')} open a client's address in Google Maps. When off, the address is plain text.</li>
    <li>${g.w('Update check')} is not used when the app was installed from the package: it never looks for new versions by itself.</li>
</ul>
<p>The other functions are modules or need an account of their own. The list shows which of them are on; click a name to get to the page where you can change that.</p>
<p>The <strong>lookup services</strong> are switched at their module under ${g.path('Settings', 'Modules')}: Open Library, UPC Item DB and Open Food Facts at ${g.see('product-lookup-off', g.w('Online Product Lookup'))}, PubChem at ${g.see('safety-data-sheets')}. The server never contacts a service that is off.</p>
${g.note(html`<strong>On a server without internet</strong>, turn off the module Online Product Lookup and leave Safety Data Sheets off. Otherwise a lookup can take up to 10 seconds before it gives up.`)}`,
    },
};
