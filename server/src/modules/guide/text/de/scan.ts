// The user guide in German, chapter "Scanning and labels" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const scan: ChapterText<'scan'> = {
    title: 'Scannen und Etiketten',
    'barcode-scanning': {
        title: 'Codes scannen',
        body: (g) => html`
<p>Ein gescannter Code öffnet den Artikel, zu dem er gehört. Das geht mit einem Barcodescanner und mit der Kamera von Handy, Tablet oder Computer. Die App liest Barcodes und QR-Codes.</p>

${g.part(null, 'Mit einem Barcodescanner')}
${g.steps([
    'Den Code scannen, auf jeder Seite. Vorher muss kein Feld angeklickt werden.',
    html`Der Artikel öffnet sich. Dort ausleihen, zurückgeben oder verbrauchen, siehe ${g.see('checkout')} und ${g.see('consumables')}.`,
    'Den nächsten Artikel scannen. Das Scannen allein bucht nichts.',
])}
<p>Der Scanner muss nach jedem Code Enter senden; die meisten tun das. Wenn ein Scan keinen Artikel öffnet:</p>
<ul>
    <li>Passen mehrere Artikel, erscheint eine Liste. Den richtigen anklicken.</li>
    <li>${g.w('No item found: {0}', '…')} heißt: Kein Artikel hat diesen Code. Die Meldung bleibt bis zum nächsten Scan stehen.</li>
    <li>${g.w('Not taken. Scan it again.')} oder ${g.w('Several matches. Scan it again.')} heißt: Es wurde nichts geöffnet. Den Code noch einmal scannen.</li>
</ul>
<p>Die ${g.see('location-labels', 'Etiketten von Regalen und Kisten')} und die ${g.see('pick-client', 'Nummern der Kunden')} werden genauso gescannt. Ein Kunde, der bei geöffnetem Artikel gescannt wird, bleibt auch für die nächsten Artikel ausgewählt. Um viele Artikel auf einmal zu buchen, gibt es für Administratoren, Manager und Mitarbeiter ${g.see('scan-several')}. Das Scan-Fenster kann auch mit einer Auswahl der Aufgaben beginnen, siehe ${g.see('scan-tasks')}.</p>

${g.part(null, 'Mit der Kamera')}
${g.steps([
    html`Im Feld ganz oben auf ${g.w('Open Camera')} klicken. Auf dem Handy unten auf ${g.w('Scan')} tippen. Das Scan-Fenster öffnet sich.`,
    html`Auf ${g.w('Start Camera')} klicken und den Code vor die Kamera halten.`,
    html`Den Artikel auf seiner Karte buchen. Danach auf ${g.w('Scan Another Item')} klicken.`,
])}
${g.note(html`Das laufende Kamerabild braucht eine Adresse mit <code>https://</code>, siehe ${g.see('custom-https')}. Ohne sie nimmt die Schaltfläche stattdessen ein Foto des Codes auf.`)}

${g.part(null, 'Ohne Code')}
<p>Mindestens zwei Zeichen in das Feld ${g.w('Search or scan')} ganz oben eingeben. Darunter erscheinen die ersten passenden Artikel und Kunden. Einen davon anklicken oder mit den Pfeiltasten und Enter öffnen. ${g.w('Show all hits')} führt zur ganzen Liste. Auf der Seite ${g.w('Inventory')} durchsucht das Feld die Liste selbst.</p>
${g.picture('desk', 'Das Wort „kabel“ im Feld ganz oben, darunter die passenden Artikel')}
<p>Auch das Scan-Fenster kann nach Namen suchen: Über dem Feld ${g.w('Name')} statt ${g.w('SKU / Barcode')} wählen.</p>

${g.part(null, 'Einen unbekannten Artikel anlegen')}
<p>Administratoren und Manager können einen Artikel direkt nach dem Scan anlegen:</p>
${g.steps([
    html`Unter der Meldung auf ${g.w('Add Item')} klicken.`,
    'Name, Art und Menge eingeben, bei Bedarf auch den Lagerort. Der gescannte Code steht schon im Formular.',
    html`Auf ${g.w('Add & Continue')} klicken. Der neue Artikel öffnet sich sofort.`,
])}
<p>Findet eine Suche im Scan-Fenster nur andere Artikel, darunter auf ${g.w('Add New Item Instead')} klicken.</p>

${g.part(null, 'Einem Artikel seinen Code geben')}
${g.steps([
    html`Den Artikel öffnen und auf ${g.w('Edit')} klicken.`,
    html`${g.w('Details')} wählen und in das Feld ${g.w('SKU / Barcode')} klicken.`,
    html`Den Code mit einem Barcodescanner scannen oder eintippen. Danach auf ${g.w('Save')} klicken.`,
])}
<p>Bei einem neuen Artikel liest auch die Kamera-Schaltfläche neben dem Feld den Code.</p>

${g.part(null, 'Ein Hinweis bei jedem Scan')}
<p>In das Feld ${g.w('Scan Warning')} kommt ein kurzer Hinweis, zum Beispiel „Schutzbrille tragen“. Er erscheint immer, wenn der Artikel gescannt oder geöffnet wird. Beim Bearbeiten steht das Feld unter ${g.w('Details')}, beim Anlegen unter ${g.w('More details')}.</p>`,
    },
    'location-labels': {
        title: 'Etiketten an Regalen und Kisten',
        body: (g) => html`
<p>Das Etikett eines Lagerorts zeigt, was dort liegt. Mit zwei Scans zieht ein Artikel oder eine ganze Kiste dorthin um. Umlagern können Administratoren, Manager und Mitarbeiter; Betrachter können nur nachsehen. Nachsehen und Umlagern gehen auch am ${g.see('terminal', g.w('Terminal'))}.</p>

${g.part(null, 'Das Etikett drucken')}
<p>Administratoren und Manager drucken es in den Einstellungen:</p>
${g.steps([
    html`${g.path('Settings', 'Locations')} öffnen.`,
    'In der Zeile des Lagerorts auf das Druckersymbol klicken.',
    html`Wählen, worauf gedruckt wird, und auf ${g.w('Print')} klicken, siehe ${g.see('labels')}.`,
])}
<p>Auf dem Etikett steht ein Code wie <code>LOC00012</code>. Er bleibt gültig, wenn der Lagerort umbenannt wird. Das Druckersymbol gibt es, solange die Module ${g.w('Reports')} und ${g.w('Labels')} eingeschaltet sind.</p>

${g.part(null, 'Sehen, was dort liegt')}
<p>Das Etikett scannen. Die App zeigt die Artikel, die dort ihren Platz haben, und die Kisten, die dort stehen. Ein Klick öffnet einen Artikel oder eine Kiste.</p>

${g.part(null, 'Einen Artikel umlagern')}
${g.steps([
    'Den Artikel scannen.',
    'Das Etikett des neuen Platzes scannen.',
    html`Auf ${g.w('Move to {0}', '…')} klicken.`,
])}
<p>Das ändert nur den festen Platz. Was ausgeliehen ist, bleibt ausgeliehen. Wurde die ${g.see('serial-numbers', 'Seriennummer eines Stücks')} gescannt, zieht nur dieses Stück um.</p>

${g.part(null, 'Eine Kiste mit ihrem Inhalt umlagern')}
${g.steps([
    'Das Etikett der Kiste scannen.',
    'Das Etikett des Regals scannen.',
    html`Die Frage prüfen: Darin stehen Kiste, Regal und Zahl der Artikel. Dann auf ${g.w('Move to {0}', '…')} klicken.`,
])}
<p>Bei ${g.w('Scan several')} sagt ein Etikett nur, wohin die Artikel kommen. Eine Kiste deshalb einzeln umlagern.</p>

${g.part(null, 'Besondere Fälle')}
<ul>
    <li>Das Etikett eines ${g.see('check-places', 'Prüfplatzes')} zeigt, was dort wartet. Nach einem Artikel bietet es an, den Artikel in Prüfung zu geben.</li>
    <li>${g.w('This location no longer exists.')} heißt: Der Lagerort wurde gelöscht oder mit einem anderen zusammengelegt. Das Etikett entfernen oder ein neues drucken.</li>
</ul>`,
    },
    labels: {
        title: 'Etiketten drucken',
        body: (g) => html`
<p>Mit einem Barcode oder QR-Code auf dem Etikett lassen sich Artikel, Lagerorte und einzelne Stücke scannen. Drucken können Administratoren, Manager und Betrachter.</p>
${g.steps([
    html`${g.path('Reports', 'Barcode Sheet')} öffnen.`,
    html`Oben ${g.w('Items')}, ${g.w('Locations')}, ${g.w('Serial numbers')} oder ${g.w('Seals')} wählen.`,
    'Die Karten der gewünschten Etiketten anklicken. Bei der nächsten Suche bleiben sie ausgewählt. Ist keine Karte ausgewählt, wird alles gedruckt, was die Suche zeigt.',
    html`Unter ${g.w('Print as')} wählen, worauf gedruckt wird, und unter ${g.w('Code')} die Art des Codes.`,
    html`Auf ${g.w('Print')} klicken. Mit 100 % Skalierung drucken, sonst stimmt die Größe nicht.`,
])}
${g.picture('labels', 'Der Barcode-Bogen mit Etiketten von 60 × 30 mm, zwei davon ausgewählt')}
<p>In der Liste stehen nur Artikel mit SKU. ${g.w('Serial numbers')} gibt es, sobald ein Stück ${g.see('serial-numbers', 'eine Seriennummer')} hat, und ${g.w('Seals')}, solange das Modul ${g.see('seals', g.w('Seals'))} eingeschaltet ist. Die Auswahl merkt sich die App auf diesem Gerät.</p>

${g.part(null, 'Papier oder Etikettendrucker')}
<ul>
    <li>${g.w('List on A4')}: vier Etiketten in einer Reihe, ohne eigene Größe.</li>
    <li>${g.w('Labels on A4')}: so viele Etiketten der gewählten Größe, wie auf eine Seite passen, mit dünnen Linien zum Schneiden.</li>
    <li>${g.w('Label printer')}: ein Etikett pro Seite, genau in der gewählten Größe.</li>
</ul>
<p>Beim Etikettendrucker auch die ${g.w('Printer resolution')} wählen. Der Wert steht auf dem Typenschild oder in der Anleitung. Im Druckfenster die Größe des Etiketts als Papierformat wählen. Fehlt sie dort, muss sie zuerst in den Druckereinstellungen des Computers angelegt werden. Für mehrere gleiche Etiketten auch die Zahl der Exemplare im Druckfenster einstellen.</p>

${g.part(null, 'Barcode oder QR-Code')}
<p>Kameras lesen beides; nicht jeder Scanner liest QR-Codes. Ein QR-Code passt auf viel kleinere Etiketten und kann auch Buchstaben wie <code>ü</code> enthalten. Ein Barcode braucht Breite: Eine SKU aus 17 Buchstaben und Ziffern braucht etwa 61 mm. Passt ein Code nicht, sagt die Seite das und druckt ihn nur als Text.</p>

${g.part(null, 'Etikettengrößen speichern')}
<p>Administratoren und Manager können bis zu 30 Größen für alle speichern, jede Seite 15 bis 200 mm lang:</p>
${g.steps([
    html`${g.w('Labels on A4')} oder ${g.w('Label printer')} wählen und auf ${g.w('Edit label sizes')} klicken.`,
    html`Auf ${g.w('Add size')} klicken und Name, Breite und Höhe eingeben.`,
    html`Unter ${g.w('Which labels use which size')} die Größe für jede Kategorie und für die Etiketten der Lagerorte wählen.`,
    html`Auf ${g.w('Save')} klicken.`,
])}
<p>Danach können alle die Größe unter ${g.w('Label size')} wählen oder mit ${g.w('Own size')} eine andere eingeben. Schaltflächen zeigen, wie viele Etiketten zu jeder Größe gehören. Ein Klick wählt sie alle aus.</p>

${g.part(null, 'Wenn keine Etiketten gebraucht werden')}
<p>Ein Administrator kann das Modul ${g.w('Labels')} unter ${g.path('Settings', 'Modules')} ausschalten. Der ${g.w('Barcode Sheet')} und die Druckersymbole verschwinden dann. Gedruckte Etiketten lassen sich weiter scannen.</p>`,
    },
};
