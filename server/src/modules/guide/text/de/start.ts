// The user guide in German, chapter "First steps" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const start: ChapterText<'start'> = {
    title: 'Erste Schritte',
    'first-login': {
        title: 'Erste Anmeldung',
        body: (g) => html`
<p>Beim ersten Aufruf entsteht das Konto des ersten Administrators. Danach meldet sich jeder mit einem eigenen Konto an.</p>

${g.part(null, 'App einrichten')}
${g.steps([
    html`<strong>http://&lt;IP-des-Servers&gt;:5050</strong> im Browser öffnen. Die Seite ${g.w('Welcome to ItemLogistics')} erscheint.`,
    'Einen Benutzernamen mit mindestens 3 Zeichen und ein Passwort mit mindestens 8 Zeichen eingeben. Name und E-Mail-Adresse sind freiwillig.',
    html`Die ${g.w('Time Zone')} des Ortes wählen, an dem die Artikel liegen. Alle Seiten zeigen Uhrzeiten dann in dieser Zeitzone.`,
    html`Auf ${g.w('Create Admin Account')} klicken.`,
])}
<p>Diese Seite erscheint nur einmal. Ein Administrator kann die Zeitzone später unter ${g.path('Settings', 'General', 'Time Zone')} ändern.</p>

${g.part(null, 'Konten für die anderen')}
<p>Unter ${g.path('Settings', 'Users')} legt ein Administrator mit ${g.w('Add User')} weitere Konten an. Was jede Rolle darf, steht unter ${g.see('roles')}.</p>

${g.part(null, 'Anmelden')}
<p>Benutzername und Passwort eingeben, dann auf ${g.w('Sign In')} klicken. Der Link unter dem Formular wechselt die Sprache.</p>
<ul>
    <li><strong>Auf dem eigenen Gerät:</strong> ${g.w('Stay signed in on this device')} ankreuzen. Die Anmeldung endet dann erst nach 30 Tagen ohne Nutzung.</li>
    <li><strong>Auf einem gemeinsamen Gerät:</strong> nicht ankreuzen. Die Anmeldung endet dann beim Schließen des Browsers oder nach 8 Stunden ohne Nutzung.</li>
    <li><strong>Gerät verloren:</strong> das Passwort ändern. Das beendet die Anmeldung auf allen anderen Geräten.</li>
</ul>
<p>Nach 5 falschen Passwörtern innerhalb von 15 Minuten heißt es 15 Minuten warten. Bis dahin hilft auch das richtige Passwort nicht. Die Seite nennt die Wartezeit. Der Weg zu einem neuen Passwort steht unter ${g.see('password-reset')}.</p>`,
    },
    'phone-app': {
        title: 'Als App auf Handy und Tablet',
        body: (g) => html`
<p>ItemLogistics lässt sich ohne App-Store auf Handys und Tablets installieren. Die App hat dann ein eigenes Symbol und öffnet sich ohne die Adressleiste des Browsers. Alle Daten bleiben auf dem eigenen Server.</p>
${g.picture('phone', 'Die Übersicht auf dem Handy, unten die Leiste mit den Seiten')}

${g.part(null, 'HTTPS ist nötig')}
<p>Handys und Tablets installieren Apps und öffnen die Kamera nur bei einer Adresse, die mit <code>https://</code> beginnt. Mit <code>http://</code> funktionieren die Seiten, aber ${g.w('Install as app')} nennt nur, was fehlt. Ein Administrator kann HTTPS auf zwei Wegen einrichten:</p>
<ul>
    <li>${g.see('remote-access', 'Ein Reverse-Proxy')} vor dem Server, der das Zertifikat hat</li>
    <li>${g.see('custom-https')}, mit einem Zertifikat in ItemLogistics selbst</li>
</ul>

${g.part(null, 'Installieren')}
${g.steps([
    'ItemLogistics auf dem Handy oder Tablet öffnen und anmelden.',
    html`Unten rechts auf ${g.w('Menu')} tippen. Auf einem breiten Bildschirm oben rechts auf das Personensymbol tippen.`,
    html`Auf ${g.w('Install as app')} tippen.`,
    'Den Schritten für das Gerät folgen:',
])}
<ul>
    <li><strong>Android:</strong> Das Handy fragt sofort. Auf ${g.w('Install')} tippen.</li>
    <li><strong>iPhone und iPad (Safari):</strong> Auf <strong>Teilen</strong> tippen, <strong>Zum Home-Bildschirm</strong> wählen, dann ${g.w('Add')}. Auf neueren iPhones steht Teilen im Menü <strong>⋯</strong>.</li>
    <li><strong>Computer:</strong> Das Fenster zeigt einen QR-Code. Den Code mit der Kamera des Handys scannen und die App dort installieren. In Chrome und Edge installiert ${g.w('Install')} die App auf dem Computer selbst.</li>
</ul>
<p>In der installierten App fehlt dieser Eintrag. Das ${g.see('terminal', g.w('Terminal'))} lässt sich als eigene App installieren: auf dem Tablet öffnen, dann das Menü des Browsers benutzen.</p>
<p>Unter Android bietet ein langer Druck auf das Symbol ${g.w('Scan')}, ${g.w('Terminal')} und ${g.w('Inventory')} an. Betrachter bekommen das ${g.w('Terminal')} nicht.</p>

${g.part(null, 'Ohne Netz')}
<p>Ist der Server nicht erreichbar, erscheint die Seite ${g.w('No connection')}. Die App macht von selbst weiter, sobald die Verbindung wieder da ist.</p>
${g.warn(html`<strong>Ohne Netz bucht die App nichts.</strong> Lässt sich eine Buchung nicht senden, meldet die App das und behält die Eingaben. Die Buchung erneut senden, wenn die Verbindung wieder da ist. Meldet die App, dass der Server nicht geantwortet hat, zuerst den Artikel ansehen: Die Buchung kann gespeichert sein.`)}

${g.part(null, 'Unterstützte Versionen')}
<p>Unterstützt wird jede Version, die noch Sicherheitsupdates von Apple oder Google bekommt. Stand Dezember 2026:</p>
${g.table(['Gerät', 'Unterstützt ab', 'Älteste Geräte'], [
    ['iPhone', 'iOS 18', 'iPhone XS, XR'],
    ['iPad', 'iPadOS 18', 'iPad 7. Generation, Air 3, mini 5'],
    ['Handys und Tablets mit Android', 'Android 14', 'je nach Hersteller'],
])}
<p>Auf iPhone und iPad Safari benutzen, unter Android das aktuelle Chrome. Samsung Internet und Edge sollten auch funktionieren. Ältere Geräte sind nicht gesperrt, werden aber nicht getestet.</p>`,
    },
    'my-account': {
        title: 'Eigenes Konto',
        body: (g) => html`
<p>Hier stellt jeder Benutzer ein, was nur für das eigene Konto gilt. Oben rechts auf das Personensymbol klicken, dann auf ${g.w('My Account')}. Auf dem Handy steht es unter ${g.w('Menu')}.</p>
<ul>
    <li>${g.w('My emails')}: unerwünschte E-Mails ausschalten, dann auf ${g.w('Save')} klicken. Aufgeführt sind nur die Arten, die ein Administrator eingeschaltet hat. Fehlt dem Konto die E-Mail-Adresse, kann ein Administrator sie eintragen.</li>
    <li>${g.w('Accent colour')}: eine von sieben Farben für Schaltflächen und Links wählen, dann auf ${g.w('Save')} klicken. Die Farbe gilt auf jedem Gerät mit diesem Konto.</li>
    <li>${g.w('Change Password')}: das aktuelle Passwort und zweimal das neue eingeben, dann auf ${g.w('Update Password')} klicken. Dieses Gerät bleibt angemeldet, alle anderen werden abgemeldet.</li>
</ul>
<p>Eine Adresse unter ${g.w('More addresses')} bekommt alle E-Mails. Für sie gibt es keine Schalter.</p>
<p>Zum Wechseln der Sprache auf das Personensymbol klicken, dann auf den Namen der anderen Sprache. Auf dem Handy steht sie unter ${g.w('Menu')}, am ${g.see('terminal', g.w('Terminal'))} unter dem eigenen Namen.</p>`,
    },
    'dark-mode': {
        title: 'Hell und dunkel',
        body: (g) => html`
<p>Die App lässt sich hell oder dunkel anzeigen. Oben rechts auf das Personensymbol klicken, dann auf ${g.w('Toggle theme')}. Auf dem Handy steht es unter ${g.w('Menu')}, am ${g.see('terminal', g.w('Terminal'))} ist es die Schaltfläche mit Mond oder Sonne.</p>
<p>Die Wahl gilt nur für dieses Gerät und bleibt dort gespeichert. Ohne eine Wahl ist die App hell, auch wenn das Gerät selbst auf dunkel steht.</p>
<p>Gedruckte Seiten sind immer hell.</p>`,
    },
};
