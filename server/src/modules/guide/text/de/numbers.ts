// The user guide in German, chapter "Numbers and costs" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const numbers: ChapterText<'numbers'> = {
    title: 'Nummern und Kosten',
    'job-numbers': {
        title: 'Auftragsnummern',
        body: (g) => html`
<p>Mit Auftragsnummern hält die App fest, für welchen Auftrag ein Artikel ausgeliehen oder verbraucht wurde. Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Job Numbers')} ein.</p>

${g.part(null, 'Eine Auftragsnummer eintragen')}
<p>Das Feld ${g.w('Job number')} ist beim Ausleihen und beim Verbrauchen da: im Artikel, im Scan-Fenster und am ${g.see('terminal', g.w('Terminal'))}. Es darf leer bleiben. Möglich ist jeder Text mit bis zu 50 Zeichen.</p>

${g.part(null, 'Finden, was ein Auftrag gebraucht hat')}
<ul>
    <li><strong>Für einen Artikel:</strong> Ihn öffnen und den Reiter ${g.w('Jobs')} wählen. Dort stehen das Datum, die Person, der Vorgang und die Menge. Über der Liste eine Auftragsnummer anklicken oder in den Filter tippen, um nur diesen Auftrag zu sehen. Kits haben diesen Reiter nicht.</li>
    <li><strong>Für alle Artikel:</strong> ${g.path('Reports', 'Jobs')} öffnen, siehe ${g.see('reports')}.</li>
</ul>
${g.note('Aufgeführt wird nur, was mit einer Auftragsnummer gebucht wurde.')}`,
    },
    'number-templates': {
        title: 'Nummernvorlagen',
        body: (g) => html`
<p>Mit Nummernvorlagen gibt die App neuen Kunden und Artikeln eine eigene Nummer, etwa <code>K-0100</code>. Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Number Templates')} ein.</p>

${g.part(null, 'Eine Vorlage hinzufügen')}
<p>Administratoren und Manager machen das unter ${g.path('Settings', 'Number Templates')}.</p>
${g.steps([
    html`Auf ${g.w('Add Template')} klicken.`,
    html`Unter ${g.w('For')} entweder ${g.w('Clients')} oder ${g.w('Items')} wählen.`,
    html`Unter ${g.w('Next number')} die erste Nummer eingeben, zum Beispiel <code>K-0001</code>. Am Ende müssen Ziffern stehen.`,
    html`Auf ${g.w('Add')} klicken.`,
])}
<p>Die Zahl am Ende zählt hoch, und Nullen davor bleiben: Auf <code>K-0099</code> folgt <code>K-0100</code>. Es kann mehrere Vorlagen geben, aber keine zwei mit demselben Anfang.</p>
<p>Eine Kategorie kann eine Vorlage für ihre Artikel haben. Gewählt wird sie unter ${g.path('Settings', 'Categories')} im Feld ${g.w('Number template')}, siehe ${g.see('manage-categories')}.</p>
<p>Beim Bearbeiten einer Vorlage ändert sich ihre nächste Nummer. Wird eine Vorlage gelöscht, bleiben die vergebenen Nummern.</p>

${g.part(null, 'Eine Nummer vergeben')}
<ul>
    <li><strong>Neuer Kunde:</strong> Unter der Kundennummer ist die nächste Nummer gewählt. Bei mehreren Vorlagen eine wählen oder ${g.w('No number')}.</li>
    <li><strong>Artikel ohne SKU:</strong> Beim Anlegen oder Ändern unter dem Feld ${g.w('SKU / Barcode')} auf ${g.w('Own number')} klicken. Die Vorlage der Kategorie ist schon gewählt.</li>
    <li><strong>Import aus einer Datei:</strong> ${g.w('Give a number to entries without one')} ankreuzen. Artikel bekommen die Nummer aus der Vorlage ihrer Kategorie.</li>
</ul>
<p>Die Nummer wird beim Speichern vergeben und steht danach in der Meldung. Eine getippte oder gescannte Nummer hat immer Vorrang. Nummern, die es schon gibt, werden übersprungen.</p>
<p>Ein Kunde, der am ${g.see('terminal', g.w('Terminal'))} oder beim Ausleihen angelegt wird, bekommt nur dann eine Nummer, wenn es genau eine Vorlage für Kunden gibt.</p>
${g.note(html`Eine Nummer steht für den Artikel mit allen Stücken. Um die Stücke zu unterscheiden, gibt es ${g.see('serial-numbers')}.`)}`,
    },
    'cost-valuation': {
        title: 'Kosten und Bewertung',
        body: (g) => html`
<p>Die App kann speichern, was ein Artikel gekostet hat, und den Wert des ganzen Inventars ausrechnen. Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Cost & Valuation')} ein.</p>

${g.part(null, 'Einen Preis eintragen')}
<p>Administratoren und Manager tragen den Preis eines Artikels ein.</p>
${g.steps([
    html`Den Artikel öffnen, auf ${g.w('Edit')} klicken und den Reiter ${g.w('Cost')} wählen.`,
    html`Unter ${g.w('Unit Cost')} den Preis für ein Stück eingeben.`,
    html`Verliert ein Mehrwegartikel mit der Zeit an Wert, auch ${g.w('Purchase Date')} und ${g.w('Useful Life')} in Monaten eingeben.`,
    html`Auf ${g.w('Save Cost')} klicken. Die Schaltfläche ${g.w('Save')} des Fensters speichert den Preis nicht.`,
])}
<p>Der Artikel hat dann einen Reiter ${g.w('Cost')} mit dem Stückpreis und dem ${g.w('Line Value')}: Stückpreis mal Menge.</p>

${g.part(null, 'Den Wert des Inventars sehen')}
<p>Administratoren und Manager öffnen ${g.path('Reports', 'Valuation')}. Über der Tabelle der Artikel stehen drei Zahlen:</p>
<ul>
    <li>${g.w('Total value')}: was alle Artikel gekostet haben.</li>
    <li>${g.w('Book value')}: was sie heute noch wert sind. Der Wert sinkt gleichmäßig über die Nutzungsdauer.</li>
    <li>${g.w('Items costed')}: wie viele Artikel einen Preis haben. Artikel ohne Preis zählen nicht mit.</li>
</ul>
<p>Der Wert sinkt nur bei Mehrwegartikeln mit Kaufdatum und Nutzungsdauer. Alle anderen zählen mit dem vollen Preis.</p>
${g.note(html`Die Währung stellt ein Administrator ein: ${g.path('Settings', 'Modules', 'Cost & Valuation')}, ${g.w('Configure')}, Feld ${g.w('Currency symbol')}.`)}`,
    },
    forecasting: {
        title: 'Verbrauchsprognose',
        body: (g) => html`
<p>Die Prognose zeigt, welche Verbrauchsartikel bald ausgehen, damit sie rechtzeitig bestellt werden. Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Consumption Forecasting')} ein.</p>

${g.part(null, 'Die Prognose lesen')}
<p>Administratoren und Manager öffnen ${g.path('Reports', 'Forecast')}. Was zuerst ausgeht, steht oben. Artikel, die höchstens noch zwei Wochen reichen, sind markiert.</p>
<ul>
    <li>${g.w('Avg/Day')}: wie viel an einem Tag im Durchschnitt verbraucht wird.</li>
    <li>${g.w('Days Left')}: wie lange der Bestand dabei noch reicht.</li>
    <li>${g.w('Projected Run-out')}: der Tag, an dem nichts mehr da ist.</li>
</ul>
<p>Der Bericht führt nur Verbrauchsartikel auf, die im betrachteten Zeitraum verbraucht wurden. Was mit einem Kit unbenutzt zurückkam, zählt nicht als verbraucht.</p>

${g.part(null, 'Den Zeitraum ändern')}
<p>Der Durchschnitt kommt aus den letzten 30 Tagen. Ein Administrator ändert das am Modul mit ${g.w('Configure')} im Feld ${g.w('Usage window (days)')}. Ein kurzer Zeitraum folgt Änderungen schnell. Ein langer gleicht einzelne große Entnahmen aus.</p>
${g.note('Der Verbrauch wird auch festgehalten, während das Modul ausgeschaltet ist. So gibt es eine Prognose, sobald es eingeschaltet wird.')}`,
    },
};
