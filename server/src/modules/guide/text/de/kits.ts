// The user guide in German, chapter "Kits and maintenance" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const kits: ChapterText<'kits'> = {
    title: 'Kits und Wartung',
    kits: {
        title: 'Kits',
        body: (g) => html`
<p>Ein Kit fasst Artikel zusammen, die zusammen ausgeliehen werden, zum Beispiel ein Laptop mit Netzteil und Maus. Diese Artikel sind seine Teile. Ein Kit hat keinen eigenen Bestand: Es zählen nur die Artikel darin. Administratoren, Manager und Mitarbeiter leihen Kits aus und nehmen sie zurück. Administratoren und Manager legen Kits an.</p>
<p>Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Kits & Bundles')} ein.</p>

${g.part(null, 'Ein Kit anlegen')}
${g.steps([
    html`Auf der Seite ${g.w('Inventory')} auf ${g.w('Add Item')} klicken.`,
    html`Die Art ${g.w('Kit')} wählen, einen Namen eingeben und speichern.`,
    html`Das Kit öffnen und auf ${g.w('Edit')} klicken.`,
    html`Unter ${g.w('Kit Items')} die Artikel suchen und hinzufügen.`,
    'Bei jedem Artikel einstellen, wie viele Stücke in ein Kit gehören.',
])}
<p>Änderungen an den Artikeln im Kit werden sofort gespeichert. Ein Kit kann Mehrwegartikel und Verbrauchsartikel enthalten, aber kein anderes Kit.</p>

${g.part(null, 'Ein Kit ausleihen')}
${g.steps([
    html`Das Kit scannen oder in einer Liste anklicken. ${g.w('Kits Available')} zeigt, wie viele vollständige Kits gerade möglich sind.`,
    html`Unter ${g.w('Borrower')} den Kunden wählen und die Zahl der Kits einstellen.`,
    html`Auf ${g.w('Check Out')} klicken.`,
])}
<p>Die Mehrwegartikel sind dann an den Kunden ausgeliehen. Die Verbrauchsartikel gelten sofort als verbraucht.</p>
<p>Das Scan-Fenster mit der Kamera zeigt nur, wie viele Kits verfügbar sind. Zum Ausleihen das Kit in einer Liste öffnen oder das ${g.see('terminal', g.w('Terminal'))} benutzen.</p>
<p>Reicht ein Artikel nicht aus, nennt die App ihn. Normalerweise lässt sich dann nichts ausleihen. Ein Administrator oder Manager kann beim Bearbeiten des Kits unvollständige Kits zulassen: ${g.w('Allow checking out / using a partial kit when some items are short')}. Dann leiht ${g.w('Proceed with available')} aus, was da ist.</p>

${g.part(null, 'Ein Kit zurückgeben')}
${g.steps([
    'Das Kit öffnen.',
    html`Unter ${g.w('Checked-out Kits')} den Kunden suchen und auf ${g.w('Check In')} klicken.`,
])}
<p>Alle Teile, die noch ausgeliehen sind, kommen zusammen zurück. Teile können auch einzeln zurückkommen, zum Beispiel mit ${g.see('scan-several')}. Nach dem letzten Teil auch das Kit selbst zurückgeben.</p>
<p>Ist ein ganzes Kit verloren, klickt ein Administrator oder Manager daneben auf ${g.w('Mark Lost')}. Das betrifft nur die Mehrwegartikel, die noch ausgeliehen sind.</p>

${g.part(null, 'Zählen, was verbraucht wurde')}
<p>Oft kommt ein Teil der Verbrauchsartikel unbenutzt zurück. Die App kann bei der Rückgabe eines Kits danach fragen und den Rest wieder ins Lager buchen. Ein Administrator schaltet das ein:</p>
${g.steps([
    html`${g.path('Settings', 'Modules')} öffnen und neben ${g.w('Kits & Bundles')} auf ${g.w('Configure')} (das Zahnrad) klicken.`,
    html`${g.w('Reconcile consumables at check-in')} einschalten.`,
    'Wählen, ob die verbrauchten oder die übrigen Stücke gezählt werden, und speichern.',
])}
<p>Danach fragt ein Fenster nach den Zahlen, sobald ein Kit mit Verbrauchsartikeln zurückkommt. ${g.w('Confirm & check in')} schließt die Rückgabe ab. Fehlt die Zeit zum Zählen, auf ${g.w('Skip for now')} klicken. Das Kit wartet dann unter ${g.path('Reports', 'Reconciliation')}. Dort trägt ein Administrator oder Manager später ein, was übrig war. Bis dahin gilt alles als verbraucht.</p>
${g.note(html`${g.w('Skip for now')} gibt es nur, solange das Modul ${g.w('Reports')} eingeschaltet ist.`)}

${g.part(null, 'Unvollständige Kits finden')}
<p>${g.path('Reports', 'Incomplete Kits')} zeigt alle Kits, die sich gerade nicht zusammenstellen lassen, und was dafür fehlt.</p>

${g.part(null, 'Wenn das Modul ausgeschaltet wird')}
<p>Alle Kits bleiben erhalten. Ein ausgeliehenes Kit lässt sich noch zurückgeben; seine Verbrauchsartikel werden dann nicht gezählt. Alles andere geht wieder, sobald das Modul eingeschaltet ist.</p>`,
    },
    maintenance: {
        title: 'Wartung',
        body: (g) => html`
<p>Die App erinnert an die nächste Wartung eines Mehrwegartikels und zeigt, was gerade in Wartung ist. Administratoren und Manager planen Wartungen und geben Artikel in Wartung. Ein Administrator schaltet das Modul unter ${g.path('Settings', 'Modules', 'Maintenance')} ein.</p>

${g.part(null, 'Die Wartung planen')}
${g.steps([
    html`Den Artikel öffnen, auf ${g.w('Edit')} klicken und ${g.w('Maintenance')} wählen.`,
    html`Unter ${g.w('Last Maintained')} das Datum eingeben.`,
    html`Bei ${g.w('Service Every')} eingeben, wie oft sie fällig ist, zum Beispiel alle 12 Monate.`,
    html`Auf ${g.w('Save Schedule')} klicken.`,
])}
<p>Daraus berechnet die App den nächsten Termin. Ohne Datum oder mit der Zahl 0 gibt es keine Erinnerung.</p>

${g.part(null, 'Sehen, was fällig ist')}
<p>Ab dem 14. Tag vor dem Termin warnt die App, sobald der Artikel gescannt oder geöffnet wird. Auf der Seite ${g.see('dashboard', g.w('Dashboard'))} stehen diese Artikel unter ${g.w('Maintenance due')}. ${g.path('Reports', 'Maintenance Due')} zeigt alle Artikel mit einem Wartungsplan und alles, was gerade in Wartung ist.</p>

${g.part(null, 'Einen Artikel in Wartung geben')}
${g.steps([
    html`Den Artikel öffnen und ${g.w('Maintenance')} wählen.`,
    html`Bei Bedarf den ${g.w('Vendor')} wählen und die ${g.w('Qty')} einstellen.`,
    html`Auf ${g.w('Send Out')} klicken.`,
])}
<p>Diese Stücke sind nicht verfügbar, bis sie zurück sind. Erst danach können weitere Stücke desselben Artikels in Wartung gegeben werden.</p>

${g.part(null, 'Einen Artikel zurücknehmen')}
${g.steps([
    html`Den Artikel öffnen und ${g.w('Maintenance')} wählen.`,
    html`Auf ${g.w('Return from maintenance')} klicken.`,
])}
<p>Die Stücke sind wieder verfügbar. Der Tag gilt als letzte Wartung, und der nächste Termin verschiebt sich von selbst.</p>

${g.part(null, 'Dienstleister für die Wartung')}
<p>Unter ${g.path('Settings', 'Vendors')} stehen die Dienstleister mit Telefon, E-Mail und Adresse. ${g.w('Add Vendor')} legt einen neuen an. Fehlt der Dienstleister noch, wenn ein Artikel in Wartung geht, seinen Namen in das Feld ${g.w('Vendor')} eingeben und darunter ${g.w('Create "{0}"', '…')} wählen. Bei einem nur eingetippten Namen fragt die App nach: auswählen, anlegen oder das Feld leer lassen.</p>`,
    },
};
