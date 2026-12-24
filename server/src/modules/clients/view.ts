// The Clients page, a 1:1 port of Clients/Index.cshtml (#65 step 10f): the clients or those a search finds, the windows to
// look at, add, change and delete one (clients.js fills them), and the import of a CSV file (import.ts), whose two
// messages come back in the address as finished texts (routes.ts) and are shown as text.
//
// The rows are given on their own (clientRows), so that a long list is rendered in parts (pages/html.ts renderParts).
import type { PageContext } from '../../pages/context.ts';
import { shortDate } from '../../pages/dates.ts';
import { attrs, html, join, jsonData, num, type Html } from '../../pages/html.ts';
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
<select name="numberTemplateId" id="client-csv-template" class="form-select form-select-sm mt-1${templates.length === 1 ? ' d-none' : ''}"
        aria-label="${t('Number template')}" disabled>
    ${join(templates.map((n) => html`<option value="${n.id}">${n.next}</option>`))}
</select>`;
}

function importWindow(ctx: PageContext, { templates }: ClientsView): Html {
    const { t, THtml } = ctx.texts;
    const token = tokenField(decodeRaw(ctx.shell.user!.csrf));
    return html`
<div class="modal fade" id="clientImportModal" tabindex="-1">
    <div class="modal-dialog">
        <div class="modal-content">
            <div class="modal-header">
                <h5 class="modal-title"><i class="bi bi-upload me-2"></i>${t('Import clients from CSV')}</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
            </div>
            <form method="post" enctype="multipart/form-data" action="/Clients?handler=ImportCsv">
                <div class="modal-body">
                    <p class="text-muted small mb-3">
                        ${t('CSV columns (header row required):')}<br />
                        <code>FirstName, LastName, Number, Phone, Email, DateOfBirth, Address, Notes</code><br />
                        ${t('A comma or a semicolon separates the columns.')} ${t('German column names work too, and the message after the import names the columns that were not used.')}<br />
                        ${THtml('Only a name is needed, and a single <code>Name</code> column also works.')}
                        ${t('Dates look like 1990-04-02 or 4/2/1990.')} ${t('Clients whose name is already on file are skipped.')}
                        ${THtml('<code>Number</code> is the customer number. Each one belongs to one client only.')}
                    </p>
                    <div class="mb-3">
                        <label class="form-label" for="client-csv">${t('CSV File')} <span class="text-danger">*</span></label>
                        <input type="file" id="client-csv" name="csvFile" class="form-control" accept=".csv,text/csv" required />
                    </div>
                    ${templates.length === 0 ? '' : numberFields(ctx, templates)}
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                    <button type="submit" class="btn btn-primary">${t('Import')}</button>
                </div>
            ${token}</form>
        </div>
    </div>
</div>`;
}

function row(ctx: PageContext, canManage: boolean, c: ClientRow): Html {
    const { t } = ctx.texts;
    return html`
            <tr style="cursor:pointer" onclick="openClientView(${num(c.id)})">
                <td>
                    <div class="d-flex align-items-center gap-2">
                        <div class="client-list-avatar" data-name="${c.displayName}"></div>
                        <div>
                            <span class="fw-semibold">${c.displayName}</span>
                            ${c.number === null ? '' : html`<div class="text-muted small">${c.number}</div>`}
                        </div>
                    </div>
                </td>
                <td class="text-muted small d-none d-md-table-cell align-middle">${c.phone ?? '-'}</td>
                <td class="text-muted small d-none d-lg-table-cell align-middle">${c.dateOfBirth === null ? '-' : shortDate(ctx.texts, c.dateOfBirth)}</td>
                <td class="text-muted small d-none d-lg-table-cell align-middle">${c.address ?? '-'}</td>
                <td class="text-end align-middle" onclick="event.stopPropagation()">
                    ${canManage ? html`<button class="btn btn-sm btn-outline-danger" data-name="${c.displayName}" onclick="confirmDeleteClient(${num(c.id)}, this.dataset.name)" title="${t('Delete')}"><i class="bi bi-trash"></i></button>` : ''}
                </td>
            </tr>`;
}

/** The rows of the list, one after the other. */
export function* clientRows(ctx: PageContext, canManage: boolean, clients: readonly ClientRow[]): Generator<Html> {
    for (const client of clients) yield row(ctx, canManage, client);
}

function list({ texts: { t, tn } }: PageContext, { count, query }: ClientsView, rows: Html): Html {
    if (count === 0) return html`
    <div class="text-center py-5 text-muted">
        <i class="bi bi-people display-4"></i>
        <p class="mt-2">${query === null ? t('No clients found.') : html`${t('Nothing matches the filter.')} <a href="/Clients">${t('Clear filters')}</a>`}</p>
    </div>${rows}`;
    return html`
    <div class="card">
        <div class="table-responsive">
            <table class="table table-hover mb-0">
                <thead class="table-light">
                    <tr>
                        <th>${t('Name')}</th>
                        <th class="d-none d-md-table-cell">${t('Phone')}</th>
                        <th class="d-none d-lg-table-cell">${t('Date of Birth')}</th>
                        <th class="d-none d-lg-table-cell">${t('Address')}</th>
                        <th></th>
                    </tr>
                </thead>
                <tbody>${rows}
                </tbody>
            </table>
        </div>
    </div>
    <div class="text-muted small mt-2">${tn(count, '{0} client', '{0} clients')}</div>`;
}

/** The windows clients.js fills: a client, its fields to add or change it, and the question before it is deleted. */
function windows({ texts: { t, THtml } }: PageContext, canManage: boolean): Html {
    return html`
<!-- View Modal (contact card style) -->
<div class="modal fade" id="clientViewModal" tabindex="-1">
    <div class="modal-dialog modal-dialog-scrollable" style="max-width:520px">
        <div class="modal-content overflow-hidden">
            <div class="modal-body p-0" id="view-modal-body">
                <div>
                    <div class="d-flex justify-content-end p-2"><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button></div>
                    <div class="text-center pb-5"><span class="spinner-border spinner-border-sm text-muted"></span></div>
                </div>
            </div>
            <div class="modal-footer py-2">
                ${canManage ? html`
                    <button class="btn btn-sm btn-outline-primary" id="view-edit-btn">
                        <i class="bi bi-pencil me-1"></i>${t('Edit')}
                    </button>` : ''}
                <button class="btn btn-sm btn-secondary" data-bs-dismiss="modal">${t('Close')}</button>
            </div>
        </div>
    </div>
</div>

<!-- Edit Modal -->
<div class="modal fade" id="clientEditModal" tabindex="-1">
    <div class="modal-dialog">
        <div class="modal-content">
            <div class="modal-header py-2">
                <h5 class="modal-title fs-6" id="edit-modal-title">${t('Client')}</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
            </div>
            <div class="modal-body">
                <div id="client-edit-alert" class="d-none alert py-2 px-3 mb-3" role="alert"></div>
                <div class="row g-2">
                    <div class="col-6">
                        <label class="form-label small mb-1">${t('First Name')} <span class="text-danger">*</span></label>
                        <input id="edit-firstname" type="text" class="form-control form-control-sm" />
                        <div id="edit-firstname-err" class="text-danger small d-none mt-1">${t('Required.')}</div>
                    </div>
                    <div class="col-6">
                        <label class="form-label small mb-1">${t('Last Name')}</label>
                        <input id="edit-lastname" type="text" class="form-control form-control-sm" />
                    </div>
                    <div class="col-6">
                        <label class="form-label small mb-1">${t('Phone')}</label>
                        <input id="edit-phone" type="tel" class="form-control form-control-sm" />
                    </div>
                    <div class="col-6">
                        <label class="form-label small mb-1">${t('Email')}</label>
                        <input id="edit-email" type="email" class="form-control form-control-sm" />
                    </div>
                    <div class="col-6">
                        <label class="form-label small mb-1">${t('Date of Birth')}</label>
                        <input id="edit-dob" type="date" class="form-control form-control-sm" />
                    </div>
                    <div class="col-6">
                        <label class="form-label small mb-1" for="edit-number">${t('Customer number')}</label>
                        <input id="edit-number" type="text" class="form-control form-control-sm" maxlength="50" placeholder="${t('Type or scan…')}" autocomplete="off" />
                        <select id="edit-number-template" class="form-select form-select-sm mt-1 d-none" aria-label="${t('Number template')}"></select>
                    </div>
                    <div class="col-12">
                        <label class="form-label small mb-1">${t('Address')}</label>
                        <input id="edit-address" type="text" class="form-control form-control-sm" />
                    </div>
                    <div class="col-12">
                        <label class="form-label small mb-1">${t('Notes')}</label>
                        <textarea id="edit-notes" class="form-control form-control-sm" rows="3"></textarea>
                    </div>
                </div>
            </div>
            <div class="modal-footer py-2">
                <button class="btn btn-sm btn-primary" id="btn-save-client" onclick="saveClient()">
                    <i class="bi bi-floppy me-1"></i>${t('Save')}
                </button>
                <button class="btn btn-sm btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
            </div>
        </div>
    </div>
</div>

<!-- Delete confirmation -->
<div class="modal fade" id="clientDeleteModal" tabindex="-1">
    <div class="modal-dialog modal-sm">
        <div class="modal-content">
            <div class="modal-header py-2">
                <h5 class="modal-title fs-6">${t('Delete Client')}</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
            </div>
            <div class="modal-body small">
                ${THtml('Delete <strong id=\'delete-client-name\'></strong>?')} ${t('This cannot be undone.')}
            </div>
            <div class="modal-footer py-2">
                <button class="btn btn-sm btn-danger" onclick="deleteClient()">${t('Delete')}</button>
                <button class="btn btn-sm btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
            </div>
        </div>
    </div>
</div>
`;
}

/** The page around its rows (clientRows). */
export function clientsPage(ctx: PageContext, view: ClientsView, rows: Html): Html {
    const { t } = ctx.texts;
    const { canManage, query, imported, problem } = view;
    const body = html`
<div class="d-flex justify-content-between align-items-center mb-4 flex-wrap gap-2">
    <h1 class="h3 mb-0">${t('Clients')}</h1>
    ${canManage ? html`
        <div class="d-flex gap-2">
            <button type="button" class="btn btn-outline-secondary btn-sm" data-bs-toggle="modal" data-bs-target="#clientImportModal">
                <i class="bi bi-upload me-1"></i> ${t('Import')}
            </button>
            <button class="btn btn-primary btn-sm" onclick="openClientEdit(null)">
                <i class="bi bi-person-plus me-1"></i> ${t('Add Client')}
            </button>
        </div>` : ''}
</div>
${imported === null ? '' : html`
    <div class="alert alert-success alert-dismissible fade show">
        ${imported}
        <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="${t('Close')}"></button>
    </div>`}
${problem === null ? '' : html`
    <div class="alert alert-warning">${problem}</div>`}
${canManage ? importWindow(ctx, view) : ''}

<div class="card mb-3">
    <div class="card-body py-2">
        <form method="get" class="d-flex gap-2">
            <input type="search" name="q"${attrs({ value: query })} class="form-control" style="max-width:340px" placeholder="${t('Name, phone or customer number…')}" />
            <button type="submit" class="btn btn-outline-secondary"><i class="bi bi-search"></i></button>
            ${query === null ? '' : html`<a href="/Clients" class="btn btn-outline-secondary"><i class="bi bi-x"></i></a>`}
        </form>
    </div>
</div>
${list(ctx, view, rows)}
${windows(ctx, canManage)}`;
    const scripts = html`
${jsonData('clients-page', { mapLinks: view.mapLinks, open: view.open })}
<script src="${ctx.assets.asset('/js/clients.js')}"></script>
`;
    return layout(ctx, { title: t('Clients'), active: 'Clients', body, scripts });
}
