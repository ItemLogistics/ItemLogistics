// The user guide in German, chapter "Server" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const server: ChapterText<'server'> = {
    title: 'Server',
    installation: {
        title: 'Installation',
        body: (g) => html`
<p>ItemLogistics wird einmal installiert, auf einem Linux-Server. Alle anderen öffnen es im Browser und installieren nichts. Dieses Kapitel ist für die Person, die den Server betreut.</p>

${g.part(null, 'Was der Server braucht')}
<ul>
    <li>Debian 12, Debian 13, Ubuntu 24.04 oder Ubuntu 26.04, 64 Bit (x86-64), mit systemd.</li>
    <li>Internet nur für Schritt 1. Danach läuft alles in einem geschlossenen Netz.</li>
    <li>Das Paket <code>itemlogistics-&lt;version&gt;-linux-x64.tar.gz</code> und die zugehörige <code>.sha256</code>-Datei, zum Beispiel auf einem USB-Stick. Beide liegen unter <code>github.com/ItemLogistics/ItemLogistics/releases</code>.</li>
</ul>

${g.part(null, 'Installieren')}
${g.steps([
    html`Vier Programme installieren, solange der Server noch Internet hat:
${g.code('sudo apt update && sudo apt install libatomic1 curl iproute2 python3')}`,
    html`Beide Dateien in einen Ordner auf dem Server kopieren. Nicht nach <code>/tmp</code>, denn dort lassen sich Programme oft nicht starten. Dann in diesem Ordner das Paket prüfen. Für <code>&lt;version&gt;</code> immer die Version aus dem Dateinamen einsetzen:
${g.code('sha256sum -c itemlogistics-<version>-linux-x64.tar.gz.sha256')}
Nur weitermachen, wenn die Antwort mit OK endet.`,
    html`Das Paket in einen neuen Ordner entpacken und das Installationsprogramm starten:
${g.code(`mkdir itemlogistics-<version>
tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C itemlogistics-<version>
sudo sh itemlogistics-<version>/app/system/install.sh`)}`,
    html`Die Fragen des Installationsprogramms beantworten, siehe unten.`,
    html`Sofort <code>http://&lt;Server&gt;:5050</code> im Browser öffnen und den ersten Administrator anlegen, siehe ${g.see('first-login')}. Bis dahin kann das jeder, der diese Seite öffnet.`,
])}
<p>Das Installationsprogramm fragt auf Englisch:</p>
<ul>
    <li><strong>May the app reach the internet?</strong> (Darf die App das Internet erreichen?) Mit <code>y</code> ist nichts gesperrt, und jedes Gerät, das den Server erreicht, kann die App öffnen. Eine Firewall kann das einschränken. Mit <code>n</code> erreicht die App nur den Server und die Netze der nächsten Frage, und nur Geräte in diesen Netzen können sie öffnen.</li>
    <li><strong>Networks of the clients</strong> (nur nach <code>n</code>): die Netze der Computer und Handys, die die App verwenden. <kbd>Enter</kbd> übernimmt die Netze des Servers. Andere Netze so eingeben, mit einem Leerzeichen dazwischen: <code>192.168.10.0/24 10.20.0.0/16</code>. Ein VPN und ein Reverse-Proxy in einem Container haben eigene Netze, die auch zu nennen sind. Wie sich das später ändern lässt, steht unter ${g.see('internet')}.</li>
    <li><strong>Set up HTTPS with a local CA now?</strong> Mit <code>y</code> stellt sich der Server selbst ein Zertifikat aus. Handys brauchen HTTPS für die Kamera, siehe ${g.see('custom-https')}. Das geht auch später.</li>
</ul>
<p>Fehlt etwas, nennt es das Installationsprogramm und ändert nichts.</p>

${g.part(null, 'Die App betreuen')}
<p>Die App läuft im Hintergrund und startet mit dem Server. Diese Befehle helfen:</p>
${g.code(`systemctl status itemlogistics          # läuft sie?
sudo journalctl -u itemlogistics -f     # das Protokoll verfolgen, Strg+C beendet es
sudo systemctl restart itemlogistics    # neu starten`)}
<p>Das Programm liegt in <code>/opt/itemlogistics</code>, die Daten liegen in <code>/var/lib/itemlogistics</code>. Die ${g.see('database', 'nächtliche Sicherung')} muss einmal eingeschaltet werden.</p>`,
    },
    updates: {
        title: 'Updates',
        body: (g) => html`
<p>${g.path('Settings', 'App Info')} zeigt die installierte Version. ItemLogistics sucht nicht von selbst nach neuen Versionen. Also ab und zu unter <code>github.com/ItemLogistics/ItemLogistics/releases</code> nachsehen.</p>
<p>Ein Update braucht zwei Dateien und kein Internet: das Paket <code>itemlogistics-&lt;version&gt;-linux-x64.tar.gz</code> und seine Signaturdatei mit der Endung <code>.sig.json</code>. Ein Administrator spielt es im Browser ein, oder es wird am Server installiert.</p>

${g.part(null, 'Im Browser einspielen')}
<p>Das geht über HTTPS oder in einem Browser auf dem Server selbst. Alle, die gerade mit der App arbeiten, werden etwa eine Minute unterbrochen, also einen ruhigen Moment wählen.</p>
${g.steps([
    html`Beide Dateien auf diesen Computer kopieren und ${g.path('Settings', 'App Info')} öffnen.`,
    html`Unter ${g.w('Install update from file')} die Signaturdatei auswählen. Die Seite zeigt dann die neue Version und ihre Neuerungen.`,
    'Das Paket auswählen. Es wird zum Server übertragen und geprüft.',
    html`Auf ${g.w('Install update')} klicken und bestätigen. Die Seite kann offen bleiben. Dort steht, wann der Server neu startet und wie das Update ausgegangen ist.`,
])}
<p>Sagt die Seite, dass der Server noch nicht begonnen hat, den angezeigten Befehl am Server ausführen. Beginnt er zehn Minuten lang nicht, wird die Anfrage zurückgenommen und nichts ist geändert.</p>
<p>${g.w('Last update')} behält das Ergebnis. Fehlt das Formular, nennt die Seite den Grund oder den Befehl für den Server.</p>

${g.part(null, 'Am Server installieren')}
${g.steps([
    'Beide Dateien auf einen USB-Stick kopieren und ihn am Server einstecken.',
    html`Den Namen des Sticks herausfinden, zum Beispiel <code>sdb1</code>:
${g.code('lsblk')}`,
    html`Das Update installieren. Statt <code>sdX1</code> den Namen des Sticks einsetzen:
${g.code(`sudo mkdir -p /media/usb
sudo mount -o ro,nosuid,nodev,noexec /dev/sdX1 /media/usb
sudo itemlogistics-update apply /media/usb/itemlogistics-<version>-linux-x64.tar.gz
sudo umount /media/usb`)}`,
    html`Das Ergebnis ansehen:
${g.code('sudo itemlogistics-update status')}`,
])}
<p>Zuerst wird das Paket geprüft. Stimmt etwas damit nicht, läuft die App weiter und nichts ändert sich. Während des Updates ist die App etwa eine Minute weg, mit einer großen Datenbank bis zu 15 Minuten.</p>
<p>Das Update sichert alle Daten, bevor es etwas ändert. Startet die neue Version nicht richtig, kommt die alte mit ihren Daten zurück. Was in der Zwischenzeit eingegeben wurde, geht verloren. Mit PostgreSQL gehen die Daten nicht zurück, siehe ${g.see('database')}.</p>
<p>Ist eine Version auf diesem Server fehlgeschlagen, lehnt <code>apply</code> sie beim nächsten Mal ab. Ist die Ursache behoben, im Befehl oben <code>apply --reinstall</code> statt <code>apply</code> schreiben.</p>

${g.part(null, 'Zurück zur vorigen Version')}
<p>Dieser Befehl sagt nur, was geschehen würde:</p>
${g.code('sudo itemlogistics-update rollback')}
<p>Zurück, mit den Daten von vor dem Update:</p>
${g.code('sudo itemlogistics-update rollback --yes')}
<p>Zurück, aber mit den Daten von jetzt:</p>
${g.code('sudo itemlogistics-update rollback --keep-data --yes')}
${g.warn(html`Mit <code>rollback --yes</code> ist alles aus der App verschwunden, was seit dem Update eingegeben wurde. Es liegt nur noch in einer Sicherung auf dem Server.`)}
<p>Mit PostgreSQL bleiben die Daten immer, wie sie sind, auch mit <code>rollback --yes</code>, siehe ${g.see('database')}.</p>
<p>Auf beiden Wegen gelten auch wieder die Netze, die die App vor dem Update erreichen durfte. Seitdem hinzugefügte Netze neu eintragen, siehe ${g.see('internet')}.</p>

<p>Versionen vor 1.3 kennen ${g.see('prepared-orders', 'keine Bereitstellungen')}. Bleiben die Daten von jetzt erhalten, vor der Rückkehr jede offene Bereitstellung übergeben oder stornieren. Wurde das versäumt:</p>
<ul>
    <li><strong>Die neuere Version wird wieder installiert:</strong> die Mengen lassen, wie sie sind. Dort bringt das Stornieren der Bereitstellung die Verbrauchsartikel zurück.</li>
    <li><strong>Die neuere Version wird nie wieder installiert:</strong> die Menge dieser Verbrauchsartikel von Hand berichtigen. Mehrwegartikel stehen als in Prüfung da, und ${g.w('OK, back to stock')} gibt sie frei.</li>
    <li><strong>Es wurde von Hand berichtigt, und die neuere Version kam doch wieder:</strong> die Menge vor dem Stornieren der Bereitstellung wieder verringern.</li>
</ul>

${g.part(null, 'Wenn während eines Updates der Strom ausfällt')}
<p>Den Server wieder einschalten. Er bringt alles in Ordnung, bevor die App startet. Entweder ist das Update fertig, oder die alte Version ist mit ihren Daten zurück (mit PostgreSQL bleiben die Daten, wie sie sind). <code>sudo itemlogistics-update status</code> sagt, was davon gilt.</p>

${g.part(null, 'Ein Paket ohne Signatur')}
<p>Ein selbst gebautes Paket hat keine <code>.sig.json</code>-Datei. Es wird so installiert:</p>
${g.steps([
    html`Die Daten sichern, mit ${g.path('Settings', 'Database', 'Download Backup')}. Mit PostgreSQL stattdessen die Datenbank auf ihrem Server mit <code>pg_dump</code> sichern, siehe ${g.see('database')}.`,
    html`Das Paket prüfen, in einen neuen Ordner entpacken und dessen <code>install.sh</code> starten, wie unter ${g.see('installation')}.`,
])}
<p>Startet die neue Version nicht richtig, kommt das alte Programm zurück, aber <strong>nicht die alten Daten</strong>. Dann die Sicherung wiederherstellen, bevor jemand weiterarbeitet, siehe ${g.see('database')}. Mit PostgreSQL stehen die Schritte in <code>docs/database.md</code>.</p>
<p>Mehr über Updates, auch über den nötigen freien Speicherplatz, steht in <code>docs/updating.md</code>. Diese Dateien sind auf Englisch und liegen nicht auf dem Server, sondern unter <code>github.com/ItemLogistics/ItemLogistics</code>.</p>`,
    },
    database: {
        title: 'Datenbank sichern und wiederherstellen',
        body: (g) => html`
<p>Eine Sicherung enthält alle Daten: Artikel, Kunden, Benutzer, Buchungen und Einstellungen. Administratoren finden sie unter ${g.path('Settings', 'Database')}.</p>
<p>Unter ${g.w('Database in use')} nennt die Seite den Ort der Daten. Steht dort PostgreSQL, gilt der letzte Teil dieses Abschnitts.</p>

${g.part(null, 'Eine Sicherung herunterladen')}
<p>Auf ${g.w('Download Backup')} klicken. Der Browser speichert eine <code>.db</code>-Datei mit Datum und Uhrzeit im Namen. Alle können währenddessen weiterarbeiten.</p>
<ul>
    <li>Vor jeder großen Änderung sichern, etwa vor einem Import.</li>
    <li>Die Datei auf einem anderen Computer aufbewahren, wo nur Administratoren sie öffnen können. Darin kann das Passwort des E-Mail-Kontos stehen.</li>
    <li>Ein hochgeladenes HTTPS-Zertifikat ist nicht enthalten.</li>
    <li>Lizenzschlüssel sind darin verschlüsselt, siehe ${g.see('software')}. Lesbar macht sie nur die Datei <code>licence.key</code>, und die ist nicht enthalten. Auf dem Server liegt diese Datei in <code>/var/lib/itemlogistics</code>, außerdem ist sie in der nächtlichen Sicherung. Bei einem Umzug auf einen anderen Server muss sie mit.</li>
</ul>

${g.part(null, 'Jede Nacht sichern')}
<p>Der Server kann alle Daten jede Nacht um 02:00 von selbst sichern. Das einmal auf dem Server einschalten:</p>
${g.code('sudo sh /opt/itemlogistics/current/system/setup-autobackup.sh')}
<p>Die Sicherung ist eine <code>.tar.gz</code>-Datei im Ordner <code>~/backups/autobackups</code> des Benutzers, der den Befehl ausgeführt hat. Nur die neueste bleibt erhalten, also die Datei regelmäßig auf einen anderen Computer kopieren.</p>
<p>Die Seite ${g.path('Settings', 'Database')} kann diese Datei nicht wiederherstellen. Die Befehle dafür stehen in <code>docs/operation.md</code> (auf Englisch). Diese Datei liegt nicht auf dem Server, sondern unter <code>github.com/ItemLogistics/ItemLogistics</code>. Eine Kopie dieser Anleitung bei den Sicherungen aufbewahren.</p>

${g.part(null, 'Eine Sicherung wiederherstellen')}
${g.warn('Das Wiederherstellen ersetzt alle Daten. Alles, was seit der Sicherung eingegeben wurde, fehlt dann.')}
${g.steps([
    html`${g.path('Settings', 'Database')} öffnen und auf ${g.w('Download Backup')} klicken, damit der jetzige Stand erhalten bleibt.`,
    html`Unter ${g.w('Restore from Backup')} bei ${g.w('Backup File')} die <code>.db</code>-Datei auswählen.`,
    html`Auf ${g.w('Restore Database')} klicken und bestätigen.`,
])}
<ul>
    <li>Auch Benutzer und Passwörter kommen aus der Sicherung. Alle anderen müssen sich neu anmelden, mit dem Passwort von damals.</li>
    <li>Die eigene Anmeldung bleibt bestehen, wenn das Konto in der Sicherung enthalten ist.</li>
    <li>Die HTTPS-Einstellungen dieses Servers bleiben.</li>
    <li>Eine Sicherung aus einer älteren Version wird von selbst auf den neuen Stand gebracht.</li>
    <li>Eine beschädigte oder fremde Datei wird abgelehnt. Dann ändert sich nichts.</li>
    <li>Die Datei darf bis zu 4096 MB groß sein.</li>
</ul>
<p>Der Server behält auch die vorherigen Daten bis zur nächsten Wiederherstellung, als <code>inventory.db.bak</code> in <code>/var/lib/itemlogistics</code>.</p>
<p>Die Nummern von ${g.see('seals', 'Siegeln')}, die seit der Sicherung verwendet wurden, kennt die App dann nicht mehr. Die versiegelten Koffer danach ansehen.</p>

${g.part(null, 'Mit PostgreSQL')}
<p>Normalerweise liegen die Daten mit SQLite in einer Datei auf dem Server. Dafür ist nichts einzurichten, und das passt fast immer. Die Daten können auch in PostgreSQL liegen, einem eigenen Datenbankserver. Das lohnt sich, wo schon einer läuft und gesichert wird. Schneller wird die App dadurch nicht.</p>
<ul>
    <li>Unter ${g.path('Settings', 'Database')} gibt es dann keine Sicherung und keine Wiederherstellung. Die Datenbank wird auf ihrem Server mit <code>pg_dump</code> gesichert.</li>
    <li>Die nächtliche Sicherung von oben enthält dann nur die Zertifikate und Schlüssel. Beide Sicherungen sind nötig.</li>
    <li>Schlägt ein Update fehl oder wird es zurückgenommen, geht nur das Programm zurück. Die Daten bleiben, wie sie sind.</li>
    <li>Ist die Datenbank nicht erreichbar, steht das auf den Seiten unter <code>http://&lt;Server&gt;:5050</code>. Ist HTTPS in der App eingerichtet, findet der Browser so lange keinen Server. Danach läuft die App von selbst weiter. Eine Nachricht, die gerade unterwegs war, kann zweimal ankommen.</li>
</ul>
<p>Für den Umzug von SQLite zu PostgreSQL zuerst eine neue, leere Datenbank anlegen, wie in <code>docs/database.md</code> beschrieben (auf Englisch). Dort steht auch die Adresse für eine Datenbank auf einem anderen Computer. Diese Datei liegt nicht auf dem Server, sondern unter <code>github.com/ItemLogistics/ItemLogistics</code>. Während des Umzugs kann niemand arbeiten.</p>
${g.steps([
    html`Auf ${g.w('Download Backup')} klicken, dann die App auf dem Server anhalten:
${g.code('sudo systemctl stop itemlogistics')}`,
    html`Die Adresse der Datenbank in die Datei <code>/etc/itemlogistics/database.env</code> schreiben. Für eine Datenbank auf demselben Server:
${g.code(`sudo mkdir -p /etc/itemlogistics
sudo sh -c 'umask 077; echo "ITEMLOGISTICS_DATABASE=postgres:///itemlogistics?host=/run/postgresql" > /etc/itemlogistics/database.env'`)}`,
    html`Die Datenbank prüfen. In der letzten Zeile muss <code>database-ready</code> stehen:
${g.code('sudo itemlogistics-server database check')}`,
    html`Die Daten übertragen. In der letzten Zeile muss <code>"event":"moved"</code> stehen:
${g.code('sudo itemlogistics-server database move --from /var/lib/itemlogistics/inventory.db')}`,
    html`Die App starten und einige Artikel ansehen:
${g.code('sudo systemctl start itemlogistics')}`,
])}
<p>Wird der Umzug abgelehnt, steht der Grund in der letzten Zeile. Die Adresse wieder aus der Datei nehmen, dann startet die App mit den alten Daten.</p>
<p>Die alte Datei bleibt erhalten. Diese Befehle machen sie wieder nutzbar, solange die App angehalten ist, und beenden die Anmeldungen darin. Danach <code>database.env</code> umbenennen und die App starten:</p>
${g.code(`sudo itemlogistics-server database use --db /var/lib/itemlogistics/inventory.db &&
sudo itemlogistics-server migrate --for-restore --db /var/lib/itemlogistics/inventory.db`)}
${g.warn('Die alte Datei hat den Stand vom Tag des Umzugs, auch bei Konten und Passwörtern. Alles, was seitdem eingegeben wurde, fehlt darin.')}`,
    },
    'admin-reset': {
        title: 'Passwort des Administrators zurücksetzen',
        body: (g) => html`
<p>Gibt es einen weiteren Administrator, kann dieser unter ${g.path('Settings', 'Users')} ein neues Passwort vergeben. Die Befehle unten sind dann nicht nötig. Ist E-Mail eingerichtet, hilft auch ${g.w('Forgot your password?')} auf der Anmeldeseite, siehe ${g.see('password-reset')}.</p>
<p>Sonst auf dem Server ein neues Passwort setzen, während die App läuft:</p>
${g.code('sudo sh /opt/itemlogistics/current/system/reset-admin-password.sh')}
<ul>
    <li>Der Befehl fragt zweimal nach dem neuen Passwort. Es braucht mindestens 8 Zeichen.</li>
    <li>Er gilt für das älteste Administratorkonto, das nicht gesperrt ist. Sind alle gesperrt, nimmt er das älteste und entsperrt es. Am Ende nennt der Befehl den Namen des Kontos.</li>
    <li>Dieses Konto wird auf allen Geräten abgemeldet.</li>
    <li>Verlangt die Anmeldeseite nach falschen Anmeldungen noch eine Wartezeit, endet diese innerhalb von 15 Minuten. Sofort endet sie mit <code>sudo systemctl restart itemlogistics</code>.</li>
</ul>
<p>Hat der Dienst einen anderen Namen als <code>itemlogistics</code>, diesen Namen am Ende des Befehls anfügen.</p>`,
    },
};
