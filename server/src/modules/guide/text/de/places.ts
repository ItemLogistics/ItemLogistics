// The user guide in German, chapter "Categories and locations" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const places: ChapterText<'places'> = {
    title: 'Kategorien und Lagerorte',
    categories: {
        title: 'Kategorien',
        body: (g) => html`
<p>Eine Kategorie fasst Artikel zusammen, die zusammengehören, etwa Werkzeug oder Kabel. Ein Artikel hat eine Kategorie oder keine. Im Artikel erscheint die Kategorie in ihrer Farbe.</p>

${g.part(null, 'Nur eine Kategorie anzeigen')}
<p>Die Seite ${g.w('Inventory')} öffnen und über den Artikeln in der Liste ${g.w('All Categories')} die Kategorie wählen. Die Zahl daneben zählt dann nur, was zu sehen ist. ${g.w('Clear filters')} zeigt wieder alles.</p>

${g.part(null, 'Einem Artikel eine Kategorie geben')}
<p>Administratoren und Manager wählen sie im Feld ${g.w('Category')}, wenn sie einen Artikel ${g.see('adding-items', 'anlegen')} oder ${g.see('editing-items', 'ändern')}.</p>
<p>Fehlt die Kategorie, lässt sie sich gleich dort anlegen:</p>
${g.steps([
    html`Auf die Plus-Schaltfläche neben dem Feld klicken.`,
    'Einen Namen eingeben. Auch eine Farbe lässt sich wählen.',
    html`Auf ${g.w('Create')} klicken. Die neue Kategorie ist gleich gewählt.`,
])}
<p>Viele Artikel bekommen ihre Kategorie schneller in den Einstellungen, siehe ${g.see('manage-categories')}.</p>`,
    },
    'manage-categories': {
        title: 'Kategorien verwalten',
        body: (g) => html`
<p>Administratoren und Manager pflegen alle Kategorien an einer Stelle: ${g.path('Settings', 'Categories')}.</p>

${g.part(null, 'Eine Kategorie hinzufügen')}
${g.steps([
    html`Auf ${g.w('Add Category')} klicken.`,
    'Einen Namen eingeben. Bei Bedarf eine Farbe wählen.',
    html`${g.w('Items need a location')} ankreuzen, wenn kein Artikel der Kategorie ohne Lagerort gespeichert werden darf, siehe ${g.see('locations')}.`,
    html`Eine ${g.w('Number template')} wählen, wenn neue Artikel eigene Nummern bekommen sollen, siehe ${g.see('number-templates')}. Das Feld ist da, solange das Modul eingeschaltet ist und eine Vorlage für Artikel hat.`,
    html`Bei Computern und Ähnlichem ${g.w('Its devices can have software')} ankreuzen, siehe ${g.see('software')}. Das Feld ist da, wenn das Modul eingeschaltet ist.`,
    html`Auf ${g.w('Create')} klicken.`,
])}

${g.part(null, 'Ändern und löschen')}
<p>Die Schaltflächen in der Zeile einer Kategorie:</p>
<ul>
    <li>${g.w('Manage items')} (Liste) nimmt Artikel in die Kategorie auf und wieder heraus.</li>
    <li>${g.w('Edit')} (Stift) ändert den Namen, die Farbe und die anderen Felder. Brauchen die Artikel jetzt einen Lagerort, sagt die App, wie viele noch keinen haben.</li>
    <li>${g.w('Delete')} (Papierkorb) entfernt die Kategorie. Die Artikel bleiben und haben dann keine Kategorie.</li>
</ul>

${g.part(null, 'Viele Artikel auf einmal')}
${g.steps([
    html`In der Zeile der Kategorie auf ${g.w('Manage items')} klicken.`,
    html`Unter ${g.w('Add an item to this category')} einen Artikel wählen und auf ${g.w('Add')} klicken.`,
    html`Um einen Artikel herauszunehmen, unter ${g.w('Currently in this category')} neben ihm auf ${g.w('Remove')} klicken.`,
])}
<p>Jede Änderung wird sofort gespeichert. War der Artikel in einer anderen Kategorie, wechselt er.</p>`,
    },
    tags: {
        title: 'Schlagwörter',
        body: (g) => html`
<p>Schlagwörter sind kurze Wörter an einem Artikel, etwa „zerbrechlich“ oder „Ersatz“. Ein Artikel hat eine Kategorie, aber beliebig viele Schlagwörter. Die Suche findet sie. Zu sehen sind sie im Artikel und am ${g.see('terminal', g.w('Terminal'))}.</p>

${g.part(null, 'Einem Artikel Schlagwörter geben')}
<p>Administratoren und Manager finden das Feld ${g.w('Tags')} bei einem neuen Artikel unter ${g.w('More details')}. Bei einem vorhandenen steht es unter ${g.w('Edit')} auf dem Reiter ${g.w('Details')}.</p>
${g.steps([
    'Das Wort eintippen. Vorhandene Schlagwörter werden vorgeschlagen.',
    html`Einen Vorschlag anklicken oder <kbd>Enter</kbd> drücken. Aus einem neuen Wort wird ein neues Schlagwort.`,
    'Den Artikel speichern.',
])}
<p>Das kleine Kreuz an einem Schlagwort nimmt es vom Artikel. Die Farbe vergibt die App.</p>

${g.part(null, 'Alle Schlagwörter verwalten')}
<p>Administratoren und Manager sehen alle Schlagwörter unter ${g.path('Settings', 'Tags')}. ${g.w('Add Tag')} legt eines an. In der Zeile eines Schlagworts vergibt ${g.w('Manage items')} (Liste) das Schlagwort an Artikel und nimmt es ihnen wieder weg. ${g.w('Rename')} (Stift) ändert das Wort überall, ${g.w('Delete')} (Papierkorb) nimmt es von allen Artikeln. Die Artikel bleiben.</p>`,
    },
    locations: {
        title: 'Lagerorte',
        body: (g) => html`
<p>Ein Lagerort ist der Platz, an den ein Artikel gehört, etwa ein Regal, eine Kiste oder ein Raum. Dieser feste Platz bleibt, auch wenn Stücke unterwegs sind.</p>

${g.part(null, 'Einem Artikel einen Lagerort geben')}
<p>Administratoren und Manager tragen ihn im Feld ${g.w('Location')} ein, wenn sie einen Artikel ${g.see('adding-items', 'anlegen')} oder ${g.see('editing-items', 'ändern')}. Beim Tippen werden bekannte Lagerorte vorgeschlagen. Ein neuer Name legt den Lagerort an. Groß- und Kleinschreibung ist egal: „regal a3“ ist dasselbe wie „Regal A3“.</p>
<p>Mit einem Scanner geht es schneller: den Artikel scannen, dann das ${g.see('location-labels', 'Etikett des Regals')}, und auf ${g.w('Move to {0}', 'Regal A3')} klicken. Das können auch Mitarbeiter.</p>
<p>Alle Lagerorte werden in den Einstellungen gepflegt, siehe ${g.see('manage-locations')}.</p>

${g.part(null, 'Den Lagerort zur Pflicht machen')}
<ul>
    <li><strong>Für einen Artikel:</strong> beim Anlegen oder Ändern ${g.w('Location required')} ankreuzen.</li>
    <li><strong>Für alle Artikel einer Kategorie:</strong> unter ${g.path('Settings', 'Categories')} in der Kategorie ${g.w('Items need a location')} ankreuzen.</li>
</ul>
<p>Am Feld steht dann ein Stern, und der Artikel lässt sich nicht ohne Lagerort speichern. Für Kits gilt das nicht.</p>
<p>Artikel, die noch keinen Lagerort haben, lassen sich weiter ausleihen und zurückgeben. Die App fragt beim nächsten Bearbeiten danach.</p>`,
    },
    'manage-locations': {
        title: 'Lagerorte verwalten',
        body: (g) => html`
<p>Administratoren und Manager pflegen alle Lagerorte unter ${g.path('Settings', 'Locations')}. Die Tabelle zeigt, wie viele Artikel dort jeweils ihren Platz haben.</p>

${g.part(null, 'Einen Lagerort hinzufügen')}
<p>Auf ${g.w('Add Location')} klicken, den Namen eingeben und auf ${g.w('Add')} klicken. Der Lagerort darf leer bleiben.</p>

${g.part(null, 'Einen Lagerort ändern')}
<p>Die Schaltflächen in der Zeile eines Lagerorts:</p>
<ul>
    <li>${g.w('Manage items')} (Liste) zeigt die Artikel hier. Einen Artikel wählen und mit ${g.w('Add')} aufnehmen oder mit ${g.w('Remove')} herausnehmen. Jede Änderung wird sofort gespeichert.</li>
    <li>${g.w('Print label')} (Drucker) druckt das ${g.see('location-labels', 'Etikett zum Scannen')}. Die Schaltfläche ist da, solange die Module ${g.w('Reports')} und ${g.w('Labels')} eingeschaltet sind.</li>
    <li>${g.w('Rename')} (Stift) ändert den Namen bei allen Artikeln. Das gedruckte Etikett bleibt gültig.</li>
    <li>${g.w('Put into another location')} (Pfeil nach unten in einen Kasten) stellt eine Kiste in ein Regal, siehe ${g.see('nested-locations')}.</li>
    <li>${g.w('Delete')} (Papierkorb) entfernt den Lagerort.</li>
</ul>

${g.part(null, 'Aus zwei Lagerorten einen machen')}
<p>Auf ${g.w('Rename')} klicken und den Namen des anderen Lagerorts eingeben. Auf der Schaltfläche steht dann ${g.w('Merge')}. Die Artikel von beiden sind danach im anderen Lagerort. Den umbenannten gibt es nicht mehr, und sein Etikett gilt nicht mehr.</p>

${g.part(null, 'Einen Lagerort löschen')}
<p>Vor dem Löschen sagt die App, wie viele Artikel dann keinen Lagerort haben. Die Artikel bleiben im Inventar. Das Etikett gilt nicht mehr. Lagerorte darin bleiben, liegen aber in keinem anderen mehr.</p>
<p>Ein Lagerort lässt sich nicht löschen, solange ein Artikel darin ${g.see('locations', 'einen Lagerort braucht')}. Die Meldung nennt die Artikel.</p>

${g.part('nested-locations', 'Ein Lagerort in einem anderen')}
<p>Ein Lagerort kann in einem anderen liegen, zum Beispiel eine Kiste in einem Regal. Kommt die Kiste woandershin, kommt alles darin mit.</p>
${g.steps([
    html`In der Zeile der Kiste auf ${g.w('Put into another location')} klicken.`,
    html`Unter ${g.w('Is in')} das Regal wählen. ${g.w('Not in another location')} nimmt die Kiste wieder heraus.`,
    html`Auf ${g.w('Save')} klicken.`,
])}
<p>Es geht auch mit einem Scanner: das Etikett der Kiste scannen, dann das ${g.see('location-labels', 'Etikett des Regals')}, und auf ${g.w('Move to {0}', 'Regal A')} klicken. Das können auch Mitarbeiter.</p>
<p>Bei den Artikeln steht dann „Kiste 7, in Regal A“. Wer nach dem Regal sucht, findet auch, was in der Kiste ist. Die Etiketten bleiben gültig.</p>

${g.part('check-places', 'Prüfplätze')}
<p>An einem Prüfplatz warten zurückgegebene Stücke, bis jemand sie angesehen hat. Bis dahin sind sie nicht verfügbar, damit niemand etwas Defektes ausleiht. In Prüfung kommen nur Mehrwegartikel, auch als Teile eines Kits. Auch Mitarbeiter können Stücke in Prüfung geben und freigeben.</p>
<p><strong>Einrichten:</strong> Administratoren und Manager schalten in der Zeile des Lagerorts ${g.w('Check place')} ein. Er kann nicht der feste Platz eines Artikels sein. Haben Artikel dort ihren Platz, fragt ein Fenster nach einem neuen. Ein Lagerort, in dem andere liegen, kann kein Prüfplatz werden.</p>
<p><strong>Ein Stück in Prüfung geben:</strong></p>
${g.steps([
    html`Den Artikel scannen, im Scan-Fenster oder am ${g.see('terminal', g.w('Terminal'))}.`,
    html`Das ${g.see('location-labels', 'Etikett des Prüfplatzes')} scannen.`,
    'Die Menge einstellen, wenn es mehr als ein Stück ist.',
    html`Auf die Schaltfläche klicken. Darauf steht, was geschieht, zum Beispiel ${g.w('Return from {0}, then into check', 'Anna Berger')} oder ${g.w('From the shelf into check')}.`,
])}
<p>Haben mehrere Personen den Artikel, auf ${g.w('Choose in the list')} klicken und wählen, wer das Stück hatte. Dann auf ${g.w('Put {0} into check at {1}', '1', 'Werkbank')} klicken.</p>
<p>Die Ausleihe endet, sobald das Stück in Prüfung ist. Für einen ganzen Stapel siehe ${g.see('scan-several')}. Dort unter ${g.w('Where to')} das Etikett des Prüfplatzes scannen. Auch die Ansicht ${g.see('scan-tasks', g.w('Check In'))} ist dafür da.</p>
<p><strong>Ein Stück freigeben:</strong></p>
${g.steps([
    'Den Artikel öffnen oder scannen.',
    html`Auf ${g.w('OK, back to stock')} klicken.`,
    'Das Stück an seinen festen Platz zurücklegen.',
])}
<p>Oder den Artikel und dann das Etikett eines Regals scannen. Auf der Schaltfläche steht dann zum Beispiel ${g.w('Check finished. Usual place stays {0}', 'Regal A3')}. Für viele Stücke nacheinander gibt es die Ansicht ${g.see('scan-tasks', g.w('Review'))}. Fehlt das Stück, klickt ein Administrator oder Manager auf ${g.w('Mark Lost')}. Ist es defekt, bleibt es dort und bekommt ${g.see('conditions', 'einen Zustand')}, oder es wird abgeschrieben, siehe ${g.see('broken-pieces')}.</p>
${g.note(html`${g.w('Move to {0}', 'Regal A3')} ändert nur den festen Platz. Freigegeben wird damit nichts.`)}
<p><strong>Wie die Stücke zählen:</strong> Zur Gesamtmenge gehören sie weiter, sind aber weder verfügbar noch ausgeliehen. Im Artikel, in der Übersicht und in den Berichten stehen sie unter ${g.w('In check')}. Das Etikett des Prüfplatzes zeigt beim Scannen, was dort wartet.</p>
<p>Ein Prüfplatz lässt sich nicht löschen oder ausschalten, solange dort etwas in Prüfung ist oder von dort als verloren gemeldet wurde. In dieser Zeit lässt er sich nur mit einem anderen Prüfplatz zusammenlegen.</p>`,
    },
};
