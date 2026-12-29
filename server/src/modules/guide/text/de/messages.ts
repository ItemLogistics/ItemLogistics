// The user guide in German, chapter "Notifications and email" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const messages: ChapterText<'messages'> = {
    title: 'Benachrichtigungen und E-Mail',
    notifications: {
        title: 'Benachrichtigungen',
        body: (g) => html`
<p>ItemLogistics kann eine Nachricht senden, wenn etwas geschieht, etwa bei einer Ausleihe oder bei knappem Bestand. Die Nachricht kommt als Push-Nachricht auf das Handy oder ${g.see('email-notifications', 'per E-Mail')}. Beides richtet ein Administrator ein.</p>

${g.part(null, 'Push-Nachrichten auf dem Handy')}
<p>Push-Nachrichten kommen über die kostenlose App <strong>ntfy</strong>. Eine Nachricht geht an ein Thema, und jedes Handy mit einem Abonnement für dieses Thema zeigt sie an.</p>
${g.steps([
    html`Ein Thema ausdenken, das niemand erraten kann, zum Beispiel <code>lager-7f3k9q</code>.`,
    html`Die App <strong>ntfy</strong> aus dem App Store oder von Google Play auf dem Handy installieren. Dort das Thema abonnieren.`,
    html`In ItemLogistics ${g.path('Settings', 'Notifications')} öffnen und dasselbe Thema unter ${g.w('Topic')} eintragen.`,
    html`Unter ${g.w('Events')} einschalten, was eine Nachricht senden soll.`,
    html`Auf ${g.w('Save')} klicken, danach auf ${g.w('Send Test')}. Die Testnachricht erscheint auf dem Handy.`,
])}
${g.note(html`Wer das Thema kennt, kann beim öffentlichen Dienst <code>ntfy.sh</code> alle Nachrichten mitlesen. Mit einem Konto dort oder auf einem eigenen ntfy-Server lässt sich ein Thema schützen. ItemLogistics braucht dann das ${g.w('Auth Token')}.`)}
${g.table(['Feld', 'Hinweise'], [
    [g.w('Server URL'), html`<code>https://ntfy.sh</code> oder die Adresse des eigenen ntfy-Servers.`],
    [g.w('Topic'), 'Das Thema, das die Handys abonniert haben. Solange es leer ist, wird keine Push-Nachricht gesendet.'],
    [g.w('Auth Token'), html`Nur für ein geschütztes Thema. Ein gespeichertes Token zeigt die Seite nie an, und ein leeres Feld behält es. ${g.w('Clear token')} löscht es.`],
])}

${g.part(null, 'Die Ereignisse')}
${g.table(['Ereignis', 'Eine Nachricht kommt, wenn'], [
    [g.w('Item checked out'), 'ein Artikel oder ein Kit ausgeliehen wird.'],
    [g.w('Item returned (checked in)'), 'ein Artikel oder ein Kit zurückkommt, auch in Prüfung.'],
    [g.w('Item marked lost'), 'etwas als verloren gemeldet wird, das ausgeliehen oder in Prüfung ist.'],
    [g.w('Low stock alert (after consume)'), 'nach einem Verbrauch nur noch die Mindestmenge oder weniger da ist. Für Artikel ohne Mindestmenge kommt keine Nachricht.'],
    [g.w('User login'), 'sich jemand anmeldet.'],
    [g.w('Software or licence due'), html`ein Ende bevorsteht oder vorbei ist oder eine regelmäßige Kontrolle fällig ist, siehe ${g.see('software')}. Diese Nachricht kommt einmal am Tag ab 07:00 Uhr und nur, solange das Modul dafür eingeschaltet ist.`],
])}
<p>Gemeinsam gebuchte Artikel kommen in einer Push-Nachricht. Push-Nachrichten haben die Sprache, in der die App beim letzten Speichern unter ${g.path('Settings', 'Notifications')} stand.</p>

${g.part(null, 'Wenn keine Push-Nachricht ankommt')}
<ul>
    <li>Der Test verwendet die gespeicherten Einstellungen, also zuerst auf ${g.w('Save')} klicken. Das Ergebnis steht neben ${g.w('Send Test')}.</li>
    <li>${g.w('✗ Failed (HTTP {0})', 0)} bedeutet: Es ist kein Thema gespeichert, oder der ntfy-Server hat nicht geantwortet. Die Adresse prüfen, und ob der Server sie erreichen darf (${g.see('internet')}).</li>
    <li>Die Zahlen 401 und 403 bedeuten: Das Token fehlt oder ist falsch. Es kommen keine Nachrichten mehr, bis die Einstellungen stimmen oder ein Test gelingt.</li>
    <li>Solange der ntfy-Server nicht erreichbar ist, warten die Nachrichten und kommen später. Nach 6 Stunden werden sie verworfen.</li>
</ul>

${g.part('email-notifications', 'E-Mail-Benachrichtigungen')}
${g.moduleOff('email')}
<p>Dieselben Ereignisse können per E-Mail kommen, dazu eine Zusammenfassung mit allem, was zu tun ist. Zuerst muss der Mailserver eingerichtet sein: ${g.see('password-reset')}.</p>
${g.steps([
    html`${g.path('Settings', 'Modules')} öffnen und bei ${g.w('Email Delivery')} auf ${g.w('Configure')} klicken. Der Abschnitt ${g.w('Email notifications')} steht ganz unten auf der Seite.`,
    html`Unter ${g.w('Send to')} die Rollen ankreuzen, deren Benutzer E-Mails erhalten sollen. Andere Empfänger unter ${g.w('More addresses')} eintragen.`,
    html`Unter ${g.w('Events')} einschalten, was eine E-Mail senden soll.`,
    html`Unter ${g.w('Summary')} auswählen, wann sie kommen soll.`,
    html`Auf ${g.w('Save')} klicken.`,
])}
${g.table(['Feld', 'Hinweise'], [
    [g.w('Send to'), html`Neben jeder Rolle steht, wie viele ihrer Benutzer eine E-Mail-Adresse haben. Die Adresse wird unter ${g.path('Settings', 'Users')} eingetragen. Gesperrte Benutzer erhalten keine E-Mails.`],
    [g.w('More addresses'), 'Bis zu 20 Adressen, durch Kommas getrennt, zum Beispiel ein gemeinsames Postfach. Dorthin gehen alle eingeschalteten Ereignisse und die Zusammenfassung.'],
    [g.w('Events'), html`Die Ereignisse aus der Tabelle oben, mit eigenen Schaltern. Am Anfang sind ${g.w('Item marked lost')}, ${g.w('Low stock alert (after consume)')} und ${g.w('Software or licence due')} eingeschaltet.`],
    [g.w('Summary'), html`${g.w('Daily at 07:00')} oder ${g.w('Mondays at 07:00')}, in der Zeitzone aus ${g.path('Settings', 'General')}. Darin stehen knappe Bestände, Wartungen, die überfällig oder innerhalb von 14 Tagen fällig sind, und Artikel, die abgelaufen sind oder innerhalb von 30 Tagen ablaufen. Ist das Modul für ${g.see('software')} eingeschaltet, stehen auch die darin, deren Ende oder Kontrolle ansteht. Gibt es nichts zu berichten, kommt keine E-Mail. ${g.w('Send summary now')} sendet sie sofort, mit den gespeicherten Einstellungen.`],
])}
<ul>
    <li>Was innerhalb von etwa einer Minute geschieht, kommt in einer E-Mail.</li>
    <li>Ein knapper Artikel wird einmal gemeldet. Die nächste Meldung kommt erst, wenn der Bestand zwischendurch über der Mindestmenge lag.</li>
    <li>Wer morgens die Zusammenfassung bekommt, bekommt keine zweite E-Mail über die Software und die Lizenzen darin.</li>
    <li>Die E-Mails haben die Sprache, in der die App beim letzten Speichern dieses Abschnitts stand.</li>
    <li>Solange der Mailserver nicht erreichbar ist, warten die E-Mails bis zu 24 Stunden. Die letzte Zeile des Abschnitts nennt die Zeit der letzten E-Mail oder den Grund, warum sie nicht gesendet wurde.</li>
    <li>Jeder kann einzelne E-Mails für sich selbst ausschalten, siehe ${g.see('my-account')}. Für ${g.w('More addresses')} geht das nicht.</li>
</ul>
${g.note(html`Betreibt eine andere Firma den Server, kann sie einstellen, dass nur der erste Administrator ${g.w('More addresses')} ändern kann. Das geht nur am Server, siehe <code>PROFESSIONAL_SERVICES_HOSTED</code> in <code>docs/operation.md</code> (auf Englisch) unter <code>github.com/ItemLogistics/ItemLogistics</code>.`)}`,
    },
    'password-reset': {
        title: 'E-Mail und vergessenes Passwort',
        body: (g) => html`
${g.part(null, 'Passwort vergessen')}
<p>Ein Administrator kann immer ein neues Passwort vergeben: unter ${g.path('Settings', 'Users')} in der Zeile des Benutzers auf ${g.w('Edit')} klicken und ${g.w('New Password')} ausfüllen. Hat der einzige Administrator sein Passwort vergessen, hilft ${g.see('admin-reset')}.</p>
<p>Ist E-Mail eingerichtet, geht es auch ohne Administrator:</p>
${g.steps([
    html`Auf der Anmeldeseite auf ${g.w('Forgot your password?')} klicken.`,
    html`Den Benutzernamen oder die E-Mail-Adresse eingeben und auf ${g.w('Send reset link')} klicken.`,
    html`Den Link in der E-Mail öffnen, das neue Passwort zweimal eingeben und auf ${g.w('Reset password')} klicken.`,
])}
<p>Der Link gilt einmal und 30 Minuten lang. Das neue Passwort meldet das Konto auf allen Geräten ab.</p>
<p>Die Seite antwortet immer gleich, auch wenn sie den Namen nicht kennt. Kommt keine E-Mail an, fehlt dem Konto vielleicht die E-Mail-Adresse: einen Administrator fragen. Nach 5 Anfragen für denselben Namen innerhalb von 15 Minuten verlangt die Seite eine Pause.</p>

${g.part(null, 'E-Mail einrichten')}
<p>Das ist Aufgabe eines Administrators. ItemLogistics sendet E-Mails über einen Mailserver, entweder im eigenen Netz oder beim E-Mail-Anbieter.</p>
${g.steps([
    html`${g.path('Settings', 'Modules')} öffnen, ${g.w('Email Delivery')} einschalten und dort auf ${g.w('Configure')} klicken.`,
    html`Das Formular wie in der Tabelle unten ausfüllen und auf ${g.w('Save')} klicken.`,
    html`Unter ${g.w('Send test email')} die eigene Adresse eingeben und auf ${g.w('Send test')} klicken. Gelingt es nicht, nennt die Seite den Grund.`,
    html`Unter ${g.path('Settings', 'General')} die ${g.w('Public Base URL')} eintragen. Das ist die Adresse, unter der alle die App öffnen, zum Beispiel <code>https://inventory.example.com</code>. Dorthin führen die Links in den E-Mails.`,
])}
${g.table(['Feld', 'Hinweise'], [
    [g.w('Server'), html`Der Name des Mailservers, zum Beispiel <code>mail.example.com</code>. Er muss so in dessen Zertifikat stehen.`],
    [g.w('Encryption'), html`${g.w('STARTTLS (port 587)')} oder ${g.w('TLS (port 465)')}, je nach Angabe des Anbieters. ${g.w('None, only for a relay in your own network')} geht nur ohne Anmeldung.`],
    [g.w('Port'), 'Er wechselt mit der Verschlüsselung. Nur ändern, wenn der Anbieter einen anderen nennt.'],
    [g.w('User name (optional)'), 'Die Anmeldung des E-Mail-Kontos, oft dessen E-Mail-Adresse. Für einen Server ohne Anmeldung leer lassen.'],
    [g.w('Password'), 'Manche Anbieter verlangen dafür ein eigenes App-Passwort. Ein leeres Feld behält das gespeicherte Passwort. Mit einem anderen Servernamen muss es neu eingegeben werden.'],
    [g.w('From address'), 'Der Absender. Die meisten Mailserver nehmen nur eine Adresse des Kontos an.'],
    [g.w('From name'), 'Der Name, den die Empfänger als Absender sehen. Er kann leer bleiben.'],
])}
${g.warn('Das Passwort des E-Mail-Kontos wird im Klartext gespeichert und ist in jeder Sicherung enthalten. Deshalb ein Konto verwenden, das nur senden darf.')}
<p>Ohne ${g.w('Public Base URL')} wird der Link für ein neues Passwort nur gesendet, wenn die App mit dem Namen oder der IP-Adresse des Servers selbst geöffnet ist.</p>
<p>Darf die App nur bestimmte Netze erreichen, muss der Mailserver in einem davon stehen, siehe ${g.see('internet')}.</p>

${g.part(null, 'Mailserver mit einem Zertifikat der eigenen Zertifizierungsstelle')}
<p>Das Zertifikat des Mailservers wird immer geprüft. Stammt es von einer eigenen Zertifizierungsstelle, muss der Server diese kennen:</p>
${g.steps([
    html`Das Zertifikat der Zertifizierungsstelle auf dem Server nach <code>/usr/local/share/ca-certificates/</code> kopieren. Es muss im PEM-Format vorliegen, und der Dateiname muss auf <code>.crt</code> enden.`,
    html`Ausführen:
${g.code(`sudo update-ca-certificates
sudo systemctl restart itemlogistics`)}`,
])}
<p>Gibt es im Netz kein DNS, die Adresse und den Namen des Mailservers in <code>/etc/hosts</code> eintragen.</p>
${g.note(html`Betreibt eine andere Firma den Server, kann sie einstellen, dass nur der erste Administrator den Mailserver und die ${g.w('Public Base URL')} ändern kann. Das geht nur am Server, siehe <code>PROFESSIONAL_SERVICES_HOSTED</code> in <code>docs/operation.md</code> (auf Englisch) unter <code>github.com/ItemLogistics/ItemLogistics</code>.`)}`,
    },
};
