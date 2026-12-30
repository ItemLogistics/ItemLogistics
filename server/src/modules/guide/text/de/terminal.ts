// The user guide in German, chapter "Terminal" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const terminal: ChapterText<'terminal'> = {
    title: 'Terminal',
    terminal: {
        title: 'Terminal',
        body: (g) => html`
<p>Das Terminal ist eine Seite mit großen Schaltflächen zum Ausleihen und Zurückgeben, zum Beispiel auf einem Tablet an der Theke. Administratoren, Manager und Mitarbeiter können es benutzen.</p>
${g.picture('terminal', 'Ein Artikel am Terminal: Bestand, Feld für den Namen, Menge und die große Schaltfläche zum Ausleihen')}

${g.part(null, 'Öffnen')}
<ul>
    <li><strong>Aus der App:</strong> Oben rechts auf das Tablet-Symbol tippen. Auf dem Handy steht es unter ${g.path('Menu', 'Terminal')}.</li>
    <li><strong>Auf einem festen Gerät:</strong> Die Adresse mit <code>/terminal</code> am Ende öffnen, zum Beispiel <code>http://&lt;IP-des-Servers&gt;:5050/terminal</code>. Die Seite ${g.see('phone-app', 'als App')} installieren oder als Lesezeichen speichern.</li>
</ul>
<p>Wer sich dort anmeldet, bleibt am Terminal. Die rote Schaltfläche mit dem Pfeil oben rechts heißt ${g.w('Log out')}. Danach kann sich die nächste Person anmelden. Die Schaltfläche mit dem Haus, ${g.w('Go to main app')}, führt zu den anderen Seiten.</p>

${g.part(null, 'Etwas ausleihen')}
${g.steps([
    html`Den Artikel scannen. Oder Name oder SKU eintippen und den Artikel in der Liste wählen. Die Schaltfläche mit der Kamera, ${g.w('Scan with camera')}, benutzt die Kamera des Geräts.`,
    html`Unter ${g.w('Borrower')} eintragen, wer ihn bekommt.`,
    'Die Menge einstellen.',
    html`Auf ${g.w('Check Out')} tippen.`,
    html`Auf ${g.w('Next item')} tippen oder einfach den nächsten Artikel scannen.`,
])}
<p>Ist nichts mehr da, steht auf der Karte ${g.w('Out of stock')}, und die Schaltfläche ist gesperrt.</p>
<p>Bekommt ein Kunde mehrere Artikel? Dann zuerst auf ${g.w('Pick a client first')} tippen. Jeder Artikel geht dann an diesen Kunden. Nach 10 Minuten ohne Scan wird der Kunde entfernt.</p>

${g.part(null, 'Etwas zurückgeben')}
<p>Den Artikel scannen. Unter ${g.w('Currently out')} bei der Person, die ihn zurückbringt, auf ${g.w('Check In')} tippen.</p>

${g.part(null, 'Verbrauchen und auffüllen')}
<p>Einen Verbrauchsartikel scannen und die Menge einstellen. Die rote Schaltfläche mit dem Minus heißt ${g.w('Consume (use stock)')}. Die Schaltfläche mit dem Plus heißt ${g.w('Restock (add stock)')}. Das Plus gibt es nur für Administratoren und Manager.</p>

${g.part(null, 'Kits ausleihen')}
<p>Das ${g.see('kits', 'Kit mit seinen Teilen')} öffnen und eintragen, wer es bekommt. Dann ${g.w('Number of kits')} einstellen und auf ${g.w('Check Out Kit')} tippen. Fehlen Teile, zählt das Terminal sie auf. Darf das Kit unvollständig hinausgehen, auf ${g.w("Use what's available")} tippen. Zurück kommen Kits unter ${g.w('Kits out')}.</p>

${g.part(null, 'Stücke mit Seriennummer')}
<p>Statt des Artikels ${g.see('serial-numbers', 'die Seriennummer')} scannen. Die Karte zeigt dann dieses eine Stück, seinen Platz und wer es hat. Jede Buchung gilt nur für dieses Stück.</p>

${g.part(null, 'Artikel umlagern')}
<ul>
    <li><strong>Ein Artikel:</strong> Den Artikel scannen, dann das ${g.see('location-labels', 'Etikett des Regals')}. Auf ${g.w('Move to {0}', '…')} tippen.</li>
    <li><strong>Eine Kiste mit allem darin:</strong> Das Etikett der Kiste scannen, dann das Etikett des Regals. Auf ${g.w('Move to {0}', '…')} tippen.</li>
    <li><strong>Zum Prüfen:</strong> Den Artikel scannen, dann das Etikett für ${g.see('check-places', 'einen Prüfplatz')}. Auf ${g.w('From the shelf into check')} tippen. Ist der Artikel noch ausgeliehen, heißt die Schaltfläche ${g.w('Return from {0}, then into check', '…')}.</li>
    <li><strong>Nach dem Prüfen:</strong> Den Artikel scannen. Unter ${g.w('Currently out')} auf ${g.w('OK, back to stock')} tippen.</li>
    <li><strong>Nur nachsehen:</strong> Das Etikett eines Regals allein zeigt, was darin liegt.</li>
</ul>

${g.part(null, 'Was Mitarbeiter dürfen')}
<p>${g.w('Staff')} ist die Rolle für alle, die nur ausleihen und zurücknehmen. Mitarbeiter können ausleihen, zurückgeben, verbrauchen, umlagern und Artikel in Prüfung geben. Auffüllen, Artikel ändern sowie Berichte und Einstellungen öffnen können sie nicht. Ein Administrator wählt die Rolle unter ${g.path('Settings', 'Users', 'Add User')}. Alle Rollen im Vergleich stehen unter ${g.see('roles')}.</p>`,
    },
    'scan-several': {
        title: 'Mehrere Artikel scannen',
        body: (g) => html`
<p>Mit ${g.w('Scan several')} lassen sich viele Artikel auf einmal ausleihen, zurückgeben oder einräumen. Alles Gescannte kommt in eine Liste, und am Ende wird die Liste gebucht. Administratoren, Manager und Mitarbeiter können das.</p>

${g.part(null, 'Kurz gesagt')}
${g.steps([
    html`Auf ${g.w('Scan several')} tippen. Die Schaltfläche gibt es am ${g.see('terminal', g.w('Terminal'))}, im Feld oben auf jeder Seite und im Scan-Fenster. Auf dem Handy oder einem kleinen Tablet zuerst unten auf ${g.w('Scan')} tippen.`,
    'Die Artikel nacheinander scannen.',
    html`Unter ${g.w('Where to')} angeben, wohin sie gehen: ein Regal scannen oder eintragen, wer sie bekommt. Bei einer Rückgabe leer lassen.`,
    'Die große Schaltfläche lesen. Dort steht, was gebucht wird. Dann darauf tippen.',
])}
${g.picture('several', 'Vier gescannte Artikel in einer Liste, darunter der Kunde, der sie bekommt, und die Schaltfläche, die alle bucht')}
<p>${g.w('One at a time')} führt zurück zum Scannen einzelner Artikel. Die Liste bleibt, bis sie gebucht ist.</p>

${g.part(null, 'Die Liste füllen')}
<ul>
    <li>Der neueste Artikel steht oben. Wird ein Artikel noch einmal gescannt, kommt ein Stück dazu.</li>
    <li>Die Menge mit <strong>−</strong> und <strong>+</strong> ändern oder eintippen.</li>
    <li>Das Kreuz in einer Zeile nimmt den Artikel heraus. ${g.w('Empty the list')} entfernt alle. ${g.w('Undo')} holt sie einige Sekunden lang zurück.</li>
    <li>Ein kurzer Ton heißt: Der Artikel steht in der Liste. Zwei tiefe Töne heißen: Er steht nicht darin. Die Seite nennt dann den Code. Noch einmal scannen oder den Artikel über den Namen suchen.</li>
    <li>Jedes Stück mit Seriennummer steht nur einmal in der Liste.</li>
    <li>Eine Liste hat höchstens 200 Zeilen.</li>
</ul>
<p><strong>Mit der Kamera:</strong> Das Bild bleibt an, bis die Kamera gestoppt wird. Am Terminal auf die rote Schaltfläche in der Ecke des Bildes tippen (${g.w('Stop camera')}). Im Scan-Fenster auf ${g.w('Stop')} tippen. Ein Etikett zählt einmal, solange es im Bild ist. Für ein weiteres Stück das Etikett kurz aus dem Bild nehmen und wieder zeigen.</p>
<p><strong>Mit einem Barcodescanner:</strong> Einfach scannen, egal wo der Cursor steht. Ist die Liste vollständig, bucht <kbd>Enter</kbd> im leeren Suchfeld.</p>

${g.part(null, 'Angeben, wohin die Artikel gehen')}
${g.table([g.w('Where to'), 'Was passiert'], [
    ['Ein Name oder eine Kundennummer', 'Die Artikel werden an diese Person ausgeliehen. Verbrauchsartikel werden verbraucht'],
    [html`Das ${g.see('location-labels', 'Etikett eines Regals')}`, 'Die Artikel werden dort eingeräumt. Ausgeliehenes wird dorthin zurückgegeben'],
    [html`Das Etikett für ${g.see('check-places', 'einen Prüfplatz')}`, 'Die Artikel gehen in Prüfung'],
    ['Nichts', 'Ausgeliehenes wird zurückgegeben. Artikel in Prüfung werden freigegeben'],
])}
<p>Eine ${g.see('job-numbers', g.w('Job number'))} gilt für die ganze Liste. Das Kreuz neben einem Regal entfernt es.</p>
<p>Die Kamera ersetzt nie ein Regal oder einen Kunden, der schon eingetragen ist. Zuerst entfernen, dann neu scannen.</p>
<p>Nach 10 Minuten ohne Scan muss der Kunde neu gewählt werden. Bis dahin wird die Liste nicht gebucht.</p>

${g.part(null, 'Die Schaltfläche lesen')}
<p>Die Schaltfläche sagt, was mit allen Zeilen passiert, zum Beispiel ${g.w('Check out {0} to {1}', 6, 'Muster GmbH')}, ${g.w('Put {0} on {1}', 5, 'A3')} oder ${g.w('Return {0}', 3)}. Fehlt etwas, steht das dort, zum Beispiel ${g.w('Scan a shelf or enter who gets it')}.</p>

${g.part(null, 'Artikel zurücknehmen')}
<ul>
    <li><strong>Nur ein Teil kommt zurück:</strong> Als Menge die Stücke einstellen, die da sind. Der Rest bleibt ausgeliehen.</li>
    <li><strong>Mehrere Personen haben den Artikel:</strong> Die Zeile fragt ${g.w('Several people have it. Whose is it?')} Auf den Namen tippen.</li>
    <li><strong>In ein anderes Regal:</strong> Der feste Platz bleibt, solange dort noch Stücke liegen. Um ihn zu ändern, auf ${g.w('Move all pieces to {0} instead', '…')} tippen.</li>
</ul>

${g.part(null, 'Kits und Kisten')}
<p>Ein Kit kann nicht in der Liste stehen. In der Meldung auf ${g.w('Open kit')} tippen und das Kit einzeln buchen. Die Teile eines Kits können in der Liste nacheinander zurückkommen. Sind alle Teile zurück, meldet die App das. Zum Abschluss auf ${g.w('Open kit')} tippen und das Kit zurückgeben.</p>
<p>In der Liste sagt das Etikett einer Kiste nur, wohin die Artikel gehen. Um die Kiste selbst umzulagern, zuerst auf ${g.w('One at a time')} tippen.</p>

${g.part(null, 'Wenn etwas nicht klappt')}
<ul>
    <li><strong>Eine Zeile wird rot:</strong> Nichts ist gebucht, auch die anderen Zeilen nicht. Der Grund steht unter der Schaltfläche. Die Zeile berichtigen oder entfernen, dann noch einmal tippen.</li>
    <li><strong>Die Verbindung bricht beim Buchen ab:</strong> Die Liste ist gesperrt, denn sie kann schon gebucht sein. Auf ${g.w('Send again')} tippen. Doppelt gebucht wird sie nie.</li>
    <li><strong>Die Liste soll nicht mehr gebucht werden:</strong> Auf ${g.w('Discard')} tippen. Die App fragt zuerst den Server, ob die Liste schon gebucht ist.</li>
</ul>
<p>Eine gesperrte Liste bleibt 30 Tage auf diesem Gerät, auch nach dem Schließen der Seite. Von selbst wird sie nie gesendet. Senden kann sie nur das Konto, das sie angelegt hat.</p>
${g.warn(html`Eine noch nicht gesendete Liste geht beim Schließen oder Neuladen der Seite verloren. ${g.w('Log out')} am Terminal entfernt auch die eigenen gesperrten Listen. Vorher fragt die App nach.`)}`,
    },
    'scan-tasks': {
        title: 'Eine Ansicht für jede Aufgabe',
        body: (g) => html`
<p>Mit diesem Modul fragen das Scan-Fenster und das ${g.see('terminal', g.w('Terminal'))} zuerst, was ansteht. Danach bedeutet jeder Scan dasselbe. Administratoren, Manager und Mitarbeiter können die Ansichten nutzen.</p>

${g.part(null, 'Eine Ansicht wählen')}
<p>Auf dem Handy unten auf ${g.w('Scan')} tippen, sonst im Feld oben auf ${g.w('Open Camera')} oder ${g.w('Scan several')}. Beim ersten Mal bietet ${g.w('What is next?')} die Ansichten an:</p>
${g.table(['Ansicht', 'Wofür sie da ist'], [
    [g.w('Check Out'), 'Viele Artikel an eine Person ausgeben'],
    [g.w('Check In'), 'Viele Artikel zurücknehmen, ins Lager oder in Prüfung'],
    [g.w('Review'), 'Über zurückgegebene Artikel einzeln entscheiden: in Ordnung oder nicht'],
    [g.w('Parts and software'), html`Teile in ein Gerät einbauen oder ausbauen, und die Software darauf. Ist nur eines der beiden Module eingeschaltet, heißt sie ${g.w('Parts')} oder ${g.w('Software')}`],
    [g.w('Everything'), html`Scannen wie ohne dieses Modul: ${g.w('One at a time')} oder ${g.see('scan-several', g.w('Scan several'))}, wo das Regal oder der Kunde entscheidet, was passiert`],
])}
<p>Beim nächsten Mal öffnet sich dieselbe Ansicht. Jedes Gerät merkt sie sich für jedes Konto. Zum Wechseln auf eine andere Ansicht tippen, auf dem Handy auf ${g.w('Other view')}. Ein Scan wechselt die Ansicht nie.</p>
<p>Solange gescannte Artikel noch nicht gebucht sind, bleibt die Ansicht. Zuerst buchen oder auf ${g.w('Empty the list')} tippen.</p>

${g.part(null, 'Artikel ausgeben')}
${g.steps([
    html`${g.w('Check Out')} öffnen.`,
    html`Die Kundennummer scannen, oder unter ${g.w('Client')} den Kunden oder einen Namen eintragen. Das geht auch nach den Artikeln.`,
    'Die Artikel nacheinander scannen.',
    html`Die große Schaltfläche lesen, zum Beispiel ${g.w('Check out {0} to {1}', 6, 'Muster GmbH')}, und darauf tippen.`,
])}
<p>Zurückgegeben wird hier nie etwas, auch nicht, solange das Feld für den Kunden leer ist. Die Schaltfläche sagt dann ${g.w('Scan or enter who gets it')}.</p>
<p>Wird ein anderer Kunde gescannt, während Artikel warten, fragt die Seite, was gemeint ist. Die Artikel können zuerst ausgeliehen werden, alle an den anderen Kunden gehen, oder nichts ändert sich. Bis zur Antwort zählt kein Scan.</p>

${g.part(null, 'Artikel zurücknehmen')}
${g.steps([
    html`${g.w('Check In')} öffnen.`,
    html`${g.w('Back in stock')} oder ${g.w('Needs a check')} wählen. Gibt es mehrere Prüfplätze, einen davon wählen. Bei jedem steht, wie viele Stücke dort in Prüfung sind. Das Etikett eines Prüfplatzes zu scannen bewirkt dasselbe.`,
    'Die Artikel nacheinander scannen. In jeder Zeile steht, wer den Artikel hatte und seit wann. Von wem er kommt, muss nur gewählt werden, wenn ihn mehrere Personen haben.',
    html`Ist es bei einem Artikel anders, in seiner Zeile auf ${g.w('Needs a check')} tippen.`,
    html`Die große Schaltfläche lesen, zum Beispiel ${g.w('{0} back in stock', 9)}, ${g.w('{0} to check at {1}', 1, 'Werkbank')}, und darauf tippen.`,
])}
<p>Die erste Wahl gilt auch für die vorher gescannten Artikel, eine spätere nur für die folgenden. Der Prüfplatz ist immer einer für die ganze Liste. Ohne ${g.see('check-places', 'einen Prüfplatz')} gibt es nichts zu wählen, und alles geht an seinen festen Platz zurück.</p>
<p>Ein Artikel, der nicht ausgeliehen ist, wird keine Zeile. Mit ${g.w('From the shelf into check')} kann er trotzdem an den Prüfplatz. Ein Gerät kommt mit den Teilen zurück, die darin eingebaut sind.</p>
<p>Was zuerst gewählt ist, legt ein Administrator unter ${g.path('Settings', 'Modules', 'Scan Views')} fest: ${g.w('Ask each time')}, ${g.w('Back in stock')} oder ${g.w('Needs a check')}.</p>

${g.part(null, 'Zurückgegebene Artikel prüfen')}
<p>${g.w('Review')} zeigt alles, was in Prüfung ist, nach Prüfplatz geordnet. Was am längsten wartet, steht oben. Die Ansicht gibt es, solange ${g.see('check-places', 'ein Prüfplatz')} festgelegt oder etwas in Prüfung ist.</p>
${g.steps([
    html`${g.w('Review')} öffnen.`,
    'Einen Artikel scannen oder darauf tippen. Er öffnet sich ganz oben und zeigt, seit wann er wartet, wer ihn hatte, seine Notiz und wie viele Teile eingebaut sind.',
    html`Ist er in Ordnung, auf ${g.w('OK, back to stock')} tippen. Er ist sofort wieder verfügbar, mit den Teilen, die darin eingebaut sind.`,
    html`Sonst auf ${g.w('Not OK')} tippen. Einen Zustand oder einen anderen Prüfplatz wählen oder eine Notiz eintragen und auf ${g.w('Save')} tippen. Er bleibt in Prüfung.`,
])}
<p>Jede Entscheidung wird sofort gebucht. Ein Scan entscheidet nie etwas. Bei mehreren Stück ohne Seriennummer eintragen, wie viele in Ordnung sind.</p>
<p>Hat der Artikel einen Zustand, wird gewählt, ob er ihn behält: ${g.w('OK, remove "{0}"', 'Defekt')} oder ${g.w('OK, keep "{0}"', 'Defekt')}. ${g.w('Undo')} stellt einen Artikel wieder in Prüfung. Wurde ein Zustand entfernt, gibt es das nicht.</p>
<p>Das Etikett eines Prüfplatzes zeigt nur, was dort ist, ein zweiter Scan davon wieder alles. Was schon dort liegt, wo sein Zustand aufbewahrt wird, steht ganz unten unter ${g.w('Set aside with a condition')}.</p>

${g.part(null, 'Teile in ein Gerät einbauen')}
${g.steps([
    html`${g.w('Parts and software')} öffnen. ${g.w('Install parts')} ist gewählt.`,
    html`Das Gerät scannen. Erscheint stattdessen eine Zeile, darin auf ${g.w('This is the device')} tippen.`,
    'Die Teile nacheinander scannen. Das Gerät kann auch nach ihnen gescannt werden.',
    html`Die große Schaltfläche lesen, zum Beispiel ${g.w('Install {0} in {1}', 3, 'Laptop T14 (S/N 5CG123)')}, und darauf tippen.`,
])}
<p>Ein Kundengerät ist immer das Gerät. Das gilt auch für ein Stück, in dem Teile oder Software sind oder dessen Kategorie Software haben kann. Nach dem Buchen bleibt das Gerät für weitere Teile stehen. Das nächste Stück mit Nummer ist dann entweder ein Teil oder das nächste Gerät, und die Zeile fragt danach. Nach 10 Minuten ohne Scan ist das Gerät weg.</p>
<p>Die ${g.see('software', g.w('Software'))} auf dem Gerät steht unter seinem Namen. Änderungen daran werden sofort gespeichert und sind keine Zeile der Liste. Das Terminal zeigt sie nur an.</p>

${g.part(null, 'Teile ausbauen')}
${g.steps([
    html`${g.w('Parts and software')} öffnen und auf ${g.w('Take Out')} tippen.`,
    html`Die Teile scannen. Oder das Gerät scannen und in seiner Liste neben jedem Teil auf ${g.w('Take Out')} tippen.`,
    html`Wie bei ${g.w('Check In')} ${g.w('Back in stock')} oder ${g.w('Needs a check')} wählen und auf die große Schaltfläche tippen.`,
])}
<p>Was für ${g.w('Check In')} als erste Wahl festgelegt ist, ist auch hier zuerst gewählt.</p>
<p>Das geht auch, wenn das Modul ${g.see('installed-parts', g.w('Installed Parts'))} ausgeschaltet ist, solange noch etwas eingebaut ist.</p>

${g.part(null, 'Was nicht in der Liste steht')}
<p>Manche Scans passen nicht, etwa ein schon ausgeliehener Artikel, ein Kit oder ein unbekannter Code. Unter der Liste stehen sie bei ${g.w('Not in the list')}, mit dem Grund. Die anderen Artikel lassen sich buchen, und die Namen bleiben danach stehen. Das Kreuz entfernt einen.</p>
<p>${g.w('Details')} öffnet die Karte eines Artikels über der Liste. ${g.w('Back to {0}', 'Ausleihen')} oder der nächste Scan führt dorthin zurück.</p>`,
    },
};
