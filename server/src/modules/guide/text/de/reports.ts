// The user guide in German, chapter "Reports and CSV" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const reports: ChapterText<'reports'> = {
    title: 'Berichte und CSV',
    reports: {
        title: 'Berichte',
        body: (g) => html`
<p>Die Berichte zeigen, was auf Lager ist, wer was hat und was passiert ist. Administratoren, Manager und Betrachter können sie öffnen.</p>
${g.steps([
    html`Auf ${g.w('Reports')} klicken. Auf dem Handy steht der Punkt unter ${g.w('Menu')}.`,
    'Links den Bericht auswählen. Auf dem Handy steht die Auswahl über dem Bericht.',
    'Die Liste mit den Feldern darüber eingrenzen.',
])}
${g.table(['Bericht', 'Was er zeigt'], [
    [g.w('Stock Levels'), html`Alle Artikel mit Menge, verfügbarer Zahl, Lagerort und Ablaufdatum. ${g.w('Low Stock Only')} zeigt nur, was nachbestellt werden muss.`],
    [g.w('Checked Out'), 'Wer was hat und seit wann. Auch frühere Ausleihen stehen hier, siehe unten.'],
    [g.w('Lost Items'), html`Was verloren ist und wer es zuletzt hatte. ${g.w('Written off')} zeigt, was wann und von wem abgeschrieben wurde, auch was ${g.see('broken-pieces', 'nicht verloren war')}.`],
    [g.w('Take Inventory'), 'Eine Liste zum Ausdrucken für die Zählung im Lager, siehe unten.'],
    [g.w('Serial numbers'), html`Jedes Stück mit einer Seriennummer: wohin es gehört, sein Status und wer es hat. Den Bericht gibt es nur, solange das Modul ${g.see('additional-number')} eingeschaltet ist oder es ${g.see('conditions')} gibt.`],
    [g.w('Software'), html`Welche ${g.see('software', 'Software und welche Lizenzen')} auf welchem Gerät sind, siehe unten. Den Bericht gibt es nur, solange dieses Modul eingeschaltet ist und einen Eintrag hat.`],
    [g.w('Incomplete Kits'), html`Welche ${g.see('kits', 'Kits sich gerade nicht zusammenstellen lassen')} und was dafür fehlt.`],
    [g.w('Reconciliation'), html`Zurückgegebene Kits, deren Verbrauchsartikel noch nicht gezählt sind. Administratoren und Manager zählen sie mit ${g.w('Reconcile')}. Den Bericht gibt es nur, solange ${g.see('kits', 'das Zählen')} eingeschaltet ist.`],
    [g.w('Expiry'), 'Was abgelaufen ist und was in den nächsten 90 Tagen abläuft.'],
    [g.w('Barcode Sheet'), html`${g.see('labels', 'Etiketten für Artikel, Lagerorte und Seriennummern')}.`],
    [g.w('Activity Log'), 'Wer wann was getan hat: die letzten 500 Einträge oder alle Einträge eines Zeitraums.'],
    [g.w('Valuation'), html`Was der Bestand wert ist, siehe ${g.see('cost-valuation')}. Nur für Administratoren und Manager.`],
    [g.w('Forecast'), html`Wann Verbrauchsartikel leer sind, siehe ${g.see('forecasting')}. Nur für Administratoren und Manager.`],
    [g.w('Maintenance Due'), html`Artikel, deren Wartung fällig oder überfällig ist, und Artikel in Wartung, siehe ${g.see('maintenance')}.`],
    [g.w('Jobs'), html`Was für jeden Auftrag verbraucht und ausgeliehen wurde, siehe ${g.see('job-numbers')}.`],
    [g.w('Audit history'), html`Wer was geändert hat, mit dem alten und dem neuen Wert, siehe ${g.see('audit-history')}. Nur für Administratoren.`],
])}
<p>Manche Berichte gehören zu einem ${g.see('modules', 'Modul')}. Es gibt sie nur, solange das Modul eingeschaltet ist.</p>

${g.part(null, 'Eine Ausleihe finden')}
${g.steps([
    html`${g.path('Reports', 'Checked Out')} öffnen.`,
    html`Unter ${g.w('Show')} auswählen, was in der Liste stehen soll: was gerade ausgeliehen ist, was zurückgegeben, verloren oder abgeschrieben ist, oder ${g.w('Everything')}.`,
    html`Einen Kunden auswählen oder in ${g.w('Item or person')} etwas eingeben. Ein Teil des Namens genügt. Auch SKU, Seriennummer, Lagerort, Auftragsnummer und der Name eines ${g.see('contracts', 'Vertrags')} werden gefunden.`,
    html`Auf ${g.w('Apply')} klicken.`,
])}
<p>Die Listen der beendeten Ausleihen beginnen mit den letzten 30 Tagen. Für eine frühere Zeit ${g.w('Ended from')} und ${g.w('To')} ändern.</p>
<p>Was länger als 7 Tage ausgeliehen ist, wird als überfällig markiert. Stücke ${g.see('check-places', 'in Prüfung')} sind nie überfällig.</p>
<p>Sobald es ${g.see('contracts')} gibt, zeigt ein Feld mit dem Namen dieses Moduls nur, was zu einem davon gehört, mit ${g.w('With any entry')} alles, was zu irgendeinem gehört. Was in einem Gerät steckt (${g.w('Installed')}), gehört zum selben wie die Ausleihe des Geräts. Nach dem Ausbau eines Teils ist das nicht mehr bekannt.</p>

${g.part(null, 'Den Bestand zählen')}
${g.steps([
    html`${g.path('Reports', 'Take Inventory')} öffnen. Um nur einen Teil zu zählen, die Art oder den Lagerort auswählen. Zu einem Regal gehört auch, was in den Kisten darauf liegt.`,
    html`Auf ${g.w('Print')} klicken. Auf dem Papier sind leere Spalten für die gezählte Menge und für Notizen.`,
    html`Zählen. Im Regal sollten so viele Stücke liegen, wie unter ${g.w('Available')} stehen.`,
    html`Eine falsche Zahl beim Artikel berichtigen, siehe ${g.see('editing-items')}.`,
])}
<p>Manche Stücke haben ein eigenes Regal. Es steht unter dem Lagerort, mit der Zahl der Stücke, die dorthin gehören.</p>
<p>Was ${g.see('prepared-orders', 'in einer Bereitstellung')} bereitgelegt ist, liegt nicht im Regal. In der Liste steht unter ${g.w('Available')} die Zeile ${g.w('Set aside: {0}', '…')}. Diese Stücke am Lagerort der Bereitstellung zählen. Die Menge eines Verbrauchsartikels ist nur das, was im Regal liegt. Bereitgelegtes also nicht dazuzählen.</p>

${g.part(null, 'Software und Lizenzen in einer Liste')}
<p>${g.path('Reports', 'Software')} hat eine Zeile für jeden Eintrag und jedes Gerät, auf dem er ist. Ein Eintrag auf keinem Gerät hat eine Zeile. ${g.w('Search')} findet den Namen des Eintrags und auch das Gerät: Artikel, SKU, Seriennummer, Lagerort und wer es hat. ${g.w('With free seats')} unter ${g.w('Show')} zeigt die Lizenzen, die noch vergeben werden können. Was abgelaufen und auf keinem Gerät ist, steht nur unter ${g.w('Expired')} und ${g.w('Everything')}. Die Lizenzschlüssel stehen nicht im Bericht.</p>

${g.part(null, 'Drucken und als Datei speichern')}
<p>${g.w('Print')} druckt die gefilterte Liste mit allen Seiten. Der gesetzte Filter steht darüber.</p>
<p>${g.w('Export CSV')} speichert die Liste als Datei für eine Tabellenkalkulation. Die Schaltfläche gibt es bei ${g.w('Checked Out')}, ${g.w('Lost Items')}, ${g.w('Serial numbers')}, ${g.w('Software')} und ${g.w('Jobs')}. Bei ${g.w('Lost Items')} ändert das Suchfeld die Datei nicht. Administratoren können damit auch den Bericht ${g.w('Audit history')} speichern, solange das Modul dafür eingeschaltet ist. Die übrigen Berichte haben ${g.w('Export inventory (CSV)')}. Damit werden immer alle Artikel gespeichert, siehe ${g.see('csv')}.</p>

${g.part(null, 'Die Berichte ausschalten')}
<p>Ein Administrator kann die Berichte unter ${g.path('Settings', 'Modules', 'Reports')} ausschalten. Dann verschwinden alle Berichte, auch der Export des Inventars und die Etiketten. Gelöscht wird nichts, und das Protokoll läuft weiter. Die Übersicht zeigt weiterhin die letzten Einträge, das Fenster eines Kunden seine Ausleihen.</p>`,
    },
    'audit-history': {
        title: 'Änderungsnachweis',
        body: (g) => html`
<p>Der Änderungsnachweis zeichnet auf, wer wann was geändert hat, mit dem alten und dem neuen Wert. In der App kann niemand einen Eintrag ändern. Das Modul ist von Anfang an eingeschaltet.</p>

${g.part(null, 'Eine Änderung finden')}
${g.steps([
    html`Als Administrator ${g.path('Reports', 'Audit history')} öffnen.`,
    html`Mit ${g.w('From')} und ${g.w('To')} die Zeit auswählen. Die übrigen Felder grenzen die Liste auf einen Benutzer, eine Art von Einträgen oder einen Artikel ein.`,
    html`Auf ${g.w('Apply')} klicken.`,
])}
<p>Administratoren und Manager finden die Änderungen eines einzelnen Artikels auch in seinem Fenster, auf dem Reiter ${g.w('History')}.</p>
<p>Ein Eintrag nennt auch, woher die Änderung kam, zum Beispiel vom Terminal oder von einer Seite. Das ist eine Angabe des Browsers. Der Benutzer ist das angemeldete Konto. Wer sich ein Passwort teilt, teilt sich auch die Einträge.</p>

${g.part(null, 'Prüfen, ob etwas verändert wurde')}
<p>Jeder Eintrag hat einen Prüfwert, der aus seinem Inhalt und dem Eintrag davor entsteht. So findet die Prüfung einen Eintrag, den jemand in der Datei der Datenbank geändert oder entfernt hat.</p>
${g.steps([
    html`Als Administrator ${g.path('Settings', 'Modules', 'Audit History')} öffnen.`,
    html`Auf ${g.w('Check now')} klicken. Bei vielen Einträgen kann das eine Minute dauern.`,
    'Die Antwort lesen. Darin steht, wie viele Einträge geprüft wurden, welcher als erster einen Fehler hat und ob alte Einträge gelöscht wurden.',
])}
<p>Auch die Prüfung ist ein Eintrag im Nachweis. So ist später zu sehen, wer geprüft hat und was dabei herauskam.</p>

${g.part(null, 'Was der Nachweis nicht beweisen kann')}
<ul>
    <li><strong>Wer den Server verwaltet,</strong> könnte den ganzen Nachweis neu schreiben, mit passenden Prüfwerten. Keine Software auf demselben Server verhindert das. Dagegen helfen Nummer und Prüfwert des letzten Eintrags an einem Ort, an dem diese Person sie nicht ändern kann. Beides steht in jeder Datei aus ${g.w('Export CSV')} und auf jedem Ausdruck mit ${g.w('Print')}.</li>
    <li><strong>Änderungen an der App vorbei</strong> werden nicht aufgezeichnet, zum Beispiel ein Befehl direkt an die Datei der Datenbank.</li>
</ul>
<p>Zum Vergleichen im Bericht die Zeit des notierten Eintrags auswählen und auf ${g.w('Export CSV')} klicken. In der Spalte ${g.file('Entry')} stehen die Nummern, in der Spalte ${g.file('Hash')} die Prüfwerte. Ein anderer Prüfwert oder eine fehlende Nummer bedeutet, dass der Nachweis verändert wurde. Ausnahmen: Seitdem wurde eine Sicherung eingespielt, oder der Eintrag wurde nach Ablauf der Aufbewahrungszeit gelöscht.</p>

${g.part(null, 'Wie lange Einträge bleiben')}
<p>Einträge bleiben unbegrenzt, außer ein Administrator wählt unter ${g.path('Settings', 'Modules', 'Audit History')} eine Zahl von Jahren. Dann löscht der Server die älteren einmal am Tag. Das lässt sich nicht rückgängig machen. Ein eigener Eintrag sagt, wie viele gelöscht wurden.</p>
<p>Wird ein Kunde oder ein Konto gelöscht, bleiben die Einträge, aber die Namen und Werte dieser Person werden daraus entfernt.</p>
<p>Solange das Modul ausgeschaltet ist, wird nichts aufgezeichnet. Vorhandene Einträge bleiben, und auch das Aus- und Einschalten wird aufgezeichnet.</p>`,
    },
    csv: {
        title: 'CSV-Import und -Export',
        body: (g) => html`
<p>Eine CSV-Datei ist eine Tabelle, die jede Tabellenkalkulation öffnen kann. Damit lassen sich viele Artikel auf einmal anlegen und alle Artikel als Liste speichern.</p>

${g.part(null, 'Exportieren')}
<p>Administratoren, Manager und Betrachter öffnen ${g.w('Reports')} und klicken auf ${g.w('Export inventory (CSV)')}. In der Datei stehen alle Artikel. Manche Berichte haben stattdessen ${g.w('Export CSV')}. Damit wird die Liste des Berichts gespeichert. Die Ausleihen eines Kunden lassen sich im Fenster des Kunden speichern, auch von Mitarbeitern.</p>
<p>Die Überschriften in den Dateien sind immer englisch. Nur die Spalten der ${g.see('additional-number')} und der Verträge können einen Namen haben, den ein Administrator gewählt hat. Solange es ${g.see('conditions')} gibt, steht der Zustand jedes Stücks bei ${g.w('Serial numbers')} und ${g.w('Lost Items')} in der letzten Spalte. <code>CheckPlace</code> in der Datei von ${g.w('Checked Out')} ist der Prüfplatz von allem, was in Prüfung ist. Solange es ${g.see('contracts')} gibt, steht in dieser Datei und in der eines Kunden in der letzten Spalte, zu welchem die Ausleihe gehört. Die Spalte heißt ${g.file('Contract')} oder so, wie ein Administrator das Modul genannt hat. In der Datei von ${g.w('Software')} ist ${g.file('Used')} die Zahl aller Geräte, auf denen ein Eintrag ist. In jeder Zeile des Eintrags steht dieselbe Zahl, deshalb die Spalte nicht zusammenzählen. Zwischen den Spalten stehen Kommas. In den Listen der Berichte und eines Kunden sind es Semikolons, wenn die App auf Deutsch angezeigt wird.</p>
${g.note(html`Beginnt eine Zelle mit <code>=</code>, <code>+</code>, <code>-</code> oder <code>@</code>, steht in der Datei ein Apostroph davor. So hält keine Tabellenkalkulation sie für eine Formel. Der Import entfernt ihn wieder.`)}

${g.part(null, 'Importieren')}
<p>Administratoren und Manager können Artikel importieren. Jede Zeile wird ein neuer Artikel. Vorhandene Artikel werden nicht geändert: Wird eine Datei zweimal importiert, ist alles doppelt da.</p>
${g.steps([
    html`Eine Datei mit diesen Überschriften in der ersten Zeile vorbereiten. Zwischen den Spalten können Kommas oder Semikolons stehen.${g.code('Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags,SerialNumbers')}`,
    html`${g.w('Inventory')} öffnen und auf ${g.w('Import')} klicken.`,
    html`Unter ${g.w('CSV File')} die Datei auswählen.`,
    html`Sollen Artikel ohne SKU eine bekommen, ${g.w('Give a number to entries without one')} ankreuzen. Das Feld gibt es nur mit ${g.see('number-templates', 'Nummernvorlagen für Artikel')}. Eine Nummer bekommt ein Artikel nur, wenn seine Kategorie eine Vorlage hat.`,
    html`Auf ${g.w('Import')} klicken. Eine Meldung zeigt, wie viele Artikel angelegt wurden, und nennt die ersten fünf fehlerhaften Zeilen mit dem Grund.`,
])}
${g.table(['Spalte', 'Pflicht', 'Was hineingehört'], [
    [g.file('Type'), 'Ja', html`${g.file('Reusable')} oder ${g.file('Consumable')}. Auch die deutschen Wörter ${g.file('Mehrweg')} und ${g.file('Verbrauch')} gelten. Kits lassen sich nicht importieren.`],
    [g.file('Name'), 'Ja', 'Der Name des Artikels'],
    [g.file('Quantity'), 'Ja', 'Eine ganze Zahl ab 0'],
    [g.file('MinimumQuantity'), 'Nein', 'Eine ganze Zahl; leer bedeutet 0'],
    [g.file('SKU'), 'Nein', 'Die Nummer oder der Barcode des Artikels'],
    [g.file('Location'), 'Nein', 'Pflicht, wenn die Kategorie des Artikels einen Lagerort verlangt'],
    [g.file('Category'), 'Nein', 'Eine Kategorie, die es noch nicht gibt, wird angelegt'],
    [g.file('ExpiryDate'), 'Nein', html`Jahr, Monat, Tag, zum Beispiel <code>2027-06-01</code>`],
    [g.file('Description'), 'Nein', 'Beliebiger Text'],
    [g.file('ScanWarning'), 'Nein', html`Erscheint beim Scannen des Artikels, siehe ${g.see('barcode-scanning')}`],
    [g.file('Tags'), 'Nein', html`Mehrere mit <code>;</code> oder <code>,</code> dazwischen. Neue werden angelegt`],
    [g.file('SerialNumbers'), 'Nein', html`Nur für Mehrwegartikel, mit <code>;</code> dazwischen, zum Beispiel <code>FXC100; FXC101</code>. Nicht mehr als die Menge`],
])}
<p>Eine Datei darf bis zu 2 MB, 5.000 Zeilen, 15.000 Schlagwörter und 15.000 Seriennummern enthalten. Eine längere Liste auf mehrere Dateien aufteilen.</p>

${g.part(null, 'Wenn etwas nicht passt')}
<ul>
    <li><strong>Andere Überschriften:</strong> Auch die deutschen Wörter ${g.file('Art')}, ${g.file('Name')}, ${g.file('Menge')}, ${g.file('Mindestmenge')}, ${g.file('SKU')}, ${g.file('Lagerort')}, ${g.file('Kategorie')}, ${g.file('Ablaufdatum')}, ${g.file('Beschreibung')}, ${g.file('Scan-Hinweis')}, ${g.file('Schlagwörter')} und ${g.file('Seriennummern')} gelten. Die Meldung nach dem Import nennt die Spalten, die nicht verwendet wurden.</li>
    <li><strong>Andere Reihenfolge:</strong> Die Spalten können beliebig stehen, wenn die Überschriften für Art, Name und Menge da sind.</li>
    <li><strong>Komma oder Semikolon in einem Text:</strong> Den Text in doppelte Anführungszeichen setzen, wenn dasselbe Zeichen zwischen den Spalten steht. Ein Anführungszeichen in so einem Text doppelt schreiben: <code>""</code>.</li>
    <li><strong>Ein fehlendes Anführungszeichen:</strong> Die ganze Datei wird abgelehnt, und die Meldung nennt die Zeile. Importiert wurde nichts.</li>
    <li><strong>Lange Nummern:</strong> Eine Tabellenkalkulation macht daraus manchmal etwas wie <code>4.04E+12</code>. Die Spalte als Text formatieren, bevor die Nummern eingetragen werden.</li>
    <li><strong>Buchstaben wie ł oder ж:</strong> Die Datei in Excel als <code>CSV UTF-8</code> speichern.</li>
    <li><strong>Stücke mit eigenem Regal:</strong> Diese Regale stehen nicht in der Datei. Nach einem Import ist jedes Stück dort, wo sein Artikel ist.</li>
</ul>`,
    },
};
