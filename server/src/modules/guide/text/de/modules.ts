// The user guide in German, chapter "Modules and lookups" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const modules: ChapterText<'modules'> = {
    title: 'Module und Nachschlagen',
    modules: {
        title: 'Module',
        body: (g) => html`
<p>Module sind Teile der App, die sich ein- und ausschalten lassen. Was ein Team nicht braucht, stört so nicht. Nur Administratoren können sie ein- und ausschalten.</p>
${g.steps([
    html`${g.path('Settings', 'Modules')} öffnen.`,
    'Auf den Schalter des Moduls klicken. Er wirkt sofort.',
    html`Manche Module haben eigene Einstellungen. Dafür neben dem Schalter auf ${g.w('Configure')} (das Zahnrad) klicken. Die Schaltfläche gibt es, solange das Modul eingeschaltet ist.`,
])}
${g.note('Wird ein Modul ausgeschaltet, verschwinden seine Schaltflächen und Seiten. Gespeicherte Daten werden nicht gelöscht. Nach dem Einschalten ist alles wieder da.')}
${g.table(['Modul', 'Wofür es da ist', 'Am Anfang eingeschaltet'], [
    [g.see('safety-data-sheets', g.w('Safety Data Sheets')), 'Gefahrenhinweise zu Chemikalien', g.no],
    [g.see('cost-valuation', g.w('Cost & Valuation')), 'Preise der Artikel und Wert des ganzen Bestands', g.no],
    [g.see('forecasting', g.w('Consumption Forecasting')), 'Wann Verbrauchsartikel leer sind', g.no],
    [g.see('webhooks', g.w('Webhooks & Integrations')), 'Nachrichten an andere Systeme, wenn etwas passiert', g.no],
    [g.see('public-api', g.w('Public API')), 'Andere Systeme lesen den Bestand und buchen Verbrauch', g.no],
    [g.see('kits', g.w('Kits & Bundles')), 'Mehrere Artikel zusammen ausleihen', g.no],
    [g.see('installed-parts', g.w('Installed Parts')), 'Arbeitsspeicher, Festplatten und andere Teile in Geräten', g.no],
    [g.see('seals', g.w('Seals')), 'Siegel mit Nummer an Koffern und Servern und bei der Rückgabe die Frage, ob sie heil sind', g.no],
    [g.see('scan-tasks', g.w('Scan Views')), 'Eine Ansicht für jede Aufgabe beim Scannen, zum Beispiel das Ausleihen, das Zurückgeben oder Teile in einem Gerät', g.no],
    [g.see('prepared-orders', g.w('Prepared Orders')), 'Artikel, die vor der Übergabe für einen Kunden bereitgelegt sind', g.no],
    [g.see('contracts', g.w('Contracts')), 'Was mit Kunden vereinbart ist, etwa Wartung oder Softwareupdates', g.no],
    [g.see('software', g.w('Software')), 'Welche Software und Lizenzen auf welchem Gerät sind, mit Ende, Plätzen und Schlüsseln', g.no],
    [g.see('job-numbers', g.w('Job Numbers')), 'Für welchen Auftrag etwas ausgeliehen oder verbraucht wurde', g.no],
    [g.see('number-templates', g.w('Number Templates')), 'Nummern für Kunden und Artikel, die von selbst weiterzählen', g.no],
    [g.see('additional-number', g.w('Additional Number')), 'Eine weitere Nummer für ein Stück mit Seriennummer, zum Beispiel die der Buchhaltung', g.no],
    [g.see('maintenance', g.w('Maintenance')), 'Wann ein Artikel zur Wartung muss und was gerade dort ist', g.no],
    [g.see('password-reset', g.w('Email Delivery')), 'E-Mails zum Zurücksetzen des Passworts und zum Bestand', g.no],
    [g.see('product-lookup', g.w('Online Product Lookup')), 'Namen und Bilder von Produkten aus dem Internet', g.yes],
    [g.see('reports', g.w('Reports')), 'Listen zum Filtern, Drucken und Speichern', g.yes],
    [g.see('labels', g.w('Labels')), 'Etiketten mit Barcode oder QR-Code. Braucht die Berichte', g.yes],
    [g.see('search', g.w('Full-text search')), 'Findet mehr: mehrere Wörter in beliebiger Reihenfolge und trotz Tippfehlern', g.yes],
    [g.see('audit-history', g.w('Audit History')), 'Wer wann was geändert hat, mit dem alten und dem neuen Wert', g.yes],
])}`,
    },
    'product-lookup': {
        title: 'Produkte nachschlagen',
        body: (g) => html`
<p>Die App kann den Barcode eines Produkts im Internet nachschlagen. Das erspart das Eintippen des Namens und bringt oft ein Bild mit. Administratoren und Manager können Produkte nachschlagen. Der Server braucht dafür Zugang zum Internet.</p>
${g.table(['Quelle', 'Was sie kennt'], [
    ['Open Library', 'Bücher, über die ISBN auf der Rückseite'],
    ['UPC Item DB', 'Produkte aus dem Handel'],
    ['Open Food Facts', 'Lebensmittel und Getränke'],
])}

${g.part(null, 'Einen neuen Artikel anlegen')}
${g.steps([
    html`${g.w('Inventory')} öffnen und auf ${g.w('Add Item')} klicken.`,
    html`Den Barcode in ${g.w('SKU / Barcode')} scannen oder eintippen.`,
    html`Auf ${g.w('Lookup Product')} klicken. Ein Fenster zeigt, was gefunden wurde.`,
    html`Beim richtigen Produkt auf ${g.w('Use This')} klicken. Der Name wird eingetragen, und es erscheint ${g.w('Product matched')}.`,
    'Den Rest ausfüllen und speichern.',
])}
<p>Der neue Artikel bekommt auch das Bild und die Angaben des Produkts. Das kurze Formular im Scan-Fenster übernimmt sie ebenfalls, wenn der Name noch leer ist.</p>

${g.part(null, 'Einem Artikel Bild und Angaben geben')}
${g.steps([
    html`Den Artikel öffnen und auf ${g.w('Edit')} (den Stift) klicken.`,
    html`Auf dem Reiter ${g.w('Details')} auf die Lupe neben ${g.w('SKU / Barcode')} klicken.`,
    html`Beim richtigen Produkt auf ${g.w('Use This')} klicken. Es erscheint ${g.w('Product matched')}. Der Name des Artikels wird durch den Namen des Produkts ersetzt und lässt sich wieder ändern.`,
    html`Auf ${g.w('Save')} klicken.`,
])}
<p>Der geöffnete Artikel zeigt dann das Bild. ${g.w('Product Details')} zeigt Marke, Kategorie und Beschreibung. Das Bild gibt es nur, wenn das Produkt eines hat. Die Angaben gibt es, sobald eine der drei bekannt ist.</p>

${g.part(null, 'Die gespeicherten Produkte verwalten')}
<p>Die App behält jedes gefundene Produkt. Derselbe Barcode wird danach ohne Internet beantwortet. Administratoren und Manager sehen die gespeicherten Produkte auf der Seite ${g.w('Inventory')} unter ${g.w('Metadata')}.</p>
<ul>
    <li>${g.w('Refresh from source')} (der runde Pfeil) fragt noch einmal im Internet nach.</li>
    <li>${g.w('Delete')} (der Papierkorb) braucht einen zweiten Klick auf ${g.w('Confirm')}. Das Produkt verschwindet dann bei allen Artikeln, die es verwenden. Die Artikel selbst bleiben.</li>
</ul>

${g.part('product-lookup-off', 'Das Nachschlagen ausschalten')}
<p>Beim Nachschlagen geht der Barcode an die Quellen oben. Ein Administrator kann das unter ${g.path('Settings', 'Modules', 'Online Product Lookup')} ausschalten:</p>
<ul>
    <li><strong>Alle Quellen:</strong> Das Modul ausschalten. Die Schaltflächen zum Nachschlagen, die Produktbilder und die Angaben zum Produkt verschwinden. Gelöscht wird nichts.</li>
    <li><strong>Nur einzelne Quellen:</strong> Auf ${g.w('Configure')} (das Zahnrad) klicken, die Quelle ausschalten und auf ${g.w('Save')} klicken. Die Schaltflächen bleiben.</li>
</ul>
<p>Das Nachschlagen von ${g.see('safety-data-sheets', 'Sicherheitsdaten')} hat einen eigenen Schalter.</p>
<p>Kennt eine Quelle einen Barcode nicht, fragt die App sie einen Tag lang nicht wieder. ${g.w('Clear saved lookups')} auf derselben Seite hebt das sofort auf. Dabei werden auch die gemerkten Antworten zu Sicherheitsdaten gelöscht. Gespeicherte Produkte und die Sicherheitsdaten der Artikel bleiben.</p>`,
    },
    'safety-data-sheets': {
        title: 'Sicherheitsdatenblätter',
        body: (g) => html`
<p>Bei Chemikalien kann die App Gefahrensymbole und Sicherheitshinweise am Artikel zeigen. Die Daten kommen von PubChem, einer kostenlosen Datenbank der Gesundheitsbehörde NIH in den USA. Der Server braucht dafür Zugang zum Internet. Administratoren und Manager tragen die Daten ein, lesen können sie alle.</p>

${g.part(null, 'Sicherheitsdaten eintragen')}
${g.steps([
    html`Den Artikel öffnen, auf ${g.w('Edit')} (den Stift) klicken und den Reiter ${g.w('Safety')} wählen. Bei einem neuen Artikel steht das Feld unter ${g.w('More details')}.`,
    html`Den Namen der Chemikalie eingeben, zum Beispiel „sodium hypochlorite“ und nicht „Bleiche“. Markennamen kennt PubChem nicht. Mit englischen Namen wird am meisten gefunden.`,
    html`Auf ${g.w('Look up SDS')} klicken.`,
    'Passt nichts genau, bietet die App ähnliche Namen an. Den richtigen anklicken.',
])}
<p>Im Fenster zum Bearbeiten werden die Daten sofort gespeichert und ersetzen die früheren. Wird nichts gefunden, bleiben die früheren Daten. Bei einem neuen Artikel werden sie mit dem Artikel gespeichert.</p>

${g.part(null, 'Sicherheitsdaten lesen')}
<p>Die Gefahrensymbole stehen im Inventar neben dem Namen und auch im Scan-Fenster. Im geöffneten Artikel stehen sie über dem Bestand und auf dem Reiter ${g.w('Safety')}. Dort zeigt ${g.w('View SDS Info')} alles: Gefahren, Schutzmaßnahmen, die ${g.w('CAS number')} und einen Link zu PubChem.</p>
${g.warn('Die App zeigt, was bei PubChem zu der Chemikalie steht. Das ersetzt nicht das Sicherheitsdatenblatt des Herstellers.')}

${g.part(null, 'Alle Sicherheitsdaten verwalten')}
<p>Administratoren öffnen ${g.path('Settings', 'Modules', 'Safety Data Sheets')} und klicken auf ${g.w('Configure')} (das Zahnrad). Die Tabelle dort zeigt alle Artikel mit Sicherheitsdaten. ${g.w('Delete')} (der Papierkorb) entfernt die Daten vom Artikel.</p>
<p>Um neue Anfragen zu stoppen, auf derselben Seite PubChem ausschalten und auf ${g.w('Save')} klicken. Die gespeicherten Daten bleiben.</p>`,
    },
};
