// The user guide in German, chapter "Other systems" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const connect: ChapterText<'connect'> = {
    title: 'Andere Systeme',
    webhooks: {
        title: 'Webhooks',
        body: (g) => html`
<p>Mit Webhooks schickt die App eine Nachricht an ein anderes System, sobald im Inventar etwas passiert. Das kann ein Chat sein, ein Dienst wie Zapier oder ein eigenes Skript. Nur Administratoren richten sie ein.</p>
${g.steps([
    html`${g.path('Settings', 'Modules', 'Webhooks & Integrations')} öffnen und auf ${g.w('Configure')} (das Zahnrad) klicken.`,
    html`Unter ${g.w('Payload URL')} die Adresse eingeben, die die Nachrichten bekommt.`,
    html`Soll der Empfänger prüfen können, ob eine Nachricht echt ist, auch ${g.w('Shared secret')} ausfüllen.`,
    html`Unter ${g.w('Events')} den Haken überall entfernen, wo nichts gesendet werden soll. Dann auf ${g.w('Add')} klicken.`,
    html`In der Liste auf ${g.w('Send test')} (den Papierflieger) klicken. Die Antwort des Empfängers wird angezeigt.`,
])}
<p>Mit ${g.w('Edit')} (dem Stift) lassen sich Adresse, Schlüssel und Ereignisse eines Eintrags ändern. Der gespeicherte Schlüssel wird nicht angezeigt. Bleibt das Feld leer, gilt er weiter; ${g.w('Send without a signature')} entfernt ihn. Nachrichten, die noch warten, gehen an die neue Adresse. Was der Empfänger abgelehnt hat, zum Beispiel mit 404, wird nicht noch einmal gesendet.</p>
<p>${g.w('Disable')} schaltet einen Eintrag aus, ohne ihn zu löschen, ${g.w('Enable')} schaltet ihn wieder ein. Beim Deaktivieren und beim Löschen werden Nachrichten verworfen, die für den Eintrag noch warten. Was passiert, solange er deaktiviert ist, wird nicht nachträglich gesendet.</p>

${g.part(null, 'Die Ereignisse')}
${g.table(['Ereignis', 'Wann es gesendet wird'], [
    [html`<code>item.checkout</code>`, 'Etwas wurde ausgeliehen oder eine Rückgabe rückgängig gemacht'],
    [html`<code>item.checkin</code>`, 'Etwas wurde zurückgegeben'],
    [html`<code>item.lost</code>, <code>item.found</code>`, 'Etwas wurde als verloren oder gefunden gemeldet'],
    [html`<code>item.writtenoff</code>`, html`Etwas wurde abgeschrieben. War es vorher nicht verloren, enthalten die Daten <code>direct</code> und bei einem Stück in Prüfung den Prüfplatz in <code>inCheck</code>. Bei einem Stück aus dem Regal ist <code>checkedOutBy</code> leer`],
    [html`<code>item.consumed</code>, <code>item.restocked</code>`, 'Bestand wurde verbraucht oder aufgefüllt'],
    [html`<code>item.lowstock</code>`, 'Nach einem Verbrauch ist die Mindestmenge erreicht oder unterschritten. Kommt bei jedem weiteren Verbrauch wieder'],
    [html`<code>kit.checkout</code>`, 'Ein Kit wurde ausgeliehen'],
    [html`<code>maintenance.out</code>, <code>maintenance.returned</code>`, 'Etwas wurde in Wartung gegeben oder kam daraus zurück'],
    [html`<code>software.due</code>`, html`Bei ${g.see('software')} steht ein Ende bevor oder ist vorbei, oder eine regelmäßige Kontrolle ist fällig. Einmal am Tag ab 07:00 Uhr, für jeden Fall eine Nachricht`],
    [html`<code>item.created</code>, <code>item.updated</code>, <code>item.deleted</code>`, 'Ein Artikel wurde angelegt, geändert oder gelöscht'],
])}
<p>Die Ereignisse von Kits, Wartung und Software stehen zur Auswahl, solange das Modul eingeschaltet ist. Beim Ausleihen eines Kits kommen für die Verbrauchsartikel darin auch <code>item.consumed</code> und, bei erreichter Mindestmenge, <code>item.lowstock</code>. Beim Zurückgeben kommt nur <code>item.restocked</code>, für die nicht verbrauchten Verbrauchsartikel.</p>

${g.part(null, 'Was in einer Nachricht steht')}
<p>Jede Nachricht ist ein <code>POST</code> mit JSON. <code>event</code> ist der Name des Ereignisses, <code>timestamp</code> die Zeit, und <code>data</code> enthält die Einzelheiten. Wurde ein ${g.see('serial-numbers', 'Stück mit Seriennummer')} gebucht, steht in <code>data</code> auch <code>serialNumber</code>. Nach einer rückgängig gemachten Rückgabe steht dort <code>"undone": true</code>.</p>
<ul>
    <li><code>X-ItemLogistics-Delivery</code> ist eine Kennung für jede Nachricht. Eine Nachricht kann zweimal ankommen, dann ist die Kennung gleich.</li>
    <li><code>X-ItemLogistics-Event</code> ist der Name des Ereignisses.</li>
    <li><code>X-ItemLogistics-Signature</code> gibt es mit einem gemeinsamen Schlüssel: <code>sha256=</code> und der HMAC-SHA256 des Inhalts.</li>
</ul>

${g.part(null, 'Wenn der Empfänger nicht antwortet')}
<ul>
    <li><strong>Er ist nicht erreichbar:</strong> Die Nachrichten warten. Die App versucht es nach 1, 5 und 15 Minuten wieder, danach jede Stunde. Die Reihenfolge bleibt.</li>
    <li><strong>Er antwortet mit 408, 425, 429 oder 5xx:</strong> Die App versucht es nach 1, 5, 15 und 60 Minuten wieder, dann nicht mehr. Neuere Nachrichten können vorher ankommen.</li>
    <li><strong>Er antwortet mit einem anderen Fehler:</strong> Die Nachricht wird nicht noch einmal gesendet.</li>
</ul>
<p>Nach 24 Stunden wird eine Nachricht verworfen. Auch beim Ausschalten des Moduls werden wartende Nachrichten verworfen.</p>`,
    },
    'public-api': {
        title: 'Öffentliche API',
        body: (g) => html`
<p>Über die API können andere Systeme den Bestand der Verbrauchsartikel lesen und Verbrauch buchen, zum Beispiel eine Waage oder ein Skript. Mehrwegartikel und Kits gibt es dort nicht. Nur Administratoren richten die API ein.</p>

${g.part(null, 'Einen Schlüssel anlegen')}
<p>Jedes System braucht einen Schlüssel. Hat jedes seinen eigenen, lässt sich einer ausschalten, ohne die anderen zu stören.</p>
${g.steps([
    html`${g.path('Settings', 'Modules', 'Public API')} öffnen und auf ${g.w('Configure')} (das Zahnrad) klicken.`,
    html`Unter ${g.w('Create key')} einen Namen eingeben, zum Beispiel „Küchenwaage“, und auf ${g.w('Create')} klicken.`,
    html`Auf ${g.w('Copy')} klicken und den Schlüssel im anderen System eintragen.`,
])}
${g.warn('Der Schlüssel wird nur einmal angezeigt. Geht er verloren, hilft nur ein neuer.')}

${g.part(null, 'Die Schlüssel verwalten')}
<ul>
    <li>${g.w('Last used')} zeigt, welche Schlüssel noch in Gebrauch sind.</li>
    <li>${g.w('Rotate: issue a new key')} (die runden Pfeile) ersetzt einen Schlüssel. Die App fragt, wie viele Stunden der alte noch gelten soll. Bei 0 gilt er sofort nicht mehr.</li>
    <li>${g.w('Disable')} (das Pausezeichen) schaltet einen Schlüssel aus, ${g.w('Enable')} (das Startzeichen) schaltet ihn wieder ein.</li>
    <li>${g.w('Delete')} (der Papierkorb) entfernt ihn endgültig.</li>
</ul>

${g.part(null, 'Die API benutzen')}
<p>Die Basisadresse steht auf derselben Seite und endet mit <code>/api/v1</code>. Der Schlüssel gehört bei jeder Anfrage in den Header <code>X-Api-Key</code> oder wird als Bearer-Token gesendet.</p>
${g.code('curl -H "X-Api-Key: inv_…" "https://inventory.example.com/api/v1/consumables?lowStock=true"')}
<p>Die API kann Verbrauchsartikel auflisten, einen über ID oder SKU finden, Verbrauch buchen und Bestand auffüllen. ${g.w('Open API documentation')} zeigt alle Anfragen und kann sie ausprobieren. Dort zuerst auf <strong>Authorize</strong> klicken und den Schlüssel eingeben.</p>
<p>Jede Buchung steht im Protokoll mit dem Namen des Schlüssels, zum Beispiel <em>api:Küchenwaage</em>. Benachrichtigungen und Webhooks gibt es wie bei Buchungen in der App.</p>

${g.part(null, 'Fehlermeldungen')}
<p>Ein Fehler kommt mit einem Code und einem Satz auf Englisch.</p>
${g.table(['Code', 'Bedeutung'], [
    [html`<code>MISSING_API_KEY</code>, <code>INVALID_API_KEY</code>`, 'Der Schlüssel fehlt oder ist falsch'],
    [html`<code>API_KEY_DISABLED</code>`, 'Der Schlüssel ist ausgeschaltet'],
    [html`<code>API_DISABLED</code>`, 'Das Modul ist ausgeschaltet'],
    [html`<code>ITEM_NOT_FOUND</code>`, 'Es gibt keinen Verbrauchsartikel mit dieser ID oder SKU'],
    [html`<code>NOT_CONSUMABLE</code>`, 'Der Artikel ist ein Mehrwegartikel oder ein Kit'],
    [html`<code>INVALID_QUANTITY</code>`, 'Die Menge muss eine ganze Zahl über 0 sein'],
    [html`<code>INSUFFICIENT_QUANTITY</code>`, 'Nicht genug auf Lager. Die Antwort nennt, wie viel da ist'],
    [html`<code>CONFLICT</code>`, 'Die Buchung wurde abgelehnt, es wurde nichts gebucht. Der Satz nennt den Grund'],
    [html`<code>INVALID_REQUEST</code>`, 'Die Anfrage ist nicht lesbar'],
    [html`<code>RATE_LIMITED</code>`, html`Zu viele Anfragen. Die Sekunden in <code>Retry-After</code> abwarten`],
    [html`<code>DATABASE_BUSY</code>`, 'Es wurde nichts gebucht. Noch einmal versuchen'],
    [html`<code>RESULT_UNKNOWN</code>`, 'Die Verbindung zur Datenbank ist beim Speichern abgebrochen. Den Bestand prüfen, bevor die Buchung noch einmal gesendet wird'],
    [html`<code>INTERNAL_ERROR</code>`, html`Ein Fehler in der App. Einzelheiten nennt <code>sudo journalctl -u itemlogistics</code> auf dem Server`],
])}
<p>Ein Schlüssel kann 600 Anfragen auf einmal senden, danach 20 in der Sekunde.</p>`,
    },
};
