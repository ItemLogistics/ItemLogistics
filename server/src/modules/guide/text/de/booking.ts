// The user guide in German, chapter "Lending and using" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const booking: ChapterText<'booking'> = {
    title: 'Ausleihen und verbrauchen',
    checkout: {
        title: 'Ausleihen und zurückgeben',
        body: (g) => html`
<p>Mehrwegartikel werden an einen Kunden ausgeliehen und kommen später zurück. Administratoren, Manager und Mitarbeiter leihen aus und nehmen zurück. Betrachter sehen nur, wer was hat. Für Verbrauchsartikel siehe ${g.see('consumables')}, für Kits siehe ${g.see('kits')}.</p>

${g.part(null, 'Einen Artikel ausleihen')}
${g.steps([
    'Den Artikel scannen oder in einer Liste anklicken. Er öffnet sich.',
    html`In das Feld ${g.w('Client')} einen Namen oder eine Kundennummer eingeben und den Kunden aus der Liste wählen.`,
    html`${g.w('Qty')} einstellen. Notizen sind freiwillig.`,
    html`Auf ${g.w('Check Out')} klicken oder Enter drücken.`,
])}
<p>Steht der Kunde noch nicht in der Liste, unter dem Feld ${g.w('Create “{0}”', '…')} wählen. Mehrere Artikel nacheinander für einen Kunden: siehe ${g.see('pick-client')}, für einen ganzen Stapel ${g.see('scan-tasks')}.</p>
<p>Die Stücke sind jetzt nicht mehr verfügbar. Unter ${g.w('Active Checkouts')} steht, wer sie hat und seit wie vielen Tagen.</p>
<p>Haben die Stücke eines Artikels ${g.see('serial-numbers', 'eigene Seriennummern')}, zuerst das Stück wählen: seine Nummer scannen oder in der Liste ${g.w('Serial numbers')} neben dem Stück auf ${g.w('Check Out')} klicken. Danach wie oben den Kunden wählen und ausleihen. Die Menge ist dabei immer 1.</p>

${g.part(null, 'Einen Artikel zurückgeben')}
${g.steps([
    'Den Artikel scannen oder in einer Liste anklicken.',
    html`Unter ${g.w('Active Checkouts')} den Kunden suchen. ${g.w('Show all {0}', '…')} zeigt den Rest einer langen Liste.`,
    html`Gibt es etwas zu vermerken, neben dem Eintrag in ${g.w('Notes')} schreiben.`,
    html`Auf ${g.w('Check In')} klicken.`,
])}
<p>Was überfällig ist, lässt sich auch auf der Seite ${g.see('dashboard', g.w('Dashboard'))} zurückgeben, mit der Schaltfläche in der Zeile. Kommt nur ein Teil der Stücke zurück, siehe ${g.see('scan-several')}. Für einen ganzen Stapel gibt es die Ansicht ${g.see('scan-tasks', g.w('Check In'))}. Ein Artikel, der erst geprüft werden muss, kann an ${g.see('check-places', 'einem Prüfplatz')} warten. ${g.w('OK, back to stock')} gibt ihn wieder frei.</p>
<p>Wurde ${g.w('Check In')} aus Versehen angeklickt, gleich in der Meldung auf ${g.w('Undo')} klicken. Die Meldung verschwindet nach wenigen Sekunden. Nach einer Rückgabe auf der Seite ${g.w('Dashboard')} bleibt die Schaltfläche in der Zeile, solange die Seite offen ist, höchstens 10 Minuten. Bei Teilen eines Kits gibt es kein ${g.w('Undo')}. Im Scan-Fenster und am ${g.w('Terminal')} gibt es das nur bei einem Stück mit Seriennummer.</p>

${g.part(null, 'Wenn etwas verloren geht')}
<p>Kommt ein Artikel nicht zurück, klickt ein Administrator oder Manager neben der Ausleihe auf ${g.w('Mark Lost')} und bestätigt die Rückfrage. Die Stücke wechseln dann von ${g.w('Active Checkouts')} zu ${g.w('Lost Items')}. Danach gibt es zwei Möglichkeiten:</p>
<ul>
    <li>${g.w('Mark Found')}: Der Artikel ist wieder da. Er gilt wieder als an denselben Kunden ausgeliehen. Liegt er schon wieder im Regal, auch auf ${g.w('Check In')} klicken.</li>
    <li>${g.w('Write off')}: Der Artikel bleibt verloren. Die Gesamtmenge sinkt um diese Stücke. Hat der Artikel freie Stücke mit Seriennummer, fragt die App zuerst, welches es ist.</li>
</ul>
${g.warn('Das Abschreiben lässt sich nicht rückgängig machen. Taucht der Artikel doch noch auf, die Menge von Hand erhöhen.')}
<p>${g.path('Reports', 'Lost Items')} zeigt, was verloren ist und was abgeschrieben wurde. Ein defektes Stück ist nicht verloren: Es lässt sich direkt abschreiben, siehe ${g.see('broken-pieces')}.</p>`,
    },
    consumables: {
        title: 'Verbrauchen und auffüllen',
        body: (g) => html`
<p>Verbrauchsartikel kommen nicht zurück, zum Beispiel Kabelbinder oder Batterien. Administratoren, Manager und Mitarbeiter entnehmen sie dem Lager. Auffüllen können nur Administratoren und Manager.</p>

${g.part(null, 'Einen Artikel verbrauchen')}
${g.steps([
    'Den Artikel scannen oder in einer Liste anklicken. Er öffnet sich.',
    html`Unter ${g.w('Adjust Stock')} die ${g.w('Qty')} einstellen. Notizen sind freiwillig.`,
    html`Auf ${g.w('Consume stock')} klicken oder Enter drücken.`,
])}
<p>Soll festgehalten werden, für wen die Stücke sind, vorher mit ${g.w('Pick a client first')} den Kunden wählen. Im Verlauf des Kunden sind sie dann aufgeführt.</p>

${g.part(null, 'Den Bestand auffüllen')}
${g.steps([
    'Den Artikel öffnen.',
    html`Bei ${g.w('Qty')} die Zahl der neuen Stücke einstellen.`,
    html`Auf ${g.w('Refill')} klicken.`,
])}
<p>Die Zahl unter ${g.w('In Stock')} ändert sich sofort. Sinkt sie auf die Mindestmenge, erscheint der Artikel als ${g.w('Low Stock')}. Solche Artikel stehen auf der Seite ${g.see('dashboard', g.w('Dashboard'))}, mit der Schaltfläche ${g.w('Refill')} in der Zeile.</p>`,
    },
    clients: {
        title: 'Kunden',
        body: (g) => html`
<p>Auf der Seite ${g.w('Clients')} stehen alle, die etwas ausleihen. Nachsehen können dort alle. Administratoren und Manager legen Kunden an, ändern, importieren und löschen sie.</p>

${g.part(null, 'Einen Kunden finden')}
<p>Nach Name, Telefon oder Kundennummer suchen. Ein Klick auf eine Zeile öffnet den Kunden mit allen Angaben. Zum Anrufen auf die Telefonnummer tippen.</p>

${g.part(null, 'Was ein Kunde hatte')}
<p>${g.w('Checkout History')} im Fenster des Kunden zeigt alle Ausleihen. Solange es keine gibt, fehlt dieser Teil. Die Schaltflächen über der Liste zeigen nur eine Art:</p>
<ul>
    <li>${g.w('Checked out')}: noch beim Kunden</li>
    <li>${g.w('Returned')}: wieder zurück</li>
    <li>${g.w('Lost')} und ${g.w('Written off')}: nicht zurückgekommen</li>
    <li>${g.w('Used')}: Verbrauchsartikel, die für den Kunden gebucht wurden</li>
</ul>
<p>${g.w('Export CSV')} speichert, was die Liste zeigt.</p>
<p>Was für den Kunden bereitgelegt und noch nicht übergeben ist, steht darüber unter ${g.w('Prepared Orders')}. Ein Klick darauf öffnet es, siehe ${g.see('prepared-orders')}.</p>
<p>Ist das Modul für ${g.see('contracts')} eingeschaltet und gibt es welche, zeigt das Fenster auch, was mit dem Kunden vereinbart ist. Administratoren und Manager legen dort weitere an.</p>
${g.picture('client', 'Das Fenster eines Kunden mit ausgeliehenen und zurückgegebenen Artikeln')}

${g.part('pick-client', 'Den Kunden zuerst wählen')}
<p>Bekommt ein Kunde mehrere Artikel, den Kunden vor den Artikeln wählen. Das geht für Administratoren, Manager und Mitarbeiter, auch am ${g.see('terminal', g.w('Terminal'))}.</p>
${g.steps([
    html`Die Kundennummer scannen. Oder den Namen in das Feld ganz oben eingeben und den Kunden anklicken. Auf der Seite ${g.w('Inventory')} sucht das Feld zuerst nach Artikeln. Dort die Nummer scannen oder eine andere Seite öffnen. Im Scan-Fenster und am Terminal geht es mit ${g.w('Pick a client first')}. Die Leiste ${g.w('For: {0}', '…')} zeigt dann den Kunden.`,
    'Einen Artikel scannen. Der Kunde ist schon eingetragen.',
    html`Die Menge einstellen und auf ${g.w('Check Out')} klicken, bei einem Verbrauchsartikel auf ${g.w('Consume stock')}. Im Scan-Fenster ist ${g.w('Check out to {0}', '…')} die Schaltfläche dafür.`,
    'Mit dem nächsten Artikel weitermachen. Am Ende in der Leiste auf das ✕ klicken.',
])}
<p>Eine andere Kundennummer wechselt den Kunden. Nach 10 Minuten ohne Scan und ohne Buchung ist der Kunde nicht mehr ausgewählt. Die Kundennummer lässt sich auch nach dem Artikel scannen: Dann sind dieser Artikel und alle weiteren für diesen Kunden. Gehört ein Code zu einem Artikel und zu einem Kunden, fragt die App, was gemeint ist.</p>

${g.part(null, 'Einen Kunden anlegen oder ändern')}
${g.steps([
    html`Auf ${g.w('Add Client')} klicken. Zum Ändern die Zeile des Kunden und dann ${g.w('Edit')} anklicken.`,
    'Den Vornamen eingeben. Alle anderen Felder sind freiwillig.',
    html`Auf ${g.w('Save')} klicken.`,
])}
<p>Jede ${g.w('Customer number')} gibt es nur einmal. Groß- und Kleinschreibung spielt keine Rolle. Beim Ausleihen können auch Mitarbeiter einen Kunden mit seinem Namen anlegen.</p>

${g.part(null, 'Kunden importieren')}
${g.steps([
    'Eine CSV-Datei vorbereiten. Die erste Zeile nennt die Spalten.',
    html`Auf ${g.w('Import')} klicken und die Datei wählen.`,
    html`Im Fenster auf ${g.w('Import')} klicken und die Meldung lesen.`,
])}
${g.code('FirstName,LastName,Number,Phone,Email,DateOfBirth,Address,Notes')}
<p>Nur ein Name ist nötig. Auch eine einzige Spalte ${g.file('Name')} reicht. ${g.file('Number')} ist die Kundennummer. Deutsche Spaltennamen gehen auch: ${g.file('Vorname')}, ${g.file('Nachname')}, ${g.file('Kundennummer')} oder ${g.file('Nummer')}, ${g.file('Telefon')}, ${g.file('E-Mail')}, ${g.file('Geburtsdatum')}, ${g.file('Adresse')} und ${g.file('Notizen')}.</p>
<ul>
    <li>Ein Geburtsdatum kann so aussehen: <code>1990-04-02</code>, <code>4/2/1990</code> (Monat zuerst) oder <code>2.4.1990</code> (Tag zuerst).</li>
    <li>Ein Kunde, dessen Name schon vorhanden ist, wird übersprungen.</li>
    <li>Die Meldung nennt die Zeilen, die nicht importiert wurden, und die Spalten, die nicht verwendet wurden. Alle anderen Zeilen werden importiert.</li>
    <li>Womit die Spalten getrennt sind und wie die Datei gespeichert wird, steht unter ${g.see('csv')}.</li>
</ul>

${g.part(null, 'Einen Kunden löschen')}
<p>Auf die Zeile klicken, dann auf ${g.w('Delete')}, und bestätigen. Bei den Ausleihen bleibt der Name des Kunden stehen.</p>`,
    },
    'prepared-orders': {
        title: 'Bereitstellungen',
        body: (g) => html`
<p>Mit einer Bereitstellung werden Artikel für einen Kunden einige Tage vor der Übergabe bereitgelegt. Bis dahin kann sie niemand anders nehmen. Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Prepared Orders')} ein. Administratoren, Manager und Mitarbeiter arbeiten mit Bereitstellungen. Betrachter können sie ansehen.</p>

${g.part(null, 'Eine Bereitstellung anlegen')}
${g.steps([
    html`${g.w('Prepared Orders')} öffnen und auf ${g.w('New prepared order')} klicken.`,
    html`Unter ${g.w('For')} den Kunden wählen oder einen Namen eingeben.`,
    html`Falls es hilft, unter ${g.w('Wanted')} notieren, was der Kunde möchte, und den ${g.w('Location')} wählen, an dem die Sachen stehen werden. Sein Etikett lässt sich in das Feld scannen.`,
    html`Unter ${g.w('Review on')} den Tag wählen, an dem jemand wieder danach sehen soll.`,
    html`Auf ${g.w('Save')} klicken.`,
])}

${g.part(null, 'Artikel bereitlegen')}
<p>Ist die Bereitstellung gespeichert, ein Etikett nach dem anderen scannen. Jeder Scan legt sofort ein Stück bereit. Ein Artikel lässt sich auch in das Feld eintippen, oder die Kamera liest sein Etikett.</p>
<ul>
    <li><strong>Mehrere gleiche:</strong> das Etikett für jedes Stück einmal scannen, oder neben der Antwort die Zahl eingeben und auf ${g.w('Set')} klicken.</li>
    <li><strong>Mit Seriennummer:</strong> die Nummer des Stücks scannen. Kann die App nicht wissen, wo das Stück war, fragt sie nach. Die Frage bleibt stehen, bis sie beantwortet ist. Das Scannen kann weitergehen.</li>
    <li><strong>In Prüfung:</strong> Ein Stück mit Seriennummer wird an seinem Prüfplatz freigegeben, und die Antwort sagt, wo es war.</li>
    <li><strong>Zu viel:</strong> ${g.w('Put back')} neben der Zeile bringt es an seinen festen Platz zurück.</li>
</ul>
<p>Ist alles da, ${g.w('Ready to hand over')} anhaken. Wird etwas zurückgelegt, verschwindet das Häkchen.</p>
${g.note(html`Was bereitgelegt ist, ist nicht verfügbar, aber auch nicht ausgeliehen: Es wird nie als Ausleihe überfällig. Der Artikel, das Scan-Fenster und die Berichte zeigen, in welcher Bereitstellung es ist. Zum Buchen dort auf ${g.w('Open prepared order')} klicken.`)}

${g.part(null, 'Übergeben')}
${g.steps([
    html`Die Bereitstellung öffnen und auf ${g.w('Hand over')} klicken.`,
    'Den Kunden und die Zeilen prüfen. Um nur einen Teil zu übergeben, Häkchen entfernen oder Zahlen verringern. Der Rest bleibt in der Bereitstellung.',
    html`Noch einmal auf ${g.w('Hand over')} klicken.`,
])}
<p>Mehrwegartikel sind jetzt normale Ausleihen des Kunden, siehe ${g.see('checkout')}. Verbrauchsartikel zählen ab jetzt als verbraucht. Ist nichts mehr in der Bereitstellung, ist sie beendet. ${g.w('Ended')} über der Liste zeigt die letzten 100 davon, mit ihrem Inhalt.</p>

${g.part(null, 'Wenn niemand kommt')}
<p>Ab dem Tag der Wiedervorlage steht die Bereitstellung oben in der Liste, mit ${g.w('Review today')} und später ${g.w('Overdue')}. Die ${g.see('dashboard', g.w('Dashboard'))} zeigt sie unter ${g.w('Overdue prepared orders')}. Dann einen späteren Tag wählen oder sie beenden: ${g.w('Cancel prepared order')} bringt alles an seinen festen Platz zurück. Für das, was zurückkommt, lässt sich auch ein anderer Lagerort wählen. Nur Stücke mit Seriennummer bekommen ihn, und an einem Prüfplatz kommen alle Mehrwegartikel in Prüfung. Teile, die in einem Gerät eingebaut sind, bleiben eingebaut.</p>
<p>Wurde schon ein Teil übergeben, heißt die Schaltfläche ${g.w('Finish prepared order')}. Was übergeben wurde, bleibt beim Kunden.</p>

${g.part(null, 'Das Modul ausschalten')}
<p>Danach lässt sich nichts Neues mehr bereitlegen. Solange eine Bereitstellung offen ist, bleibt die Seite da, damit sie übergeben oder storniert werden kann. Vor der Rückkehr zu einer älteren Version der App siehe ${g.see('updates')}.</p>`,
    },
    contracts: {
        title: 'Verträge',
        body: (g) => html`
<p>Manche Kunden bekommen mehr als Geräte: Wartung, Softwareupdates oder eine zugesagte Reaktionszeit. Auf der Seite ${g.w('Contracts')} steht, was mit jedem Kunden vereinbart ist. Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Contracts')} ein und kann ihm dort einen anderen Namen geben. So heißen dann auch die Seite, der Eintrag im Menü und der Teil im Fenster eines Kunden. Nachsehen können alle. Administratoren und Manager legen Einträge an, ändern und löschen sie.</p>

${g.part(null, 'Einen Eintrag anlegen')}
${g.steps([
    html`${g.w('Contracts')} öffnen und auf ${g.w('Add entry')} klicken.`,
    html`Den Kunden wählen oder seine Kundennummer scannen.`,
    html`Einen ${g.w('Name')} eingeben, etwa „Wartung“. Schon verwendete Namen werden vorgeschlagen.`,
    html`Falls bekannt, ${g.w('Number')}, ${g.w('Start')}, ${g.w('End')} und ${g.w('Notes')} ausfüllen.`,
    html`Auf ${g.w('Save')} klicken.`,
])}
<p>Ohne Ende läuft der Eintrag unbefristet. Der Kunde eines Eintrags lässt sich später nicht ändern. Für eine Verlängerung einen neuen Eintrag anlegen. Er kann denselben Namen haben.</p>

${g.part(null, 'Bei einer Ausleihe auswählen')}
<p>Sobald der Kunde feststeht und einen Eintrag hat, der nicht beendet ist, erscheint unter dem Kunden ein Feld mit dem Namen des Moduls. Dort den Eintrag wählen, zu dem die Ausleihe gehört, oder es bei ${g.w('No entry')} lassen. Aufgehalten wird eine Ausleihe dadurch nie. Bleibt ein Kunde für die nächsten Artikel gemerkt, bleibt auch die Auswahl.</p>
<p>Das Feld gibt es überall, wo etwas herausgeht: am Artikel und am Kit, beim Scannen, am Terminal und bei der Übergabe einer Bereitstellung. Verbrauchsartikel allein haben keines. Danach steht der Eintrag an der Ausleihe, im Fenster des Kunden und in der Übersicht.</p>

${g.part(null, 'Was schon ausgeliehen ist')}
<p>Dafür muss nichts zurückkommen. Administratoren, Manager und Mitarbeiter können den Eintrag auch später wählen:</p>
<ul>
    <li>Für eine Ausleihe den Artikel öffnen und daneben auf ${g.w('Assign entry')} klicken. ${g.w('No entry')} nimmt den Eintrag wieder weg.</li>
    <li>Für mehrere auf einmal den Eintrag öffnen und auf ${g.w('Assign checkouts')} klicken. Ankreuzen, was dazugehört, und auf ${g.w('Save')} klicken.</li>
</ul>
<p>Bei einer Verlängerung zuerst den neuen Eintrag anlegen, dann dort ${g.w('Assign checkouts')} benutzen. ${g.w('Out under it')} im Fenster eines Eintrags zeigt, was dazu beim Kunden ist und was verloren ging. Daneben führt ${g.w('Show in the report')} Administratoren, Manager und Betrachter zu allen Ausleihen des Eintrags, auch den beendeten, siehe ${g.see('reports')}.</p>

${g.part(null, 'Was noch läuft')}
<p>Die Liste zeigt, was nicht beendet ist, das früheste Ende zuerst. Was beendet ist, bleibt ganz oben, solange dazu noch etwas ausgeliehen ist. ${g.w('Ended')} oder ${g.w('Everything')} rechts zeigt den Rest. Suchen lässt sich nach Name, Nummer oder Kunde.</p>
<ul>
    <li>${g.w('Not started yet')}: beginnt erst noch</li>
    <li>${g.w('Active')}: läuft heute</li>
    <li>${g.w('Ends soon')}: endet innerhalb von 30 Tagen</li>
    <li>${g.w('Ended')}: der letzte Tag ist vorbei</li>
</ul>
<p>Auch das Fenster eines Kunden zeigt seine Einträge, siehe ${g.see('clients')}. Ein Klick darauf öffnet den Eintrag.</p>
${g.note(html`Wird ein Kunde gelöscht, werden seine Einträge mitgelöscht. Die Frage davor nennt ihre Zahl. Ein Eintrag, zu dem Ausleihen gehören, lässt sich einzeln nicht löschen. Stattdessen ein Ende eintragen.`)}`,
    },
};
