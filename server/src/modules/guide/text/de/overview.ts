// The user guide in German, chapter "Finding things" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const overview: ChapterText<'overview'> = {
    title: 'Übersicht und Suche',
    dashboard: {
        title: 'Übersicht',
        body: (g) => html`
<p>Die Seite ${g.w('Dashboard')} öffnet sich nach dem Anmelden und zeigt, was heute zu tun ist. Jeder sieht sie. Betrachter haben keine Schaltflächen zum Buchen.</p>
${g.picture('overview', 'Die Übersicht „Heute zu tun“: ein überfälliger Artikel, ein Stück in Prüfung und ein knapper Artikel, jeweils mit einer Schaltfläche')}

${g.part(null, 'Heute zu tun')}
<p>Jede Zeile ist eine Aufgabe, die dringendste zuerst. Eine Gruppe ohne Zeilen erscheint nicht.</p>
${g.table(['Gruppe', 'Was sie zeigt', 'Was zu tun ist'], [
    [g.w('Overdue'), 'Was seit mehr als 7 Tagen ausgeliehen ist, mit dem Namen der Person', html`${g.w('Check In')} bucht die Rückgabe sofort. ${g.w('Notes')} fügt vorher eine Notiz hinzu. Bei einem Kit auf ${g.w('Open kit')} klicken`],
    [g.w('Overdue prepared orders'), html`${g.see('prepared-orders')}, deren Tag der Wiedervorlage gekommen ist`, html`${g.w('Open prepared order')} öffnet sie zum Übergeben, zum Stornieren oder für einen späteren Tag`],
    [g.w('In check'), html`Stücke an ${g.see('check-places', 'einem Prüfplatz')}, ohne die, die wegen ${g.see('conditions', 'ihres Zustands')} dort hingehören`, g.w('OK, back to stock')],
    [g.w('Expired or expiring soon'), 'Verbrauchsartikel auf Lager, die abgelaufen sind oder in den nächsten 30 Tagen ablaufen', 'Zuerst verbrauchen oder aus dem Regal nehmen'],
    [g.w('Maintenance due'), 'Artikel, deren Wartung überfällig oder in den nächsten 14 Tagen fällig ist', html`${g.w('Send Out')} öffnet die Wartung des Artikels (Administratoren und Manager)`],
    [g.w('Software and licences'), html`${g.see('software')}, deren Ende oder regelmäßige Kontrolle ansteht, solange das Modul eingeschaltet ist`, html`${g.w('Mark as checked')} hält die Kontrolle als erledigt fest (alle außer Betrachtern). ${g.w('Open')} zeigt den Eintrag, etwa zum Verlängern`],
    [g.w('Low Stock'), 'Artikel, deren Mindestmenge erreicht oder unterschritten ist', html`${g.w('Refill')} öffnet einen Verbrauchsartikel zum Auffüllen (Administratoren und Manager)`],
])}
<p>Ein Klick auf den Namen öffnet den Artikel, die Bereitstellung oder den Eintrag. Nach einer Rückgabe bleibt die Zeile stehen und zeigt ${g.w('Undo')}. Eine Rückgabe lässt sich 10 Minuten lang rückgängig machen.</p>
<p>Eine Gruppe zeigt höchstens 100 Zeilen. Der Link darunter öffnet die vollständige Liste.</p>
<p>Ist das Modul für ${g.see('prepared-orders')} eingeschaltet oder eine Bereitstellung überfällig, stehen Schaltflächen über der Liste. ${g.w('Maintenance')}, ${g.w('Checkout time overdue')} und ${g.w('Overdue prepared orders')} zeigen nur diese Gruppe, ebenso ${g.w('Software')}, solange dieses Modul eingeschaltet ist. ${g.w('All')} zeigt wieder alles. Die Gruppe ${g.w('Overdue')} heißt dann ebenfalls ${g.w('Checkout time overdue')}. Der Rest der Seite zählt immer alles.</p>

${g.part(null, 'Die vier Zahlen')}
<p>Oben stehen alle Artikel, alle Stücke, die knappen Artikel und die ausgeliehenen Stücke. ${g.w('Total Quantity')} zählt auch die Stücke mit, die gerade ausgeliehen sind. ${g.w('Low Stock')} und ${g.w('Checked Out')} öffnen die Liste dieser Artikel. Kleine Zeilen unter ${g.w('Checked Out')} zählen, was weder verfügbar noch ausgeliehen ist: ${g.w('In check')}, ${g.w('Set aside: {0}', '…')} für ${g.see('prepared-orders')} und eingebaute Stücke.</p>

${g.part(null, 'Neben der Liste')}
${g.table(['Liste', 'Was sie zeigt'], [
    [g.w('Available to Checkout'), html`Mehrwegartikel, die im Regal liegen. Zum Suchen Name, Kategorie oder Lagerort eintippen. ${g.w('Checkout')} öffnet das Scan-Fenster mit diesem Artikel`],
    [g.w('Other checkouts'), 'Was ausgeliehen, aber nicht überfällig ist'],
    [g.w('Lost Items'), 'Was als verloren gemeldet ist, mit der Person, die es zuletzt hatte'],
    [g.w('Recent Activity'), 'Die 10 neuesten Einträge im Protokoll'],
])}
<p>${g.w('View report')} und ${g.w('Full log')} öffnen den ${g.see('reports', 'Bericht')} zu einer Liste. Diese Links sieht nur, wer Berichte öffnen darf.</p>

${g.part(null, 'Suchen auf jeder Seite')}
<p>Das Feld ${g.w('Search or scan')} steht oben auf jeder Seite. Wie es funktioniert, steht unter ${g.see('barcode-scanning')}. Die Tasten stehen unter ${g.see('inventory-page')}.</p>`,
    },
    'inventory-page': {
        title: 'Inventar',
        body: (g) => html`
<p>Die Seite ${g.w('Inventory')} zeigt alle Artikel mit Lagerort und verfügbarer Menge. Jeder kann suchen und nachsehen. Alle außer Betrachtern können Artikel ausleihen, zurückgeben und verbrauchen. Administratoren und Manager können Artikel auch hinzufügen, ändern und löschen.</p>
${g.picture('inventory', 'Die Liste im Inventar mit dem Status jedes Artikels, daneben ein geöffneter Artikel mit Bestandsbalken und Formular zum Ausleihen')}

${g.part(null, 'Einen Artikel finden')}
<ul>
    <li><strong>Suchen:</strong> In das Feld ganz oben tippen. Die Liste zeigt schon beim Tippen, was passt. Mehr dazu unter ${g.see('search')}.</li>
    <li><strong>Nach Status:</strong> Die Schaltflächen über der Liste zeigen nur Artikel mit einem Status, zum Beispiel ${g.w('Low Stock')} oder ${g.w('Lost')}. Die Zahl sagt, wie viele es sind.</li>
    <li><strong>Nach Artikelart:</strong> ${g.w('Reusable')}, ${g.w('Consumable')} oder ${g.w('Kit')}.</li>
    <li><strong>Nach Kategorie:</strong> unter ${g.w('All Categories')} auswählen.</li>
    <li><strong>Reihenfolge:</strong> unter ${g.w('Sort by')} auswählen oder auf eine Spaltenüberschrift klicken. ${g.w('Reverse order')} dreht sie um.</li>
</ul>
<p>Suche, Status, Artikelart und Kategorie lassen sich kombinieren. Ein zweiter Klick auf einen Status oder eine Artikelart hebt die Auswahl auf. ${g.w('Clear filters')} entfernt alles auf einmal.</p>
<p>Unter der Liste lässt sich wählen, ob eine Seite 5, 10, 50 oder 100 Artikel hat.</p>

${g.part(null, 'Einen Artikel öffnen')}
<p>Auf eine Zeile klicken. Der Artikel öffnet sich neben der Liste, auf dem Handy anstelle der Liste. Dort lässt er sich ${g.see('checkout', 'ausleihen und zurückgeben')} oder ${g.see('consumables', 'verbrauchen')}.</p>
<ul>
    <li>${g.w('Show wide')} gibt dem Artikel mehr Platz, ${g.w('Show beside the list')} holt die Liste zurück.</li>
    <li>${g.w('Back to the list')} führt vom breiten Artikel zurück, ebenso auf dem Handy.</li>
    <li>Ist etwas eingetippt und noch nicht gebucht, fragt die App vor dem Öffnen eines anderen Artikels. ${g.w('Keep editing')} behält die Eingaben, ${g.w('Discard')} löscht sie.</li>
</ul>

${g.part(null, 'Hinzufügen, ändern und löschen')}
<p>Diese Schaltflächen gibt es nur für Administratoren und Manager.</p>
<ul>
    <li>${g.w('Add Item')} oben rechts öffnet das Formular für einen ${g.see('adding-items', 'neuen Artikel')}.</li>
    <li>${g.w('Import')} daneben liest viele Artikel ${g.see('csv', 'aus einer CSV-Datei')} ein.</li>
    <li>${g.w('Edit')} und ${g.w('Delete')} stehen oben im geöffneten Artikel.</li>
</ul>
${g.warn('Ein gelöschter Artikel ist endgültig weg. Artikel mit ausgeliehenen oder eingebauten Stücken oder Stücken in Prüfung lassen sich nicht löschen, ebenso wenig ein ausgeliehenes Kit.')}

${g.part(null, 'Mit der Tastatur')}
<p>Die Tasten gelten in der Übersicht und im Inventar. Die Leiste am unteren Rand zeigt, welche Tasten gerade gehen. Dort lassen sie sich auch anklicken.</p>
${g.table(['Taste', 'Was sie tut'], [
    [html`<kbd>↑</kbd> <kbd>↓</kbd>`, 'Zum nächsten oder vorigen Artikel gehen'],
    [html`<kbd>Enter</kbd>`, 'Den Artikel öffnen, danach breit anzeigen. In einem Formular bucht die Taste'],
    [html`<kbd>F2</kbd>`, 'Zum Formular für das Ausleihen oder Verbrauchen gehen'],
    [html`<kbd>F4</kbd>`, 'Zur Rückgabe gehen, bei Verbrauchsartikeln zum Auffüllen (Administratoren und Manager)'],
    [html`<kbd>F8</kbd>`, 'Einen Artikel hinzufügen (Administratoren und Manager). Text aus dem Feld ganz oben wird übernommen'],
    [html`<kbd>Esc</kbd>`, 'Zurück zur Liste gehen'],
])}
<p>F2 und F4 buchen nichts. Nur der Cursor springt an die richtige Stelle.</p>`,
    },
    search: {
        title: 'Volltextsuche',
        body: (g) => html`
<p>Die Volltextsuche findet einen Artikel auch dann, wenn nur Teile seines Namens bekannt sind. Am Anfang ist sie eingeschaltet. Ein Administrator kann sie ausschalten.</p>

${g.part(null, 'So wird gesucht')}
<ul>
    <li><strong>Mehrere Wörter in beliebiger Reihenfolge:</strong> <em>blau kabel</em> findet „Kabel blau“.</li>
    <li><strong>Teile von Wörtern:</strong> <em>schrauber</em> findet „Akkuschrauber“.</li>
    <li><strong>Ohne Umlaute und Akzente:</strong> <em>schlussel</em> findet „Schlüssel“.</li>
    <li><strong>Mit Tippfehler:</strong> Passt nichts, erscheinen Artikel mit ähnlichen Wörtern.</li>
</ul>
<p>Der beste Treffer steht oben.</p>

${g.part(null, 'Was durchsucht wird')}
<p>Name, SKU, Lagerort, Beschreibung, Kategorie und Schlagwörter werden immer durchsucht. Den Rest stellt ein Administrator unter ${g.path('Settings', 'Modules', 'Full-text search', 'Configure')} ein:</p>
${g.table(['Schalter', 'Was er durchsucht', 'Am Anfang'], [
    [g.w('Product data'), html`Hersteller, Name und Beschreibung aus den ${g.see('product-lookup', 'nachgeschlagenen Produktdaten')}`, 'an'],
    [g.w('Hazardous materials'), html`Chemische Bezeichnung und CAS-Nummer aus den ${g.see('safety-data-sheets', 'Sicherheitsdaten')}`, 'an'],
    [g.w('Serial numbers'), html`${g.see('serial-numbers', 'Nummern einzelner Stücke')}`, 'an'],
    [g.w('Current checkouts'), 'Wer den Artikel jetzt hat, Auftragsnummer und Notiz', 'an'],
    [g.w('Closed checkouts'), 'Dasselbe für Zurückgegebenes und Abgeschriebenes', 'aus'],
    [g.w('Activity log'), 'Einträge im Protokoll, für alle, die Berichte öffnen dürfen', 'aus'],
    [g.w('Similar words when nothing is found'), 'Artikel mit ähnlichen Wörtern, falls etwas falsch getippt ist', 'an'],
])}
<p>Die Schalter ${g.w('Product data')} und ${g.w('Hazardous materials')} gibt es nur, solange ihr Modul eingeschaltet ist.</p>
<p>Treffer aus abgeschlossenen Ausleihen und aus dem Protokoll stehen in eigenen Gruppen unter den Artikeln.</p>

${g.part(null, 'Wo sie gilt')}
<p>Die Volltextsuche gilt im Feld ganz oben auf jeder Seite, im Inventar, im Scan-Fenster unter ${g.w('Name')} und am ${g.see('terminal', g.w('Terminal'))}. Ein gescannter Code wird immer als Ganzes verglichen. Ist das Modul ausgeschaltet, muss der Text genau so im Artikel stehen, in derselben Reihenfolge und mit Umlauten.</p>`,
    },
    'status-badges': {
        title: 'Status',
        body: (g) => html`
<p>Im Inventar zeigt ein Symbol mit einem Wort, worauf zu achten ist. Bei einem Artikel ohne Status ist alles in Ordnung.</p>
${g.table(['Anzeige', 'Bedeutung'], [
    [g.w('Expired'), 'Das Ablaufdatum ist vorbei'],
    [g.w('Low Stock'), 'Die verfügbare Menge hat die Mindestmenge erreicht oder unterschritten'],
    [g.w('Incomplete'), 'Es fehlen Teile, deshalb ist kein vollständiges Kit verfügbar'],
    [g.w('Lost'), 'Mindestens ein Stück ist als verloren gemeldet'],
    [g.w('Expiring soon'), 'Der Artikel läuft in den nächsten 30 Tagen ab'],
    [g.w('In check'), html`Mindestens ein Stück ist an ${g.see('check-places', 'einem Prüfplatz')}`],
    [g.w('Prepared'), html`Mindestens ein Stück ist ${g.see('prepared-orders', 'in einer Bereitstellung')} bereitgelegt`],
    [g.w('Out for maintenance'), html`Mindestens ein Stück ist gerade ${g.see('maintenance', 'in Wartung')}`],
    [g.w('Checked Out'), 'Mindestens ein Stück ist ausgeliehen'],
])}
<p>Die Tabelle beginnt mit dem dringendsten Status. Eine Zeile zeigt höchstens zwei davon. Bei mehr steht dort eine Zahl wie <strong>+1</strong>. Mit der Maus darauf zeigen, um alle zu lesen.</p>
<p>Um die dringendsten Artikel zuerst zu sehen, unter ${g.w('Sort by')} den Eintrag ${g.w('Status')} wählen.</p>`,
    },
};
