// The Clients page (#65 step 10f, #199): the clients or those a search finds, the windows to look at, add, change and delete
// one (clients.js fills them), and the import of a CSV file (import.ts), whose two messages come back in the address as
// finished texts (routes.ts) and are shown as text. A client is deleted from its own window, not from the list.
//
// The head of the page and the bar of the list have the classes of the inventory (ui.css, il-inv-). The rows are given on
// their own (clientRows), so that a long list is rendered in parts (pages/html.ts renderParts).
import type { PageContext } from '../../pages/context.ts';
import { shortDate } from '../../pages/dates.ts';
import { attrs, html, join, jsonData, type Html } from '../../pages/html.ts';
import { input, needed, notice } from '../../pages/parts.ts';
import { layout } from '../../pages/layout/index.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { decodeRaw } from '../../signin/csrf.ts';
import type { ClientRow } from '../../stock/borrower.ts';

/** A number template the import can give numbers from, and the next number it would give. */
export interface TemplateChoice {
    readonly id: number;
    readonly next: string;
}

export interface ClientsView {
    /** Admin and Manager: the import, add, change and delete */
    readonly canManage: boolean;
    /** The search as it was typed; null for none or a blank one */
    readonly query: string | null;
    readonly count: number;
    /** The client whose window opens with the page (?open=) */
    readonly open: number | null;
    /** Whether anything is agreed with a client (#461), and the module for it is on */
    readonly services: boolean;
    /** Whether an address links to a map site */
    readonly mapLinks: boolean;
    readonly templates: readonly TemplateChoice[];
    /** What an import did */
    readonly imported: string | null;
    /** What was wrong with its file. Not dismissible: the app closes dismissible alerts after a few seconds, too soon to note row numbers. */
    readonly problem: string | null;
}

/** The fields to give numbers to the entries without one; with one template there is nothing to choose. */
function numberFields({ texts: { t } }: PageContext, templates: readonly TemplateChoice[]): Html {
    return html`
<div class="form-check">
    <input class="form-check-input" type="checkbox" name="giveNumbers" value="true" id="client-csv-numbers"
           onchange="document.getElementById('client-csv-template').disabled = !this.checked" />
    <label class="form-check-label" for="client-csv-numbers">${t('Give a number to entries without one')}</label>
</div>
<select name="numberTemplateId" id="client-csv-template" class="form-select mt-1${templates.length === 1 ? ' d-none' : ''}"
        aria-label="${t('Number template')}" disabled>
    ${join(templates.map((n) => html`<option value="${n.id}">${n.next}</option>`))}
</select>`;
}

/** The head of a window: its name, which screen readers say when it opens, and the cross. */
const windowHead = ({ texts: { t } }: PageContext, id: string, title: string, before: Html | '' = ''): Html => html`
            <div class="modal-header">${before}
                <h2 class="modal-title" id="${id}">${title}</h2>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
            </div>`;

function importWindow(ctx: PageContext, { templates }: ClientsView): Html {
    const { t, THtml } = ctx.texts;
    const token = tokenField(decodeRaw(ctx.shell.user!.csrf));
    return html`
<div class="modal fade il-win" id="clientImportModal" tabindex="-1" aria-labelledby="client-import-title">
    <div class="modal-dialog">
        <div class="modal-content">${windowHead(ctx, 'client-import-title', t('Import clients from CSV'))}
            <form method="post" enctype="multipart/form-data" action="/Clients?handler=ImportCsv">
                <div class="modal-body"><p class="text-muted small mb-3">${t('CSV columns (header row required):')}<br />
                        <code>FirstName, LastName, Number, Phone, Email, DateOfBirth, Address, Notes</code><br />
                        ${t('A comma or a semicolon separates the columns.')} ${t('German column names work too, and the message after the import names the columns that were not used.')}<br />
                        ${THtml('Only a name is needed, and a single <code>Name</code> column also works.')}
                        ${t('Dates look like 1990-04-02 or 4/2/1990.')} ${t('Clients whose name is already on file are skipped.')}
                        ${THtml('<code>Number</code> is the customer number. Each one belongs to one client only.')}
                    </p>
                    <div class="il-form">
                        <label for="client-csv">${needed(t('CSV File'))}</label>
                        ${input('client-csv', 'file', { name: 'csvFile', accept: '.csv,text/csv', required: true })}
                        ${templates.length === 0 ? '' : html`<div class="il-full">${numberFields(ctx, templates)}</div>`}
                    </div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                    <button type="submit" class="btn il-btn il-btn-go">${t('Import')}</button>
                </div>
            ${token}</form>
        </div>
    </div>
</div>`;
}

/** The whole row opens the client with the mouse; its name is a button, for the keyboard. */
const row = ({ texts }: PageContext, c: ClientRow): Html => html`
            <tr class="il-line" data-client-id="${c.id}">
                <td><button type="button" class="il-cl-name">
                    <span class="client-list-avatar" data-name="${c.displayName}" aria-hidden="true"></span>
                    <span><b>${c.displayName}</b>${c.number === null ? '' : html` <small>${c.number}</small>`}</span>
                </button></td>
                <td class="il-cl-phone">${c.phone ?? ''}</td>
                <td class="il-cl-more">${c.address ?? ''}</td>
                <td class="il-cl-more">${c.dateOfBirth === null ? '' : shortDate(texts, c.dateOfBirth)}</td>
            </tr>`;

/** The rows of the list, one after the other. */
export function* clientRows(ctx: PageContext, clients: readonly ClientRow[]): Generator<Html> {
    for (const client of clients) yield row(ctx, client);
}

/** The sheet of the list: the search and how many it found, then the rows. */
function list({ texts: { t, tn } }: PageContext, { count, query }: ClientsView, rows: Html): Html {
    return html`
<section class="il-sheet il-inv" aria-label="${t('Clients')}">
    <form method="get" class="il-inv-order">
        <div class="il-inv-search">
            <input type="search" name="q" autocomplete="off"${attrs({ value: query })} class="form-control" aria-label="${t('Search')}" placeholder="${t('Name, phone or customer number…')}" />
            <button type="submit" class="btn il-btn il-btn-sq" title="${t('Search')}" aria-label="${t('Search')}"><i class="bi bi-search" aria-hidden="true"></i></button>
        </div>${count === 0 ? '' : html`
        <span class="il-inv-count">
            <span>${tn(count, '{0} client', '{0} clients')}</span>${query === null ? '' : html`
            <a href="/Clients">${t('Clear filters')}</a>`}
        </span>`}
    </form>${count === 0 ? html`
    <div class="il-inv-none">
        <p>${query === null ? t('No clients found.') : t('Nothing matches the filter.')}</p>${query === null ? '' : html`
        <div><a class="btn il-btn" href="/Clients">${t('Clear filters')}</a></div>`}
    </div>${rows}` : html`
    <table class="il-cl">
        <thead>
            <tr>
                <th scope="col">${t('Name')}</th>
                <th scope="col">${t('Phone')}</th>
                <th scope="col" class="il-cl-more">${t('Address')}</th>
                <th scope="col" class="il-cl-more">${t('Date of Birth')}</th>
            </tr>
        </thead>
        <tbody id="clients-tbody">${rows}
        </tbody>
    </table>`}
</section>`;
}

/** The windows clients.js fills: a client, its fields to add or change it, and the question before it is deleted. */
function windows(ctx: PageContext, canManage: boolean): Html {
    const { t, THtml } = ctx.texts;
    return html`
<div class="modal fade il-win il-cl-win" id="clientViewModal" tabindex="-1" aria-labelledby="view-title">
    <div class="modal-dialog modal-dialog-scrollable">
        <div class="modal-content">${windowHead(ctx, 'view-title', t('Client'), html`
                <span class="client-list-avatar d-none" id="view-avatar" aria-hidden="true"></span>`)}
            <div class="modal-body" id="view-modal-body"></div>
            <div class="modal-footer">${canManage ? html`
                <button type="button" class="btn il-btn il-btn-risk" id="view-delete-btn"><i class="bi bi-trash" aria-hidden="true"></i>${t('Delete')}</button>
                <button type="button" class="btn il-btn" id="view-edit-btn"><i class="bi bi-pencil" aria-hidden="true"></i>${t('Edit')}</button>` : ''}
                <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Close')}</button>
            </div>
        </div>
    </div>
</div>${canManage ? html`

<div class="modal fade il-win" id="clientEditModal" tabindex="-1" aria-labelledby="edit-modal-title">
    <div class="modal-dialog modal-dialog-scrollable">
        <div class="modal-content">${windowHead(ctx, 'edit-modal-title', t('Client'))}
            <div class="modal-body">
                <div id="client-edit-alert" class="d-none alert py-2 px-3 mb-3" role="alert"></div>
                <div class="il-form">
                    <label for="edit-firstname">${t('First Name')} <span class="text-danger">*</span></label>
                    <div>
                        <input id="edit-firstname" type="text" class="form-control" />
                        <div id="edit-firstname-err" class="text-danger small d-none mt-1">${t('Required.')}</div>
                    </div>
                    <label for="edit-lastname">${t('Last Name')}</label>
                    <input id="edit-lastname" type="text" class="form-control" />
                    <label for="edit-number">${t('Customer number')}</label>
                    <div>
                        <input id="edit-number" type="text" class="form-control" maxlength="50" placeholder="${t('Type or scan…')}" autocomplete="off" />
                        <select id="edit-number-template" class="form-select mt-1 d-none" aria-label="${t('Number template')}"></select>
                    </div>
                    <label for="edit-phone">${t('Phone')}</label>
                    <input id="edit-phone" type="tel" class="form-control" />
                    <label for="edit-email">${t('Email')}</label>
                    <input id="edit-email" type="email" class="form-control" />
                    <label for="edit-address">${t('Address')}</label>
                    <input id="edit-address" type="text" class="form-control" />
                    <label for="edit-dob">${t('Date of Birth')}</label>
                    <input id="edit-dob" type="date" class="form-control" />
                    <label for="edit-notes">${t('Notes')}</label>
                    <textarea id="edit-notes" class="form-control" rows="3"></textarea>
                </div>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                <button type="button" class="btn il-btn il-btn-go" id="btn-save-client" onclick="saveClient()"><i class="bi bi-floppy" aria-hidden="true"></i>${t('Save')}</button>
            </div>
        </div>
    </div>
</div>

<div class="modal fade il-win" id="clientDeleteModal" tabindex="-1" aria-labelledby="client-delete-title">
    <div class="modal-dialog">
        <div class="modal-content">${windowHead(ctx, 'client-delete-title', t('Delete Client'))}
            <div class="modal-body">
                <div id="client-delete-alert" class="d-none alert alert-danger py-2 px-3 mb-3" role="alert"></div>
                <p class="il-cl-question">${THtml('Delete <strong id=\'delete-client-name\'></strong>?')} ${t('This cannot be undone.')}</p>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                <button type="button" class="btn il-btn il-btn-risk" id="btn-delete-client" onclick="deleteClient()"><i class="bi bi-trash" aria-hidden="true"></i>${t('Delete')}</button>
            </div>
        </div>
    </div>
</div>` : ''}
`;
}

/** The page around its rows (clientRows). */
export function clientsPage(ctx: PageContext, view: ClientsView, rows: Html): Html {
    const { t } = ctx.texts;
    const { canManage, imported, problem } = view;
    const body = html`
<div class="il-inv-head">
    <h1 class="mb-0">${t('Clients')}</h1>${canManage ? html`
    <div>
        <button type="button" class="btn il-btn" data-bs-toggle="modal" data-bs-target="#clientImportModal"><i class="bi bi-upload" aria-hidden="true"></i>${t('Import')}</button>
        <button type="button" class="btn il-btn il-btn-go" onclick="openClientEdit(null)"><i class="bi bi-person-plus" aria-hidden="true"></i>${t('Add Client')}</button>
    </div>` : ''}
</div>
${imported === null ? '' : notice('success', imported, t('Close'))}
${problem === null ? '' : html`
    <div class="alert alert-warning">${problem}</div>`}
${canManage ? importWindow(ctx, view) : ''}
${list(ctx, view, rows)}
${windows(ctx, canManage)}`;
    const scripts = html`
${jsonData('clients-page', { mapLinks: view.mapLinks, open: view.open, ...(ctx.ordersShown ? { orders: true } : {}) })}
<script src="${ctx.assets.asset('/js/client-machines.js')}"></script>${view.services ? html`
<script src="${ctx.assets.asset('/js/service-words.js')}"></script>
<script src="${ctx.assets.asset('/js/client-services.js')}"></script>` : ''}
<script src="${ctx.assets.asset('/js/clients.js')}"></script>
`;
    return layout(ctx, { title: t('Clients'), active: 'Clients', body, scripts });
}
