// The user guide in German, chapter "Users" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

// The address of the sample is a value: the tests of the source look for addresses straight after src= (pages-lint.test.ts)
const HOST = 'http://YOUR_HOST';

export const people: ChapterText<'people'> = {
    title: 'Benutzer',
    users: {
        title: 'Benutzer verwalten',
        body: (g) => html`
<p>Alle, die mit der App arbeiten, bekommen ein eigenes Konto. So zeigt das Protokoll, wer was getan hat. Nur Administratoren verwalten die Konten, unter ${g.path('Settings', 'Users')}.</p>

${g.part(null, 'Einen Benutzer anlegen')}
${g.steps([
    html`Auf ${g.w('Add User')} klicken.`,
    'Benutzername und Passwort eingeben. Der Benutzername hat mindestens 3 Zeichen, das Passwort mindestens 8. Name und E-Mail-Adresse dürfen leer bleiben.',
    html`Die ${g.see('roles', 'passende Rolle')} auswählen. Davon hängt ab, was der Benutzer darf.`,
    html`Auf ${g.w('Create User')} klicken.`,
    html`Benutzername und Passwort weitergeben. Jeder Benutzer kann das eigene Passwort unter ${g.w('My Account')} selbst ändern.`,
])}

${g.part(null, 'Einen Benutzer ändern')}
<p>${g.w('Edit')} (der Stift) öffnet Name, E-Mail-Adresse, Rolle und Passwort. Bleibt das Passwort leer, gilt das alte weiter. Der Benutzername lässt sich nicht ändern.</p>
<p>Hat jemand das Passwort vergessen, hier ein neues eintragen. Mit dem Modul ${g.w('Email Delivery')} geht das auch ohne Administrator, siehe ${g.see('password-reset')}.</p>

${g.part(null, 'Wenn jemand geht')}
<ul>
    <li>${g.w('Suspend')} (das Pausezeichen) sperrt das Konto. Eine Anmeldung ist dann nicht mehr möglich. ${g.w('Reactivate')} hebt das wieder auf.</li>
    <li>${g.w('Delete')} (der Papierkorb) entfernt das Konto endgültig. Im Protokoll bleibt der Name stehen.</li>
</ul>
${g.note('Ein neues Passwort, eine andere Rolle und eine Sperre beenden sofort alle Anmeldungen des Benutzers, auf allen Geräten.')}
<p>Das eigene Konto lässt sich nicht sperren oder löschen. So gibt es immer einen Administrator, der sich anmelden kann.</p>`,
    },
    roles: {
        title: 'Rollen',
        body: (g) => html`
<p>Die Rolle bestimmt, was ein Benutzer sieht und darf. Ein Administrator legt sie fest, siehe ${g.see('users')}.</p>
<ul>
    <li>${g.w('Viewer')}: schlägt nach und liest die Berichte, bucht aber nichts.</li>
    <li>${g.w('Staff')}: leiht aus, nimmt zurück und bucht Verbrauch. Für die tägliche Arbeit im Lager.</li>
    <li>${g.w('Manager')}: pflegt außerdem Artikel, Kunden und Lagerorte und liest alle Berichte.</li>
    <li>${g.w('Admin')}: darf alles, verwaltet auch die Benutzer und richtet die App ein.</li>
</ul>
${g.table(['Was', 'Admin', 'Manager', 'Mitarbeiter', 'Betrachter'], [
    ['Artikel und Bestand sehen, und wer was hat', g.yes, g.yes, g.yes, g.yes],
    ['Kunden sehen und ihre Ausleihen als Datei speichern', g.yes, g.yes, g.yes, g.yes],
    ['Ausleihen, zurückgeben und verbrauchen', g.yes, g.yes, g.yes, g.no],
    ['Kits ausleihen und zurückgeben', g.yes, g.yes, g.yes, g.no],
    ['Artikel in Bereitstellungen bereitlegen und übergeben', g.yes, g.yes, g.yes, g.no],
    ['Verträge ansehen', g.yes, g.yes, g.yes, g.yes],
    ['Verträge anlegen, ändern und löschen', g.yes, g.yes, g.no, g.no],
    ['Ausleihen einem Vertrag zuordnen', g.yes, g.yes, g.yes, g.no],
    ['Software und Lizenzen ansehen', g.yes, g.yes, g.yes, g.yes],
    ['Software und Lizenzen anlegen, ändern, verlängern und löschen, Lizenzschlüssel sehen', g.yes, g.yes, g.no, g.no],
    ['Software und Lizenzen einem Gerät zuordnen, entfernen, Version ändern', g.yes, g.yes, g.yes, g.no],
    ['Software und Lizenzen als kontrolliert melden', g.yes, g.yes, g.yes, g.no],
    ['Koffer versiegeln, Siegel prüfen und öffnen', g.yes, g.yes, g.yes, g.no],
    ['Artikel in Wartung geben und zurücknehmen', g.yes, g.yes, g.no, g.no],
    ['Artikel und Kisten durch Scannen umlagern, Prüfplätze benutzen', g.yes, g.yes, g.yes, g.no],
    ['Am Terminal arbeiten', g.yes, g.yes, g.yes, g.no],
    ['Beim Ausleihen einen Kunden anlegen', g.yes, g.yes, g.yes, g.no],
    ['Auffüllen', g.yes, g.yes, g.no, g.no],
    ['Als verloren oder gefunden melden, abschreiben', g.yes, g.yes, g.no, g.no],
    ['Artikel anlegen, ändern und löschen', g.yes, g.yes, g.no, g.no],
    ['Seriennummern und Zusatznummern eintragen und entfernen', g.yes, g.yes, g.no, g.no],
    ['Den Zustand eines Stücks setzen', g.yes, g.yes, g.yes, g.no],
    ['Kunden ändern und löschen', g.yes, g.yes, g.no, g.no],
    ['Artikel und Kunden importieren', g.yes, g.yes, g.no, g.no],
    ['Kategorien, Schlagwörter, Zustände, Lagerorte, Nummernvorlagen, Dienstleister', g.yes, g.yes, g.no, g.no],
    ['Berichte, auch drucken und exportieren', g.yes, g.yes, g.no, g.yes],
    ['Die Berichte zu Wert und Prognose', g.yes, g.yes, g.no, g.no],
    ['Das eigene Passwort ändern', g.yes, g.yes, g.yes, g.yes],
    ['Eigene E-Mails und Akzentfarbe wählen', g.yes, g.yes, g.yes, g.yes],
    ['Benutzer verwalten', g.yes, g.no, g.no, g.no],
    ['Module ein- und ausschalten, Webhooks und API-Schlüssel einrichten', g.yes, g.no, g.no, g.no],
    ['Netzwerk, HTTPS und Benachrichtigungen einrichten', g.yes, g.no, g.no, g.no],
    ['Die öffentliche Ansicht einrichten und ihre Artikel wählen', g.yes, g.no, g.no, g.no],
    ['Die Datenbank sichern und wiederherstellen', g.yes, g.no, g.no, g.no],
])}
<p>Den Link zum ${g.see('terminal', g.w('Terminal'))} sehen Administratoren, Manager und Mitarbeiter. Betrachter können es nicht öffnen.</p>`,
    },
    'public-view': {
        title: 'Öffentliche Ansicht',
        body: (g) => html`
<p>Die öffentliche Ansicht ist eine Seite, die ausgewählte Artikel ohne Anmeldung zeigt, zum Beispiel im Intranet. Dort lässt sich nur lesen. Nur Administratoren richten sie ein.</p>

${g.part(null, 'Einschalten')}
${g.steps([
    html`${g.path('Settings', 'Public View')} öffnen.`,
    html`${g.w('Enable public view')} einschalten und auf ${g.w('Save')} klicken.`,
    html`Unter ${g.w('Visible Items')} jeden Artikel einschalten, den die Seite zeigen soll. Jeder Schalter wirkt sofort.`,
    html`Die Adresse neben ${g.w('Direct link:')} öffnen und die Seite prüfen.`,
])}
${g.warn('Wer den Server erreicht, kann diese Seite ohne Passwort öffnen. Nur zeigen, was alle wissen dürfen.')}

${g.part(null, 'Was Besucher sehen')}
<p>Die Seite zeigt Name, Art, Lagerort und verfügbare Zahl jedes Artikels, nach Kategorien sortiert. Knappe Artikel sind markiert. Die Zahlen stammen von dem Moment, in dem die Seite geöffnet wurde. Für die aktuellen Zahlen die Seite neu laden.</p>
<p>Wer einen Artikel hat, wird nicht gezeigt.</p>

${g.part(null, 'Auf einer anderen Website zeigen')}
${g.steps([
    html`Unter ${g.w('Embed Code')} den Code kopieren.`,
    'Den Code auf der anderen Website dort einfügen, wo die Liste erscheinen soll.',
    'Soll die Liste auch von außen zu sehen sein, die Adresse im Code durch die öffentliche Adresse des Servers ersetzen.',
])}
${g.code(`<iframe src="${HOST}/public" width="100%" height="600"
        frameborder="0" style="border:none;border-radius:8px;"></iframe>`)}`,
    },
};
