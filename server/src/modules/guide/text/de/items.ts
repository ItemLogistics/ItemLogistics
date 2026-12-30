// The user guide in German, chapter "Items" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const items: ChapterText<'items'> = {
    title: 'Artikel',
    'item-types': {
        title: 'Artikelarten',
        body: (g) => html`
<p>Jeder Artikel hat eine Art. Danach richtet sich, ob er zurückkommt oder verbraucht wird.</p>
${g.table(['Art', 'Wofür', 'Schaltflächen'], [
    [g.w('Reusable'), 'Dinge, die ausgeliehen werden und zurückkommen, etwa Laptops, Werkzeuge und Schlüssel', html`${g.w('Check Out')}, ${g.w('Check In')}, ${g.w('Mark Lost')}`],
    [g.w('Consumable'), 'Material, das verbraucht wird, etwa Batterien, Kabelbinder und Putzmittel', html`${g.w('Consume stock')}, ${g.w('Refill')}`],
])}
<p>Bei einem Mehrwegartikel steht unter ${g.w('Available')}, was gerade ausgeliehen werden kann. Stücke, die ausgeliehen, ${g.see('check-places', 'in Prüfung')}, verloren, ${g.see('maintenance', 'in Wartung')} oder ${g.see('installed-parts', 'in ein Gerät eingebaut')} sind, zählen nicht mit. Ein Verbrauchsartikel hat nur eine Zahl, ${g.w('In Stock')}.</p>
<p>Die dritte Art ist das ${g.w('Kit')}. Es fasst mehrere Artikel zusammen, die dann in einem Schritt ausgeliehen werden. Es steht zur Wahl, solange das Modul ${g.w('Kits & Bundles')} eingeschaltet ist, siehe ${g.see('kits')}.</p>

${g.part('changing-type', 'Die Artikelart ändern')}
<p>Administratoren und Manager können aus einem Mehrwegartikel einen Verbrauchsartikel machen und umgekehrt.</p>
${g.steps([
    html`Den Artikel öffnen und auf ${g.w('Edit')} klicken.`,
    html`Auf die Schaltfläche unter der Art klicken, zum Beispiel ${g.w('Convert to {0}', 'Verbrauch')}.`,
    html`Die Schaltfläche fragt jetzt ${g.w('Confirm convert to {0}?', 'Verbrauch')} Innerhalb von vier Sekunden noch einmal darauf klicken.`,
])}
<p>Ein Mehrwegartikel lässt sich nur ändern, wenn alle Stücke zurück sind. Keines darf ausgeliehen, in Prüfung, verloren, in Wartung oder in ein Gerät eingebaut sein. Vorher auch ${g.see('serial-numbers', 'die Seriennummern entfernen')}. Die Art eines Kits lässt sich nicht ändern.</p>
${g.note('Die Menge bleibt, wie sie ist. Die Änderung steht im Protokoll.')}`,
    },
    'adding-items': {
        title: 'Artikel hinzufügen',
        body: (g) => html`
<p>Administratoren und Manager legen neue Artikel auf der Seite ${g.w('Inventory')} an.</p>
${g.steps([
    html`Auf ${g.w('Add Item')} klicken oder <kbd>F8</kbd> drücken.`,
    html`Das Feld ${g.w('Name')} ausfüllen und die ${g.w('Item Type')} wählen. Zuerst ist ${g.w('Consumable')} gewählt.`,
    html`Den Code unter ${g.w('SKU / Barcode')} scannen oder eintippen, falls der Artikel einen hat.`,
    html`Unter ${g.w('In Stock')} eintragen, wie viele da sind. Bei einem Mehrwegartikel heißt das Feld ${g.w('Total Quantity')}.`,
    html`Bei Bedarf ${g.w('Minimum Quantity')}, ${g.w('Location')} und ${g.w('Category')} ausfüllen.`,
    html`Für die übrigen Felder auf ${g.w('More details')} klicken.`,
    html`Unten auf ${g.w('Add Item')} klicken.`,
])}
<p>Pflicht sind nur der Name, die Art und die Menge. Die Menge ist eine ganze Zahl. Ein Kit hat keine eigene Menge, dort fehlt das Feld.</p>
${g.table(['Feld', 'Wofür'], [
    [g.w('SKU / Barcode'), html`Der Code auf dem Artikel. Beim Scannen findet die App damit den Artikel. Die Kamera-Schaltfläche liest ihn mit der Kamera, ${g.w('Lookup Product')} ${g.see('product-lookup', 'sucht das Produkt')} im Internet.`],
    [g.w('Minimum Quantity'), html`Ist nur noch so viel oder weniger da, steht am Artikel ${g.w('Low Stock')}. Bei 0 gibt es keine Warnung.`],
    [g.w('Location'), html`Der feste Platz des Artikels. Ein neuer Name legt den Lagerort an, siehe ${g.see('locations')}.`],
    [g.w('Category'), html`Die Gruppe des Artikels, siehe ${g.see('categories')}. Die Plus-Schaltfläche legt eine neue an.`],
    [g.w('Expiry Date'), html`Nur für Verbrauchsartikel, siehe ${g.see('expiry-dates')}.`],
    [g.w('Tags'), html`Kurze Begriffe zum Wiederfinden, siehe ${g.see('tags')}.`],
    [g.w('Scan Warning'), 'Ein Hinweis, der bei jedem Scan des Artikels erscheint, zum Beispiel „Handschuhe tragen“.'],
    [g.w('Description'), 'Alles, was sonst noch wichtig ist. Der Text steht in den Details des Artikels.'],
    [g.w('Safety Data Sheet'), html`Für Gefahrstoffe, solange das Modul eingeschaltet ist, siehe ${g.see('safety-data-sheets')}.`],
    [g.w('Location required'), html`Der Artikel lässt sich nicht ohne Lagerort speichern, siehe ${g.see('locations')}.`],
])}
<p>Einiges kommt erst nach dem Speichern über ${g.w('Edit')} dazu: ${g.see('serial-numbers', 'die Seriennummern')} der Stücke, die Artikel eines Kits, ${g.see('cost-valuation', 'der Preis')} und ${g.see('maintenance', 'der Wartungsplan')}.</p>
${g.note(html`Viele Artikel auf einmal kommen schneller mit ${g.see('csv', 'einer CSV-Datei')} in die App.`)}`,
    },
    'editing-items': {
        title: 'Artikel bearbeiten',
        body: (g) => html`
<p>Ein Klick auf einen Artikel in der Liste zeigt alles über ihn. Er öffnet sich neben der Liste. Auf einem kleinen Bildschirm erscheint er anstelle der Liste, und ${g.w('Back to the list')} führt zurück.</p>
<p>Oben stehen das Bild, die Art, der Lagerort, die Kategorie, die SKU und die Schlagwörter. Darunter stehen die Zahlen, soweit sie zutreffen: ${g.w('Total')}, ${g.w('Available')}, ${g.w('Checked Out')}, ${g.w('In check')}, ${g.w('Installed')}, ${g.w('In maintenance')}, ${g.w('Lost')} und ${g.w('Min Qty')}. Ein Verbrauchsartikel zeigt ${g.w('In Stock')} und ${g.w('Min Qty')}.</p>

${g.part(null, 'Einen Artikel ändern')}
<p>Administratoren und Manager können einen Artikel ändern.</p>
${g.steps([
    html`Den Artikel öffnen und auf ${g.w('Edit')} klicken.`,
    'Die Felder ändern. Es gibt dafür mehrere Reiter.',
    html`Auf ${g.w('Save')} klicken.`,
])}
${g.table(['Reiter', 'Was dort steht'], [
    [g.w('General'), 'Name, Menge, Mindestmenge, Seriennummern, Lagerort und Kategorie. Bei einem Kit auch seine Artikel'],
    [g.w('Details'), 'SKU, Ablaufdatum, Schlagwörter, Scan-Hinweis und Beschreibung'],
    [g.w('Safety'), g.see('safety-data-sheets', 'Das Sicherheitsdatenblatt')],
    [g.w('Cost'), html`Der ${g.see('cost-valuation', 'Preis')}, mit der eigenen Schaltfläche ${g.w('Save Cost')}`],
    [g.w('Maintenance'), html`Der ${g.see('maintenance', 'Wartungsplan')} eines Mehrwegartikels, mit der eigenen Schaltfläche ${g.w('Save Schedule')}`],
])}
<p>Die letzten drei Reiter gehören zu Modulen und sind nur da, solange das Modul eingeschaltet ist.</p>
<p>Die Menge eines Mehrwegartikels kann nicht kleiner werden als das, was ausgeliehen, in Prüfung, verloren, in Wartung und in ein Gerät eingebaut ist. Bucht jemand den Artikel, während er bearbeitet wird, zeigt die App die neue Menge. Dann die Menge prüfen und noch einmal speichern.</p>

${g.part(null, 'Einen Artikel löschen')}
<p>Administratoren und Manager löschen einen Artikel auf der Seite ${g.w('Inventory')}: ihn öffnen, oben auf den Papierkorb klicken und mit ${g.w('Delete')} bestätigen. Das geht nicht, solange Stücke ausgeliehen, in Prüfung oder in ein Gerät eingebaut sind. Ein Kit darf nicht ausgeliehen sein.</p>
${g.warn('Das Löschen lässt sich nicht rückgängig machen. Auch der Ausleihverlauf des Artikels wird gelöscht.')}`,
    },
    'expiry-dates': {
        title: 'Ablaufdaten',
        body: (g) => html`
<p>Ein Verbrauchsartikel kann ein Ablaufdatum haben, damit er rechtzeitig verbraucht wird.</p>

${g.part(null, 'Das Datum eintragen')}
<p>Administratoren und Manager tragen es unter ${g.w('Expiry Date')} ein. Bei einem neuen Artikel steht das Feld unter ${g.w('More details')}. Bei einem vorhandenen steht es unter ${g.w('Edit')} auf dem Reiter ${g.w('Details')}. Läuft der Artikel nicht ab, bleibt das Feld leer.</p>

${g.part(null, 'Finden, was abläuft')}
<ul>
    <li><strong>In der Liste:</strong> Ab 30 Tagen vor dem Datum steht am Artikel ${g.w('Expiring soon')}, danach ${g.w('Expired')}. ${g.w('Expired or expiring soon')} über der Liste zeigt nur diese Artikel.</li>
    <li><strong>Im Artikel:</strong> Das Datum selbst steht auf dem Reiter ${g.w('Details')}.</li>
    <li><strong>Im Bericht</strong> ${g.path('Reports', 'Expiry')}: Eine Liste heißt ${g.w('Expired')}, die andere ${g.w('Expiring within 90 days')}. Die Spalte ${g.w('Days Left')} ist ab 30 Tagen gelb und ab 7 Tagen rot.</li>
</ul>`,
    },
    'serial-numbers': {
        title: 'Seriennummern',
        body: (g) => html`
<p>Mit Seriennummern unterscheidet die App die Stücke eines Mehrwegartikels, zum Beispiel zehn gleiche Funkgeräte. Dann ist bekannt, wo jedes Stück ist, wer es hat und wer es vorher hatte. In Listen steht vor einer Seriennummer <strong>S/N</strong>.</p>
<p>Ein Artikel kann Stücke mit und ohne Seriennummer haben. Administratoren und Manager tragen die Nummern ein und ändern sie.</p>

${g.part(null, 'Seriennummern eintragen')}
${g.steps([
    html`Den Artikel öffnen und auf ${g.w('Edit')} klicken.`,
    html`In das Feld ${g.w('Serial numbers')} unter der Menge klicken.`,
    html`Eine Nummer nach der anderen scannen. Oder eine Nummer eintippen und <kbd>Enter</kbd> drücken. Jede Nummer wird sofort gespeichert.`,
])}
<p>Manchmal stellt die App eine Frage. Weitere Scans warten, bis sie beantwortet ist:</p>
<ul>
    <li><strong>Mehr Nummern als Stücke:</strong> ${g.w('Raise the quantity')} fügt ein Stück hinzu, ${g.w('Do not add')} lässt die Nummer weg. Nach dem Erhöhen fragt die App nicht mehr, bis das Fenster geschlossen wird.</li>
    <li><strong>Der Code des Produkts</strong> (EAN oder UPC): Er ist auf jedem Stück gleich und selten die Seriennummer. ${g.w('Add anyway')} nimmt ihn dennoch als Seriennummer.</li>
</ul>
<p>Sind Stücke ohne Nummer unterwegs, erscheinen unter der neuen Nummer Schaltflächen. Das Scannen kann weitergehen. Wählen, welches Stück es ist, zum Beispiel ${g.w('This is the one from {0}', 'Anna Berger')}, ${g.w('It was in check at {0}', 'Werkbank')} oder ${g.w('It was on the shelf')}.</p>
<p>Eine Nummer, die nicht übernommen werden kann, bleibt mit dem Grund unter dem Feld stehen.</p>
<p>${g.w('Print labels')} über den Nummern öffnet den ${g.see('labels', g.w('Barcode Sheet'))} für alle Stücke des Artikels. Die Schaltfläche ist da, solange die Module ${g.w('Reports')} und ${g.w('Labels')} eingeschaltet sind. Neue Artikel können ihre Nummern auch in ${g.see('csv', 'einer CSV-Datei')} mitbringen.</p>

${g.part(null, 'Eine Nummer korrigieren oder entfernen')}
<p>Der Stift neben einer Nummer korrigiert sie. Der Verlauf des Stücks bleibt. Das Kreuz entfernt die Nummer, solange das Stück auf Lager ist, und fragt, was mit ihm geschehen ist:</p>
<ul>
    <li>${g.w('Piece is gone (quantity -1)')} senkt die Menge um eins. Das berichtigt einen Fehler, zum Beispiel ein Stück, das es nie gab. Ein echtes Stück, das ausscheidet, wird ${g.see('broken-pieces', 'abgeschrieben')}.</li>
    <li>${g.w('Only remove the number')} behält die Menge. Das Stück hat dann keine Nummer.</li>
</ul>
<p>Wird dieselbe Nummer später wieder eingetragen, ist das Stück mit seinem Verlauf zurück.</p>

${g.part(null, 'Mit einem einzelnen Stück arbeiten')}
<p>Statt der SKU die Seriennummer scannen. Das geht im Feld oben, im Scan-Fenster, am ${g.see('terminal', g.w('Terminal'))} und unter ${g.see('scan-several')}. Die Karte des Stücks zeigt, wo es ist, wer es hat und seinen ${g.w('Checkout History')}. Dort lässt es sich ausleihen und zurückgeben. Nach der Seriennummer ein Etikett scannen und auf die Schaltfläche klicken: So bekommt das Stück einen ${g.see('location-labels', 'eigenen Lagerort')} oder kommt ${g.see('check-places', 'in Prüfung')}. Administratoren und Manager können es auch als verloren oder gefunden melden.</p>
<p>Im geöffneten Artikel stehen alle Seriennummern mit ihrem Status. ${g.w('Check Out')} neben einem freien Stück übernimmt es in das Formular.</p>
<p>Hat jedes Stück auf Lager eine Nummer, reicht die SKU zum Ausleihen nicht. Dann die Seriennummer scannen oder aus der Liste wählen.</p>
<p>Wurde ein Stück ohne Nummer verloren, können Administratoren und Manager später angeben, welches es war. Den Artikel öffnen, das Stück unter ${g.w('Which piece is it?')} wählen und auf ${g.w('Save')} klicken. Bleibt das offen, fragt die App beim Abschreiben danach.</p>`,
    },
    conditions: {
        title: 'Zustände',
        body: (g) => html`
<p>Ein Zustand sagt über ein einzelnes Stück, was sein Status nicht sagt, zum Beispiel „Defekt“ oder „Testgerät“. Den Status setzt die App von selbst: ${g.w('Checked Out')}, ${g.w('In check')} und so weiter. Ein Zustand ist ein eigener Status mit frei gewählten Wörtern, und er ändert sich nur, wenn ihn jemand ändert.</p>
<p>Ein Zustand ist ein Hinweis. Er verhindert keine Ausleihe. Darüber entscheidet, wo das Stück ist: Ein Stück, das niemand mitnehmen soll, gehört an ${g.see('check-places', 'einen Prüfplatz')}.</p>
<p>Nur Stücke mit ${g.see('serial-numbers', 'einer Seriennummer')} können einen Zustand haben, jedes einen. Für Stücke ohne Nummer gibt es den Prüfplatz.</p>

${g.part(null, 'Die Liste anlegen')}
<p>Am Anfang gibt es keine Zustände, und die App zeigt nichts davon. Administratoren und Manager pflegen die Liste:</p>
${g.steps([
    html`${g.path('Settings', 'Conditions')} öffnen.`,
    html`Auf ${g.w('Add Condition')} klicken und einen Namen eintragen.`,
    html`Bei Bedarf eine Farbe wählen, zum Beispiel Rot für „Defekt“. Bei ${g.w('Automatic, from the name')} vergibt die App die Farbe.`,
    html`Haben die Stücke mit diesem Zustand einen eigenen Lagerort, ihn unter ${g.w('Standard location')} wählen. Das Feld kann leer bleiben.`,
])}
<p>In der Zeile eines Zustands ändert der Stift den Namen, auch bei jedem Stück, das ihn hat, die Farbe und den Standard-Lagerort. Der Papierkorb löscht ihn. Die App sagt vorher, wie viele Stücke ihn haben, auch entfernte und abgeschriebene. Diese Stücke haben danach keinen Zustand, und sonst ändert sich an ihnen nichts.</p>

${g.part(null, 'Den Zustand eines Stücks setzen')}
<p>Das machen Administratoren, Manager und Mitarbeiter im Scan-Fenster, am ${g.see('terminal', g.w('Terminal'))} oder im geöffneten Artikel:</p>
${g.steps([
    'Die Seriennummer scannen oder das Stück in der Liste des geöffneten Artikels suchen.',
    html`Auf ${g.w('Set condition')} oder ${g.w('Change condition')} klicken. In der Liste ist es die Schaltfläche mit dem Pflaster.`,
    html`Den Zustand wählen. ${g.w('No condition')} entfernt ihn.`,
])}
<p>Dabei ist egal, wo das Stück ist: auf Lager, ausgeliehen, in Prüfung, eingebaut oder verloren. Es behält seinen Zustand, wenn es ausgeliehen, zurückgegeben, umgelagert oder aus der Prüfung freigegeben wird. Das Protokoll zeigt den alten und den neuen Zustand.</p>

${g.part(null, 'Das Stück am Standard-Lagerort ablegen')}
<p>Hat der Zustand einen Standard-Lagerort und ist das Stück noch nicht dort, hat seine Karte im Scan-Fenster und am Terminal die Schaltfläche ${g.w('Put at {0}', 'Reparaturregal')}. Im geöffneten Artikel erscheint sie, nachdem ein Zustand gewählt wurde. Die zweite Zeile der Schaltfläche sagt, was geschieht:</p>
<ul>
    <li><strong>${g.see('check-places', 'Ein Prüfplatz')}</strong> nimmt das Stück in Prüfung. Hat es jemand ausgeliehen, endet die Ausleihe.</li>
    <li><strong>Jeder andere Lagerort</strong> wird der feste Platz dieses Stücks. Hat es jemand ausgeliehen, kommt es zurück.</li>
</ul>
<p>Es ist nur ein Angebot: Soll das Stück an einen anderen Ort, dessen Etikett scannen. Nach dem Scan eines Regal-Etiketts ändert ${g.w('Move to {0}', 'Reparaturregal')} nur den festen Platz. Ein ausgeliehenes Stück bleibt dann ausgeliehen. Ist nicht sicher, wo das Stück war, fragt die App zuerst. Für eingebaute und verlorene Stücke gibt es die Schaltfläche nicht.</p>
<p>Ein Stück, das am Standard-Lagerort seines Zustands in Prüfung ist, ist dort, wo es hingehört. In der Übersicht steht es dann nicht unter ${g.w('In check')}. Eine Zeile dort sagt, wie viele es sind.</p>
<p>Ein neuer Name des Lagerorts ändert daran nichts. Wird er mit einem anderen zusammengelegt, gilt dieser. Wird er gelöscht, hat der Zustand keinen Standard-Lagerort mehr.</p>

${g.part(null, 'Die Stücke finden')}
<p>Wer eine Seriennummer sieht, sieht daneben auch den Zustand: auf der Karte des Stücks, im geöffneten Artikel, bei einem Lagerort und unter ${g.see('scan-several')}. Die Suche findet ein Stück nicht über seinen Zustand. Dafür gibt es diese Listen:</p>
<ul>
    <li><strong>Im Inventar</strong> zeigt ${g.w('With a condition')} über der Liste die Artikel, die so ein Stück haben.</li>
    <li><strong>Im Bericht</strong> ${g.path('Reports', 'Serial numbers')} unter ${g.w('Condition')} wählen, welche Stücke die Liste zeigt, und auf ${g.w('Apply')} klicken. ${g.w('Print')} und ${g.w('Export CSV')} geben dieselben Stücke aus.</li>
</ul>`,
    },
    'broken-pieces': {
        title: 'Defekte Stücke und Testgeräte',
        body: (g) => html`
<p>Ein defektes Stück kann noch nützlich sein, zum Beispiel für Tests oder Schulungen. Zwei Dinge halten es von den anderen getrennt: ${g.see('conditions', 'Sein Zustand')} sagt, was mit ihm ist, und sein Platz sorgt dafür, dass es niemand mitnimmt. Ist es nicht mehr zu gebrauchen, wird es abgeschrieben.</p>

${g.part(null, 'Ein defektes Stück behalten')}
${g.steps([
    html`Einmalig: unter ${g.path('Settings', 'Conditions')} einen Zustand wie „Defekt“ anlegen. Als ${g.w('Standard location')} ${g.see('check-places', 'einen Prüfplatz')} wählen, zum Beispiel das Reparaturregal.`,
    html`Die Seriennummer des Stücks scannen und auf ${g.w('Set condition')} klicken.`,
    html`Auf ${g.w('Put at {0}', 'Reparaturregal')} klicken und das Stück dort ablegen. Es ist dann in Prüfung, und niemand kann es ausleihen.`,
])}
<p>Ist es repariert, den Zustand entfernen und auf ${g.w('OK, back to stock')} klicken.</p>
<p>Ein Testgerät, das ausgeliehen werden darf, braucht nur den Zustand. Es bleibt an einem normalen Lagerort, oder der Zustand bekommt einen Standard-Lagerort, der kein Prüfplatz ist.</p>
<p>Ein Stück ohne Seriennummer kann keinen Zustand haben. Dafür einen Prüfplatz nur für defekte Stücke benutzen.</p>

${g.part(null, 'Abschreiben, ohne es als verloren zu melden')}
<p>Administratoren und Manager schreiben ab, was nicht mehr zu gebrauchen ist. Das geht bei einem Stück mit Seriennummer, das auf Lager ist, und bei allem, was in Prüfung ist:</p>
${g.steps([
    html`Das Stück scannen oder den Artikel öffnen. ${g.w('Write off')} steht auf der Karte und neben jedem Eintrag in Prüfung. In der Liste der Seriennummern ist es die Schaltfläche mit dem Minuszeichen.`,
    html`Auf ${g.w('Write off')} klicken. Die App zeigt, wie hoch die Menge danach ist.`,
    html`Bei Bedarf den Grund in ${g.w('Notes')} eintragen. Sind mehrere Stücke ohne Nummer in Prüfung, eintragen, wie viele davon ausscheiden.`,
    html`Noch einmal auf ${g.w('Write off')} klicken.`,
])}
<p>Hat jemand das Stück, muss es zuerst zurückkommen. Ist es eingebaut, zuerst ausbauen. Sind andere Teile darin eingebaut, zuerst diese ausbauen. Wird ein Stück ohne Nummer abgeschrieben und hat der Artikel freie Stücke mit Nummer, kann die App fragen, welches es ist.</p>
${g.warn('Das Abschreiben lässt sich nicht rückgängig machen.')}
<p>${g.path('Reports', 'Lost Items')} zeigt das Stück unter ${g.w('Written off')}, mit dem Platz, an dem es war, der Notiz und wer es abgeschrieben hat. Wer es zuletzt hatte, steht dort nicht. Unter ${g.path('Reports', 'Checked Out')} steht es nicht, weil es nicht ausgeliehen war.</p>

${g.part(null, 'Welche Schaltfläche wofür')}
${g.table(['Was geschehen ist', 'Was zu tun ist'], [
    ['Es ist defekt und bleibt hier', 'Ihm einen Zustand geben und es an einen Prüfplatz legen'],
    ['Es ist defekt und wird entsorgt', html`${g.w('Write off')}`],
    ['Es ist nicht zu finden', html`${g.w('Mark Lost')}. Taucht es nicht mehr auf, ${g.w('Write off')} unter ${g.w('Lost Items')}`],
    ['Es gab es nie, die Nummer war ein Fehler', html`${g.w('Piece is gone (quantity -1)')} im Bearbeitungsfenster. Unter ${g.w('Written off')} steht es nicht, nur im ${g.w('Activity Log')}`],
])}`,
    },
    'additional-number': {
        title: 'Zusatznummer',
        body: (g) => html`
<p>Jedes Stück mit ${g.see('serial-numbers', 'einer Seriennummer')} kann noch eine weitere Nummer haben, zum Beispiel die Inventarnummer der Buchhaltung. Wer die Seriennummer sieht, sieht auch diese Nummer.</p>

${g.part(null, 'Das Modul einschalten')}
<p>Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Additional Number')} ein und kann dort eintragen, wie die Nummer heißt. Die App zeigt diesen Namen in jeder Sprache. Ist das Feld ${g.w('Name of the number')} leer, heißt die Nummer ${g.w('Inventory number')}.</p>

${g.part(null, 'Die Nummer eintragen, ändern oder leeren')}
<p>Das machen Administratoren und Manager beim Stück:</p>
${g.steps([
    html`Den Artikel öffnen und auf ${g.w('Edit')} klicken.`,
    'Neben der Seriennummer auf die Schaltfläche mit dem Schild klicken.',
    html`Die Nummer scannen oder eintippen und <kbd>Enter</kbd> drücken. Ein leeres Feld entfernt die Nummer.`,
])}
<p>Jede Nummer gibt es im ganzen Inventar nur einmal. Hat schon ein anderes Stück diese Nummer, nennt die App das Stück. Ein Stück, das nicht mehr im Bestand ist, behält seine Nummer. Wurde bei einem Stück nur die Seriennummer entfernt, kann ein anderes Stück seine Zusatznummer bekommen.</p>
<p>Das Protokoll zeigt die alte und die neue Nummer.</p>

${g.part(null, 'Ein Stück finden')}
<p>Ein Scan der Nummer findet das Stück, genau wie seine Seriennummer. Ist derselbe Code auch eine SKU oder eine Seriennummer, zeigt die App alles, was dazu passt, zur Auswahl. Auch die Suche findet den Artikel mit dieser Nummer. In der ${g.see('search')} gehört sie zu ${g.w('Serial numbers')}.</p>

${g.part(null, 'Listen für die Buchhaltung')}
<p>Administratoren, Manager und Betrachter können den Bestand mit der Liste der Buchhaltung vergleichen:</p>
${g.steps([
    html`${g.path('Reports', 'Serial numbers')} öffnen. Die Liste hat für jedes Stück eine Zeile mit seiner Zusatznummer.`,
    html`Um nur die Stücke mit so einer Nummer zu sehen, das Kästchen neben ${g.w('Search')} ankreuzen und auf ${g.w('Apply')} klicken.`,
    html`Auf ${g.w('Print')} klicken oder die Liste mit ${g.w('Export CSV')} als Datei speichern. In der Datei stehen dieselben Stücke wie in der Liste.`,
])}
<p>Was verloren ist, steht unter ${g.path('Reports', 'Lost Items')}. ${g.w('Written off')} zeigt, was in einem Zeitraum abgeschrieben wurde, mit der Zusatznummer jedes Stücks. Die Nummer steht auch in der ${g.see('reports', 'gespeicherten Datei')}.</p>
<p>Manche Stücke stehen in keiner dieser Listen: ein Stück, dessen Seriennummer ${g.see('serial-numbers', 'entfernt')} wurde, auch mit ${g.w('Piece is gone (quantity -1)')}, und die Stücke eines gelöschten Artikels. ${g.path('Reports', 'Activity Log')} zeigt, wann das war und wer es getan hat.</p>
${g.note('Beim Ausschalten des Moduls verschwinden die Nummern, und kein Scan findet sie mehr. Alle Nummern bleiben gespeichert und sind wieder da, sobald das Modul eingeschaltet ist.')}`,
    },
    'installed-parts': {
        title: 'Teile in einem Gerät',
        body: (g) => html`
<p>Teile wie Arbeitsspeicher und Festplatten lassen sich per Scan in ein Gerät einbauen. Die App zeigt dann, was in jedem Gerät ist und in welchem Gerät jedes Teil ist. Wird das Gerät ausgeliehen, gehen seine Teile mit. Administratoren, Manager und Mitarbeiter bauen ein und aus. Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Installed Parts')} ein.</p>
<p>Ein Gerät ist ein Mehrwegartikel mit einer ${g.see('serial-numbers', 'eigenen Seriennummer')} oder das eigene Gerät eines Kunden. Ein Gerät kann in einem anderen sein, zum Beispiel eine Festplatte in einem Adapter und der Adapter in einem Laptop.</p>

${g.part(null, 'Teile einbauen')}
${g.steps([
    html`Das Gerät scannen und auf ${g.w('Install parts')} tippen. Die Schaltfläche steht auch neben jedem Stück, wenn der Artikel geöffnet ist.`,
    'Die Teile scannen, eines nach dem anderen.',
    html`Auf die große Schaltfläche tippen, zum Beispiel ${g.w('Install {0} in {1}', 3, 'Laptop T14 (S/N 5CG123)')}.`,
])}
<p>Oder auf ${g.w('Scan several')} tippen, zuerst die Teile scannen und danach das Gerät in das Feld ${g.w('Where to')}. Die Nummer lässt sich dort auch eintippen; danach <kbd>Enter</kbd> drücken.</p>
<p>Mit dem Modul ${g.w('Scan Views')} gibt es für den Einbau und Ausbau ${g.see('scan-tasks', 'eine eigene Ansicht')}.</p>
<p>Ein Verbrauchsartikel, zum Beispiel Wärmeleitpaste, gilt beim Einbau als verbraucht.</p>
<p>Teile, die in ein Gerät bei einem Kunden kommen, bleiben dort. Gibt der Kunde manche davon zurück, schaltet ein Administrator in den Einstellungen des Moduls ${g.w('Ask whether parts stay or come back')} ein. Die App fragt dann einmal für die ganze Liste, und ${g.path('Reports', 'Checked Out')} zeigt, was mit ${g.w('Expected back')} markiert ist. Ein solches Teil ist nie überfällig. Ist das Gerät wieder da, ist das Teil einfach darin eingebaut.</p>

${g.part(null, 'Ein Gerät ohne Seriennummer')}
<p>Den Artikel scannen und auf ${g.w('Install parts')} tippen. Eines der Stücke mit Nummer wählen oder unter ${g.w('Another one')} die Nummer des Geräts scannen oder eintippen. Sind die Stücke ohne Nummer an verschiedenen Orten, fragt die App, wo dieses gerade ist, zum Beispiel ${g.w('It was on the shelf')} oder ${g.w('This is the one from {0}', 'Anna Berger')}. Die Nummer wird gespeichert, die Menge bleibt gleich.</p>

${g.part(null, 'Kundengeräte')}
<p>Das Gerät eines Kunden ist nicht im Inventar. Es hat nur einen Namen, eine Nummer und seinen Kunden. Es gibt drei Wege, eines hinzuzufügen:</p>
<ul>
    <li>Die Nummer in das Feld ${g.w('Where to')} scannen. Ist sie unbekannt, fragt die App, ob es ein Kundengerät ist.</li>
    <li>Neben ${g.w('Where to')} auf ${g.w("Client's machine")} tippen.</li>
    <li>Den Kunden unter ${g.w('Clients')} öffnen und auf ${g.w('Add machine')} klicken. Das Fenster des Kunden zeigt auch, was eingebaut ist.</li>
</ul>
<p>Später zeigt ein Scan der Nummer das Gerät und seine Teile. Administratoren und Manager können es im Fenster des Kunden ändern oder löschen. Löschen geht nur, wenn nichts mehr eingebaut ist.</p>

${g.part(null, 'Teile ausbauen')}
<p>Das Teil scannen oder in der Liste des Geräts öffnen und auf ${g.w('Take Out')} tippen. Danach ist es wieder verfügbar. Für mehrere Teile ${g.w('Scan several')} benutzen und ${g.w('Where to')} leer lassen oder den Lagerort scannen, an den sie kommen.</p>

${g.part(null, 'Verlorene Geräte')}
<p>Ist ein Gerät als verloren gemeldet, steht bei seinen Teilen ${g.w('Installed in {0} (lost)', '…')}. Wird es wiedergefunden, sind sie dort, wo das Gerät ist. Ein verlorenes Gerät mit eingebauten Teilen lässt sich nicht abschreiben. Zuerst die Teile ausbauen oder sie als verloren melden und abschreiben.</p>

${g.part(null, 'Geräte in einem Kit oder in Wartung')}
<ul>
    <li><strong>In einem Kit:</strong> Bei ${g.see('kits', 'einem Kit')} zählt die App nur Mengen, nicht welches Gerät mitgegangen ist. Bis die Nummer des Geräts gescannt wird, steht bei Gerät und Teilen deshalb noch der Lagerort.</li>
    <li><strong>In Wartung:</strong> Auch die ${g.see('maintenance')} zählt nur Stücke. Bei Gerät und Teilen steht nur dann, dass sie in Wartung sind, wenn kein anderes Stück gemeint sein kann. Sonst steht dort der Lagerort.</li>
</ul>

${g.part(null, 'Arbeitsspeicher und Festplatten als Mehrwegartikel')}
<p>Nur ein Mehrwegartikel bleibt im Gerät verzeichnet und lässt sich wieder ausbauen. Ein Verbrauchsartikel ist nach dem Einbau weg. Arbeitsspeicher, Festplatten und andere Teile, die wieder verwendet werden, sind deshalb am besten Mehrwegartikel.</p>
<p>Einen Verbrauchsartikel öffnet dafür ein Administrator oder Manager, klickt auf ${g.w('Edit')} und dann auf ${g.w('Convert to {0}', 'Mehrweg')}, siehe ${g.see('changing-type')}. Die Menge bleibt gleich. Was vorher verbraucht wurde, erscheint in keinem Gerät.</p>
${g.note('Beim Ausschalten des Moduls verschwinden nur die Schaltflächen zum Einbauen und Hinzufügen. Was eingebaut ist, wird weiter angezeigt und lässt sich ausbauen.')}`,
    },
    software: {
        title: 'Software und Lizenzen',
        body: (g) => html`
<p>Auf der Seite ${g.w('Software')} steht, welche Software und welche Lizenzen es gibt und wann sie enden. So läuft nichts unbemerkt ab. Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Software')} ein. Nachsehen können alle. Administratoren und Manager legen Einträge an, ändern und löschen sie, und nur sie sehen die Notizen. Mitarbeiter ordnen sie Geräten zu und entfernen sie wieder.</p>
<ul>
    <li>${g.w('Licence')}: hat eine Anzahl ${g.w('Seats')} und auf Wunsch einen Schlüssel. Zwei Lizenzen können gleich heißen, zum Beispiel nach einem zweiten Kauf.</li>
    <li>${g.w('Software')}: hat beides nicht. Jede Version ist ein eigener Eintrag, etwa „Debian 12“ und „Debian 13“. Das ${g.w('End of life')} wird so nur einmal eingetragen.</li>
</ul>

${g.part(null, 'Einen Eintrag anlegen')}
${g.steps([
    html`${g.w('Software')} öffnen und auf ${g.w('Add software')} oder ${g.w('Add licence')} klicken.`,
    html`Den ${g.w('Name')} und, falls bekannt, die ${g.w('Version')} eingeben. Eine Lizenz braucht auch ihre ${g.w('Seats')}.`,
    'Falls bekannt, das Ende wählen. Das ist der letzte gültige Tag.',
    html`Muss etwas regelmäßig nachgesehen werden, etwa Sicherheitsupdates, ${g.w('Repeat check every')} ausfüllen. Ohne einen Tag unter ${g.w('Next check on')} zählt die erste Kontrolle ab heute.`,
    html`Auf ${g.w('Save')} klicken.`,
])}
<p>Aus Software lässt sich später keine Lizenz machen, und umgekehrt auch nicht.</p>

${g.part(null, 'Welche Geräte Software haben können')}
<p>Ein Gerät ist ein Stück mit Seriennummer. Es kann Software und Lizenzen haben, sobald das bei seiner Kategorie angekreuzt ist. Das macht ein Administrator oder Manager unter ${g.path('Settings', 'Categories')} mit ${g.w('Its devices can have software')}. Am Anfang ist es bei keiner Kategorie angekreuzt. Wird es wieder abgewählt, bleibt auf den Geräten, was dort schon ist, und lässt sich weiter entfernen.</p>

${g.part(null, 'Einem Gerät etwas zuordnen')}
<ul>
    <li><strong>Beim Gerät:</strong> die Seriennummer scannen oder den Artikel und darin das Stück öffnen. Unter ${g.w('Software')} auf ${g.w('Add')} klicken. Name und Version einer Software eingeben oder eine Lizenz mit freiem Platz wählen.</li>
    <li><strong>Für mehrere Geräte:</strong> den Eintrag auf der Seite ${g.w('Software')} öffnen und bei ${g.w('Put on a device')} ein Gerät nach dem anderen scannen. Auch der Name eines Artikels geht dort. Sind mehrere Geräte gemeint, fragt das Fenster ${g.w('Which one?')}</li>
</ul>
<p>Jedes Gerät mit einer Lizenz belegt einen ihrer Plätze. ${g.w('With free seats')} auf der Seite zeigt die Lizenzen, die noch welche haben. Wird ein Gerät entfernt oder abgeschrieben, sind seine Plätze wieder frei. Kommt es später zurück, hat es seine Software und Lizenzen wieder, auch wenn dann mehr Plätze belegt sind, als es gibt.</p>
<p>${g.w('Take off')} entfernt den Eintrag nur von diesem Gerät. An der Menge eines Artikels ändert sich durch all das nie etwas.</p>

${g.part(null, 'Nach einem Update')}
<p>Beim Gerät auf ${g.w('Change version')} klicken und die neue Version eingeben. Für mehrere Geräte den Eintrag der alten Version öffnen, dort auf ${g.w('Change version')} klicken und die Geräte ankreuzen. Eine regelmäßige Kontrolle geht mit, wenn die neue Version noch keine hat. Eine alte Version, die kein Gerät mehr hat, verschwindet von selbst, außer es wurde ein Ende oder eine Notiz eingetragen.</p>

${g.part(null, 'Was abläuft')}
<p>Die Liste zeigt das früheste Ende zuerst. ${g.w('Expiring soon')} erscheint 30 Tage vor dem Ende. Für jeden Eintrag lässt sich eine andere Zahl von Tagen eingeben. ${g.w('Expired')} oder ${g.w('Everything')} rechts zeigt, was vorbei ist. Suchen lässt sich nach Name oder Version. ${g.w('Not entered')} heißt, dass für eine Software noch niemand das Ende eingetragen hat. ${g.w('Without an end date')} listet die Software auf Geräten auf, bei der das so ist, und ${g.w('On no device')} die Software, die kein Gerät hat.</p>
<p>${g.w('Due')} zeigt, wo jetzt etwas zu tun ist: bei einem Ende, das nah oder vorbei ist, und bei einer regelmäßigen Kontrolle, deren Tag gekommen ist. Dasselbe steht auf der Seite ${g.see('dashboard', g.w('Dashboard'))} und in der ${g.see('email-notifications', 'Zusammenfassung per E-Mail')}. Software, die kein Gerät hat, fehlt dort. Im Fenster des Eintrags:</p>
<ul>
    <li>${g.w('Mark as checked')} hält die regelmäßige Kontrolle als erledigt fest. Die nächste zählt ab heute. Das können alle außer Betrachtern.</li>
    <li>${g.w('Renew')} gibt dem Eintrag ein späteres Ende. Er bleibt auf seinen Geräten. Bei einer Lizenz lassen sich dabei ein neuer Schlüssel und eine andere Zahl von Plätzen eingeben. Das machen Administratoren und Manager.</li>
    <li>${g.w('No more reminder')} ist für ein Ende, bei dem nichts zu tun ist, etwa weil die Lizenz nicht mehr gebraucht wird. Es gilt nur für dieses Ende. ${g.w('Remind again')} nimmt es zurück. Das machen Administratoren und Manager.</li>
</ul>

${g.part(null, 'Nachrichten und der Bericht')}
<p>Was fällig ist, kommt auch als Nachricht, einmal am Tag ab 07:00 Uhr: ${g.see('notifications', 'aufs Handy')}, ${g.see('email-notifications', 'per E-Mail')} oder ${g.see('webhooks', 'an ein anderes System')}. Ein Ende wird gemeldet, wenn es näher rückt, und noch einmal, wenn es vorbei ist. Eine Kontrolle wird einmal gemeldet, auch wenn sie lange liegen bleibt. Hat eine Nachricht niemanden erreicht, kommt sie am nächsten Morgen wieder.</p>
<p>Was beim Einschalten des Moduls schon fällig ist, wird nicht gemeldet. Es steht auf der Seite ${g.w('Dashboard')}. Dasselbe gilt für das Update, mit dem diese Nachrichten kamen.</p>
<p>${g.path('Reports', 'Software')} zeigt alle Einträge mit ihren Geräten, zum Filtern, Drucken und Speichern als Datei, siehe ${g.see('reports')}.</p>

${g.part(null, 'Der Lizenzschlüssel')}
<p>Nur Administratoren und Manager können einen Schlüssel sehen. Dafür im Fenster der Lizenz auf ${g.w('Show key')} klicken, danach auf ${g.w('Copy')} oder ${g.w('Hide key')}. Der ${g.see('audit-history')} hält fest, wer ihn sich hat anzeigen lassen, aber nie den Schlüssel selbst. Beim Ändern einer Lizenz bleibt der Schlüssel erhalten, wenn das Feld leer ist. ${g.w('Remove key')} löscht ihn.</p>
<p>Beim Hinzufügen, Ändern und Verlängern einer Lizenz lässt sich der Schlüssel auch in sein Feld scannen. Die anderen Felder dort und die Suche dieser Seite übernehmen keinen Scan.</p>
${g.note(html`Der Schlüssel steht als lesbarer Text in der Datenbank. Er ist deshalb auch in jeder Sicherung, siehe ${g.see('database')}. In älteren ist er auch noch, nachdem er entfernt wurde, und er zieht mit um, wenn die Daten zu PostgreSQL wechseln. Server und Sicherungen entsprechend sorgfältig behandeln.`)}`,
    },
    seals: {
        title: 'Siegel an Koffern und Servern',
        body: (g) => html`
<p>Ein vollständig gepackter Koffer kann ein Siegel mit einer Nummer bekommen. Solange das Siegel heil ist, muss niemand hineinsehen, um zu wissen, dass alles da ist. Die App merkt sich die Nummer und fragt bei jeder Rückgabe, ob das Siegel heil ist. Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Seals')} ein. Administratoren, Manager und Mitarbeiter versiegeln, prüfen Siegel und öffnen sie. Alle anderen können sie sehen.</p>

${g.part(null, 'Welche Koffer ein Siegel haben können')}
<p>Ein Siegel gehört zu einem Stück eines Mehrwegartikels mit ${g.see('serial-numbers', 'einer Seriennummer')}, etwa einem Koffer oder einem Server. Ein Koffer, der immer wieder vorbereitet wird, sollte so ein Artikel sein und sein Inhalt aus ${g.see('installed-parts', 'eingebauten Teilen')} bestehen. Dann weiß die App, was in welchem Koffer ist.</p>
<p>${g.see('kits', 'Ein Kit')} kann kein Siegel haben. Es ist nur eine Liste, was zusammengehört, und sagt nicht, welcher Koffer gemeint ist.</p>

${g.part(null, 'Versiegeln')}
${g.steps([
    'Den Koffer füllen und das Siegel anbringen.',
    html`Die Seriennummer des Koffers scannen, oder den Artikel öffnen und den Koffer unter ${g.w('Serial numbers')} suchen.`,
    html`Auf ${g.w('Seal')} klicken und die Nummer des Siegels scannen oder eintippen. Jedes Siegel braucht eine Nummer, die noch nie verwendet wurde.`,
])}
<p>Das geht, solange der Koffer am Lagerort, in Prüfung oder für einen Kunden bereitgelegt ist. War die Nummer falsch, nimmt ${g.w('Wrong number')} sie 10 Minuten lang zurück, solange mit dem Koffer sonst nichts geschehen ist.</p>
${g.note('Verbrauchsartikel darin werden nicht gezählt, denn mit dem Einbau sind sie aus dem Bestand. Vor dem Versiegeln prüfen.')}

${g.part(null, 'Siegel drucken')}
<p>Die App kann auch die Nummer vergeben und das Siegel als Etikett drucken. Darauf stehen der Koffer, ein Code zum Scannen und ein Hinweis. Erst versiegeln, dann drucken, dann aufkleben:</p>
${g.steps([
    html`Den Koffer füllen und schließen, auf ${g.w('Seal')} und dann auf ${g.w('Next number')} klicken. Die App nimmt die nächste freie Nummer, zum Beispiel <code>SEAL-00012</code>.`,
    html`Auf ${g.w('Print seal label')} klicken. Der ${g.w('Barcode Sheet')} öffnet sich, und dieses Etikett ist ausgewählt. Dort auf ${g.w('Print')} klicken, siehe ${g.see('labels')}.`,
    'Das Etikett sofort so auf den Koffer kleben, dass es den Deckel verschließt.',
])}
<p>${g.w('Print seal label')} gibt es für Administratoren und Manager, solange die Module ${g.w('Reports')} und ${g.w('Labels')} eingeschaltet sind. Der ${g.w('Barcode Sheet')} zeigt unter ${g.w('Seals')} jedes Siegel, das gerade an einem Koffer ist. Dort können es auch Betrachter drucken.</p>
<p>Der Hinweis lautet ${g.w('When broken, check it. Never re-seal.')} Ein Administrator kann unter ${g.path('Settings', 'Modules', 'Seals')} einen anderen eintragen. Auf einem Etikett unter 22 mm Höhe und auf einem sehr kleinen mit QR-Code ist kein Platz dafür.</p>
${g.warn(html`Wurde eine Nummer mit ${g.w('Wrong number')} zurückgenommen, das Etikett zerreißen. ${g.w('Next number')} vergibt diese Nummer noch einmal.`)}

${g.part(null, 'Wenn ein Koffer zurückkommt')}
<p>Die App fragt: ${g.w('Is seal {0} on it and intact?', 'A-1042')} Die Nummer am Koffer mit der in der Frage vergleichen. Eine andere Nummer zählt als gebrochen.</p>
<ul>
    <li>${g.w('Yes, intact: into stock')}: Der Koffer ist sofort wieder verfügbar.</li>
    <li>${g.w('No, broken')}: Das Siegel ist beendet, und der Koffer kommt an ${g.see('check-places', 'einem Prüfplatz')} in Prüfung. Niemand kann ihn ausleihen, bis jemand hineingesehen hat. ${g.w('Add a note')} hält fest, was fehlt.</li>
</ul>
<p>Das Etikett des Siegels lässt sich scannen, während die Frage offen ist. Die App sagt dann, ob es die richtige Nummer ist, beantwortet wird die Frage aber mit einer Schaltfläche. Solange etwas versiegelt ist, muss es mindestens einen Prüfplatz geben.</p>
<p>In einer Liste, zum Beispiel bei ${g.see('scan-several')}, steht bei jedem versiegelten Koffer die Nummer in der Zeile. Dort ${g.w('Intact')} oder ${g.w('Broken')} wählen. Buchen lässt sich die Liste erst, wenn das bei jedem angegeben ist. Die gebrochenen kommen in Prüfung, alle anderen dorthin, wohin die Liste geht. Geht die Liste an einen Prüfplatz, kommen die heilen zurück ins Lager, außer in der Zeile ist ${g.w('Needs a check')} eingeschaltet.</p>
<p>Ein Koffer mit gebrochenem Siegel lässt sich nicht in ein anderes Gerät einbauen. ${g.w('Return, into check')} in seiner Zeile gibt ihn einzeln zurück, der Rest der Liste bleibt.</p>

${g.part(null, 'Nach einem gebrochenen Siegel')}
${g.steps([
    html`Den Koffer öffnen. Er steht auf der Seite ${g.see('dashboard', g.w('Dashboard'))} unter ${g.w('In check')}, mit dem Hinweis ${g.w('Seal broken')}.`,
    'Hineinsehen, auffüllen oder reparieren und neue Teile durch Scannen einbauen.',
    html`Ein neues Siegel anbringen, auf ${g.w('Seal')} klicken und dessen Nummer scannen.`,
    html`Auf ${g.w('OK, back to stock')} klicken.`,
])}
<p>Mit dem Modul ${g.w('Scan Views')} geht das alles auch unter ${g.see('scan-tasks', g.w('Review'))}: den Koffer dort öffnen und dieselben Schritte ausführen.</p>
<p>Muss erst etwas bestellt werden, bleibt der Koffer einfach mit einer Notiz in Prüfung. War ${g.w('No, broken')} ein Versehen, nimmt ${g.w('Seal is intact after all')} das 10 Minuten lang zurück, solange am Inhalt nichts geändert wurde. Der Koffer bleibt dann in Prüfung, bis jemand auf ${g.w('OK, back to stock')} klickt.</p>

${g.part(null, 'Ein Siegel öffnen')}
<p>Solange ein Koffer versiegelt ist, lässt sich kein Teil darin einbauen, ausbauen oder als verloren melden. Die App sagt das und bietet an derselben Stelle ${g.w('Open seal')} an, in einer Liste in der Zeile. Die Nummer lässt sich nicht noch einmal verwenden. Wird ein Siegel geöffnet, während jemand den Koffer hat, kommt er bei der Rückgabe in Prüfung, egal was für ihn gewählt ist. Ein geöffneter Koffer am Lagerort lässt sich weiter ausleihen. In der Liste und nach einem Scan steht dann ${g.w('Seal opened')}.</p>

${g.part(null, 'Was die App zu einem Siegel sagt')}
${g.table(['Hinweis', 'Bedeutung'], [
    [g.w('Sealed'), 'Das Siegel ist dran, und nach der letzten Rückgabe hat jemand es angesehen.'],
    [g.w('Seal not checked'), 'Der Koffer kam zurück oder etwas an ihm hat sich geändert, ohne dass nach dem Siegel gefragt wurde. Das geschieht, während das Modul ausgeschaltet ist, mit einem Kit oder wenn das Gerät zurückkommt, in dem er eingebaut ist.'],
    [g.w('Seal broken'), 'Es war gebrochen. Der Koffer hat noch kein neues Siegel.'],
    [g.w('Seal opened'), 'Jemand hat es mit Absicht geöffnet. Der Koffer hat noch kein neues Siegel.'],
])}
<p>${g.w('Check seal')} hält fest, dass jemand das Siegel angesehen hat, auch ohne Rückgabe. ${g.w('Earlier seals')} zeigt alle Siegel, die der Koffer je hatte. Ein Scan der Siegelnummer findet den Koffer. Bei einer alten Nummer steht dabei: ${g.w('This seal number is no longer valid.')}</p>

${g.part(null, 'Was ein Siegel nicht zeigt')}
<ul>
    <li><strong>Das Etikett selbst:</strong> Ein Etikett aus gewöhnlichem Papier lässt sich ohne Spuren ablösen. Ein richtiges Siegel braucht Material, das bricht.</li>
    <li><strong>Ein Kit nach Menge:</strong> Mit einem Kit wird kein versiegelter Koffer ausgeliehen. Ist das geschehen, während das Modul ausgeschaltet war, weiß die App nicht, welcher Koffer es war.</li>
    <li><strong>Änderungen, die die App nicht sieht:</strong> Wurde der Artikel eines Teils gelöscht oder ein Verbrauchsartikel eingebaut, während das Modul ausgeschaltet war, erscheint ${g.w('Seal not checked')} nicht.</li>
    <li><strong>Nach einer wiederhergestellten Sicherung:</strong> Die App kennt die Nummern nicht, die seit dieser Sicherung verwendet wurden. Die versiegelten Koffer ansehen und die, bei denen die App etwas anderes zeigt, mit neuen Nummern versiegeln. ${g.w('Next number')} würde auch Nummern vergeben, die schon an Koffern sind. Vorher einmal eine Nummer eintippen, die über allen liegt, zum Beispiel <code>SEAL-00500</code>. Von dort zählt die App weiter.</li>
</ul>`,
    },
};
