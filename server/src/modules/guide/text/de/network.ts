// The user guide in German, chapter "Network" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const network: ChapterText<'network'> = {
    title: 'Netzwerk',
    'remote-access': {
        title: 'Netzwerk und Zugriff von außen',
        body: (g) => html`
<p>Jedes Gerät im selben Netz öffnet die App im Browser unter <code>http://&lt;Server&gt;:5050</code>. Für <code>&lt;Server&gt;</code> den Namen oder die IP-Adresse des Servers einsetzen.</p>
<p>Zwei Dinge brauchen eine Adresse, die mit <code>https://</code> beginnt:</p>
<ul>
    <li>Handys und Tablets öffnen nur dort die Kamera und installieren nur dort die App.</li>
    <li>Von außen, über das Internet, sollte die App nur so erreichbar sein. Port 5050 nie für das Internet öffnen: Passwörter würden unverschlüsselt übertragen.</li>
</ul>
<p>${g.see('custom-https')} beschreibt die Wege zu einer solchen Adresse. Danach die Adresse als ${g.w('Public Base URL')} unter ${g.path('Settings', 'General')} eintragen, damit die Links in E-Mails dorthin führen.</p>
<p>Hat der Server eine Firewall, Port 5050 für das eigene Netz öffnen, für HTTPS auch die Ports 80 und 443.</p>`,
    },
    'custom-https': {
        title: 'HTTPS / TLS',
        body: (g) => html`
<p>Mit HTTPS ist alles zwischen Browser und Server verschlüsselt. Einrichten kann es ein Administrator oder wer den Server betreut. Einen Weg auswählen:</p>
${g.table(['Ausgangslage', 'Weg'], [
    ['Der Server hat kein Internet oder wird nur im eigenen Netz geöffnet.', 'Zertifizierungsstelle des Servers'],
    ['Der Server ist aus dem Internet unter einer eigenen Domain erreichbar.', "Automatisches Zertifikat von Let's Encrypt"],
    ['Ein Zertifikat ist schon vorhanden.', 'Eigenes Zertifikat hochladen'],
    ['Ein anderes Programm vor dem Server kümmert sich schon um HTTPS.', 'Hinter einem Reverse-Proxy'],
])}

${g.part(null, 'Zertifizierungsstelle des Servers')}
<p>Der Server stellt sein Zertifikat selbst aus und braucht dafür kein Internet. Das Installationsprogramm bietet das an. Später geht es mit diesen Befehlen auf dem Server:</p>
${g.code(`# die Zertifizierungsstelle, nur einmal
sudo itemlogistics-cert init
# ein Zertifikat für diesen Server
sudo itemlogistics-cert issue
# schaltet HTTPS ein, die App startet neu
sudo itemlogistics-cert use`)}
<p>Danach braucht jedes Handy, jedes Tablet und jeder Computer einmal das Zertifikat der Zertifizierungsstelle. Bis dahin warnt der Browser. Der QR-Code dafür steht unter ${g.path('Settings', 'Certificates')}, siehe ${g.see('certificates')}. Sein Zertifikat erneuert der Server nachts von selbst.</p>
<p>Der Umzug auf einen anderen Server und der Weg mit einem Zertifikat der Firma stehen in <code>docs/https-local-ca.de.md</code>. Diese Datei liegt nicht auf dem Server, sondern unter <code>github.com/ItemLogistics/ItemLogistics</code>.</p>

${g.part(null, "Automatisches Zertifikat von Let's Encrypt")}
<p>Let's Encrypt stellt kostenlose Zertifikate über das Internet aus. Dafür ist dreierlei nötig:</p>
<ul>
    <li>eine Domain, deren DNS-Eintrag auf diesen Server zeigt,</li>
    <li>die Ports 80 und 443, aus dem Internet erreichbar. Router und Firewall prüfen.</li>
    <li>eine App, die selbst ins Internet darf, siehe ${g.see('internet')}.</li>
</ul>
${g.steps([
    html`${g.path('Settings', 'Network')} öffnen.`,
    html`Unter ${g.w("Automatic certificate (Let's Encrypt)")} den Schalter ${g.w('Enable automatic HTTPS')} einschalten.`,
    html`${g.w('Domain')} und ${g.w('Email')} ausfüllen und die Nutzungsbedingungen akzeptieren.`,
    html`Auf ${g.w('Save')} klicken, danach weiter unten auf ${g.w('Restart Service')}.`,
])}
<p>Nach dem Neustart holt die App das Zertifikat. Bis es da ist, warnt der Browser. Kommt es nicht, nennt <code>sudo journalctl -u itemlogistics</code> auf dem Server den Grund, und die App versucht es später noch einmal. Auch das Erneuern erledigt die App von selbst.</p>

${g.part(null, 'Eigenes Zertifikat hochladen')}
<p>Die App braucht eine einzige <code>.pfx</code>-Datei mit dem Zertifikat und seinem privaten Schlüssel. Aus zwei PEM-Dateien entsteht sie mit diesem Befehl. Er fragt nach einem neuen Passwort für die Datei:</p>
${g.code('openssl pkcs12 -export -out https.pfx -inkey privkey.pem -in fullchain.pem')}
${g.steps([
    html`${g.path('Settings', 'Network')} öffnen.`,
    html`Unter ${g.w('Or upload your own certificate')} den Schalter ${g.w('Enable HTTPS')} einschalten. ${g.w('Domain')} und ${g.w('Port')} ausfüllen, meist 443.`,
    html`Unter ${g.w('Certificate (.pfx)')} die Datei auswählen und ihr ${g.w('Certificate Password')} eingeben.`,
    html`Auf ${g.w('Save')} klicken. Fehlt die Datei oder passt das Passwort nicht zu ihr, sagt das die Seite und speichert nichts.`,
    html`Auf ${g.w('Restart Service')} klicken.`,
])}
<p>Ein neues Zertifikat kommt auf demselben Weg hinein, bevor das alte abläuft. Es gilt ab dem Neustart.</p>
${g.note(html`Das Zertifikat ist in ${g.w('Download Backup')} nicht enthalten. Die Datei und ihr Passwort an einem sicheren Ort aufbewahren.`)}

${g.part(null, 'Nach dem Einschalten')}
<ul>
    <li>Vom automatischen und vom hochgeladenen Zertifikat gilt das, was zuletzt gespeichert wurde.</li>
    <li>Solange das automatische Zertifikat gilt, ist ${g.w('Enable HTTPS')} im Formular für das eigene ausgeschaltet. Zum Wechsel auf das eigene dort einschalten.</li>
    <li>${g.w('Restart Service')} kann fehlen, wenn der Server nicht mit dem Installationsprogramm eingerichtet wurde. Die App dann von Hand neu starten.</li>
    <li>Adressen mit <code>http://</code> ohne Port führen zur verschlüsselten Adresse. <code>http://&lt;Server&gt;:5050</code> antwortet im eigenen Netz weiter, ohne Verschlüsselung.</li>
    <li>In jedem Browser nur eine Adresse verwenden. Nach einer Anmeldung unter <code>https://</code> geht dort die Anmeldung unter <code>http://</code> mit demselben Servernamen nicht.</li>
</ul>

${g.part(null, 'HTTPS ausschalten')}
<p>${g.w('Enable automatic HTTPS')} oder ${g.w('Enable HTTPS')} ausschalten, im selben Formular auf ${g.w('Save')} klicken und den Dienst neu starten. ${g.w('Remove Certificate')} löscht die hochgeladene Datei und schaltet ${g.w('Enable HTTPS')} aus. Das automatische Zertifikat bleibt in Gebrauch.</p>

${g.part(null, 'Hinter einem Reverse-Proxy')}
<p>Ein Reverse-Proxy wie nginx oder Caddy hat das Zertifikat und reicht die Anfragen an die App weiter. Die App antwortet dann nur noch auf einem Port.</p>
${g.steps([
    html`Das Muster der Einstellungen kopieren:
${g.code(`sudo mkdir -p /etc/systemd/system/itemlogistics.service.d
sudo cp /opt/itemlogistics/current/system/hosted.conf.sample /etc/systemd/system/itemlogistics.service.d/hosted.conf`)}`,
    html`<code>hosted.conf</code> in einem Editor öffnen. <code>ITEMLOGISTICS_PROXY_PORT</code> ist der Port, an den der Proxy die Anfragen weiterreicht, im Muster 8080. Bei <code>ITEMLOGISTICS_PROXY_TRUSTED_PROXIES</code> das <code>#</code> entfernen und die Adresse des Proxys eintragen.`,
    html`Die App neu starten:
${g.code('sudo systemctl daemon-reload && sudo systemctl restart itemlogistics')}`,
    'Diesen Port in der Firewall für alle außer dem Proxy sperren.',
    html`Sicherstellen, dass der Proxy <code>X-Forwarded-For</code>, <code>X-Forwarded-Proto</code> und <code>X-Forwarded-Host</code> weitergibt. Ohne sie führen Links und Anmeldungen zur falschen Adresse.`,
])}
<ul>
    <li>Auf den Ports 5050, 80 und 443 antwortet die App nicht mehr. Gespeicherte HTTPS-Einstellungen der App gelten nicht.</li>
    <li>${g.path('Settings', 'Network')} zeigt nur noch, dass sich der Proxy um Adresse und Zertifikat kümmert.</li>
    <li><code>ITEMLOGISTICS_PROXY_REDIRECT_TO_TLS=true</code> leitet Adressen mit <code>http://</code> auf <code>https://</code> weiter. Erledigt das schon der Proxy, <code>false</code> stehen lassen.</li>
</ul>
${g.warn(html`Unter <code>ITEMLOGISTICS_PROXY_TRUSTED_PROXIES</code> nur die Adresse des Proxys eintragen, wie dieser Server sie sieht, zum Beispiel <code>10.0.0.5</code>. Mit einem Bereich oder einem Namen startet die App nicht; <code>sudo journalctl -u itemlogistics</code> nennt den Eintrag. Bleibt der Eintrag leer, kann jeder, der den Port erreicht, eine andere Adresse vortäuschen. Die Wartezeit nach falschen Anmeldungen schützt dann weniger.`)}`,
    },
    certificates: {
        title: 'Zertifikate für die Geräte',
        body: (g) => html`
<p>Für einen Server mit eigener Zertifizierungsstelle, siehe ${g.see('custom-https')}. ${g.path('Settings', 'Certificates')} zeigt Administratoren, welches Zertifikat die App verwendet, für welche Namen und wie lange noch. Stimmt etwas nicht, steht das dort ganz oben. Was nicht warten kann, steht auch auf der Übersicht.</p>

${g.part(null, 'Ein Gerät einrichten')}
<p>Jedes Gerät braucht einmal das Zertifikat der Zertifizierungsstelle. Danach öffnet es die App ohne Warnung.</p>
${g.steps([
    html`${g.path('Settings', 'Certificates', 'Certificate for the devices')} an einem Computer öffnen, der schon eingerichtet ist oder beim Server steht.`,
    'Den QR-Code mit der Kamera des Geräts scannen oder die Adresse darunter in seinen Browser eingeben. Eine Anmeldung ist nicht nötig.',
    'Den Schritten für diese Art von Gerät folgen, die unter dem QR-Code stehen.',
    'Den Fingerabdruck auf dem Gerät mit dem auf der Seite vergleichen. Dem Zertifikat nur vertrauen, wenn beide gleich sind.',
    html`Die App unter einer Adresse öffnen, die im Zertifikat unter ${g.w('Names and addresses')} steht.`,
])}
<p>Kann das Gerät nicht scannen, speichert ${g.w('Download as .crt')} oder ${g.w('Download as .pem')} die Datei für einen USB-Stick.</p>

${g.part(null, 'Die Namen ändern')}
<p>Ohne Warnung öffnet sich die App nur unter Namen und Adressen, die in ihrem Zertifikat stehen. Bekommt der Server eine andere Adresse oder sollen die Geräte einen anderen Namen verwenden, braucht er ein neues. An den Geräten ist dafür nichts zu tun.</p>
${g.steps([
    html`${g.path('Settings', 'Certificates', 'Names and addresses under which the app is opened')} öffnen. Das geht nur über HTTPS oder in einem Browser auf dem Server selbst.`,
    'Jeden Namen und jede Adresse ankreuzen, unter denen die App geöffnet wird. Die des bisherigen Zertifikats sind schon angekreuzt.',
    html`${g.w('Issue certificate')} anklicken und bestätigen. Die App startet neu und ist kurz nicht erreichbar.`,
])}
<p>Fehlt danach die Adresse, die gerade im Browser steht, warnt die Rückfrage davor. Auf der Seite stehen dann Links zu den neuen Adressen, und dort steht auch das Ergebnis. Klappt der Wechsel nicht, bleibt das bisherige Zertifikat in Gebrauch.</p>
<p>In der Liste stehen die Namen des Servers, seine Adressen und Namen, die schon einmal am Server ausgestellt wurden. Ein weiterer Name wird dort einmal ausgestellt. Danach steht er in der Liste:</p>
${g.code('sudo itemlogistics-cert issue --dns <name>')}

${g.part(null, 'Die Zertifizierungsstelle wechseln')}
<p>Die Zertifizierungsstelle gilt zehn Jahre. Rückt das Ende näher, steht das rechtzeitig auf der Seite. Der Wechsel braucht zwei Befehle auf dem Server und dazwischen jedes Gerät:</p>
${g.steps([
    html`Die neue Zertifizierungsstelle anlegen. Die bisherige bleibt in Gebrauch:
${g.code('sudo itemlogistics-cert rollover')}`,
    html`${g.w('New certificate authority')} steht jetzt am Ende des Reiters ${g.w('Certificates')}, mit einem eigenen QR-Code. Dieses Zertifikat zusätzlich zum alten auf jedes Gerät bringen.`,
    html`Haben es alle Geräte, umschalten. Die App startet neu:
${g.code('sudo itemlogistics-cert rollover --activate')}`,
])}
${g.warn('Ein Gerät ohne das neue Zertifikat warnt ab dann. Erst umschalten, wenn keines mehr fehlt.')}`,
    },
    internet: {
        title: 'Verbindungen ins Internet',
        body: (g) => html`
<p>Die App läuft ohne Internet. Einige Funktionen verbinden sich mit anderen Servern. ${g.path('Settings', 'General', 'Connections to the internet')} zeigt Administratoren alle.</p>
${g.table(['Funktion', 'Verbindung mit', 'Schalter unter'], [
    [g.w('Map links'), 'Google Maps, beim Klick auf die Adresse eines Kunden. Ausgeschaltet steht die Adresse nur als Text da.', g.path('Settings', 'General')],
    [g.w('Online Product Lookup'), html`Open Library, UPC Item DB, Open Food Facts und den Servern mit den Produktbildern, siehe ${g.see('product-lookup')}`, g.path('Settings', 'Modules')],
    [g.w('Safety Data Sheets'), html`PubChem, siehe ${g.see('safety-data-sheets')}`, g.path('Settings', 'Modules')],
    [g.w('Webhooks & Integrations'), html`den dort eingetragenen Adressen, siehe ${g.see('webhooks')}`, g.path('Settings', 'Modules')],
    [g.w('Email Delivery'), html`dem eigenen Mailserver, siehe ${g.see('password-reset')}`, g.path('Settings', 'Modules')],
    [g.w('Notifications'), html`dem ntfy-Server, siehe ${g.see('notifications')}`, g.path('Settings', 'Notifications')],
    [g.w("Automatic certificate (Let's Encrypt)"), html`Let's Encrypt, siehe ${g.see('custom-https')}`, g.path('Settings', 'Network')],
])}
<p>Unter ${g.w('Connections to the internet')} lassen sich ${g.w('Map links')} direkt schalten, danach auf ${g.w('Save')} klicken. Die Liste darunter zeigt für die übrigen ${g.w('On')} oder ${g.w('Off')}. ${g.w('On, no mail server set')} bedeutet: Das Modul ist eingeschaltet, aber E-Mails können noch nicht hinausgehen. ${g.w('On, no active endpoint')} bedeutet dasselbe für die Webhooks. Ein Klick auf den Namen führt zu der Seite mit dem Schalter.</p>
${g.note(html`Auf einem Server ohne Internet ${g.w('Online Product Lookup')} ausschalten und ${g.w('Safety Data Sheets')} ausgeschaltet lassen. Sonst dauert jedes Nachschlagen bis zu 10 Sekunden, bevor es aufgibt.`)}

${g.part(null, 'Wenn die App nur bestimmte Netze erreichen darf')}
<p>Das Installationsprogramm fragt, ob die App das Internet erreichen darf. Falls nicht, fragt es nach den Netzen der Computer und Handys. Die App erreicht dann nur diesen Server und diese Netze und ist nur von dort erreichbar. Alles im Internet ist für sie gesperrt, auch <code>ntfy.sh</code>, das Nachschlagen und Let's Encrypt.</p>
<p>Sollen Geräte aus einem neuen Netz die App verwenden, diesen Befehl auf dem Server ausführen. Alle Netze nennen, auch die bisherigen. Ein VPN und ein Reverse-Proxy in einem Container haben eigene Netze:</p>
${g.code('sudo sh /opt/itemlogistics/current/system/install.sh --lan "192.168.10.0/24 10.20.0.0/16"')}
<p>Braucht die App das Internet, die Einschränkung aufheben. Dann kann jedes Gerät, das den Server erreicht, die App öffnen, falls keine Firewall das verhindert:</p>
${g.code('sudo sh /opt/itemlogistics/current/system/install.sh --no-airgap')}
<p>Beide Befehle starten die App neu. Dabei ist sie kurz nicht erreichbar.</p>`,
    },
};
