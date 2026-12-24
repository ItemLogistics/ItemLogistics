// The tab "Number Templates" of the Settings page (#65 step 11; _NumberTemplates.cshtml before), while the module "numbers" is
// on: the list, the windows that add and edit a template, and their handlers. The rules are in number-templates.ts,
// the script is js/settings-numbers.js.
import { all, type Db } from '../../db/sqlite.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { tryParseEnum } from '../../lib/dotnet-enum.ts';
import type { PageContext } from '../../pages/context.ts';
import { html, join, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { emptyList, tabHead, windowFoot, windowHead } from '../../pages/sheet.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { addTemplate, deleteTemplate, editTemplate, MAXIMUM_LENGTH } from './number-templates.ts';
import { CLIENT_NUMBER, freeNumbers, ITEM_NUMBER, numberTemplates } from '../../stock/numbers.ts';
import { number, textOrNull } from '../settings/answer.ts';
import { bookForm } from '../settings/booking.ts';
import type { Request, Run, TabContent } from '../settings/types.ts';

const TAB = 'numbers';
/** The kinds as the form names them, by their values */
const KINDS = ['Client', 'Item'] as const;

interface TemplateRow {
    readonly id: number;
    readonly kind: number;
    /** The next number nobody has yet */
    readonly next: string;
    readonly categories: readonly string[];
}

function templateRows(db: Db): TemplateRow[] {
    const categories = all(db, 'SELECT "Name", "NumberTemplateId" FROM "Categories" WHERE "NumberTemplateId" IS NOT NULL ORDER BY "Name"');
    return numberTemplates(db).map((template) => ({
        id: template.id, kind: template.kind, next: freeNumbers(db, template, 1)[0]!.number,
        categories: categories.filter((c) => Number(c['NumberTemplateId']) === template.id).map((c) => String(c['Name'])),
    }));
}

const row = ({ texts: { t } }: PageContext, raw: Uint8Array | null, { id, kind, next, categories }: TemplateRow): Html => html`
                    <tr data-template="${next}">
                        <td class="fw-semibold font-monospace">${next}</td>
                        <td>${kind === CLIENT_NUMBER ? t('Clients') : t('Items')}</td>
                        <td class="d-none d-md-table-cell">${categories.length > 0 ? categories.join(', ') : '–'}</td>
                        <td class="il-set-acts">
                            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq" data-id="${id}" data-next="${next}"
                                    onclick="openEditNumberTemplate(this.dataset)" title="${t('Edit')}" aria-label="${t('Edit')}"><i class="bi bi-pencil" aria-hidden="true"></i></button>
                            <form method="post" data-next="${next}"
                                  onsubmit="return confirm(t('Delete the template {0}? The numbers already given stay.', this.dataset.next))" action="/Settings?handler=DeleteNumberTemplate">
                                <input type="hidden" name="id" value="${id}">
                                <button type="submit" class="btn il-btn il-btn-quiet il-btn-risk il-btn-sq" title="${t('Delete')}" aria-label="${t('Delete')}"><i class="bi bi-trash" aria-hidden="true"></i></button>
                                ${tokenField(raw)}
                            </form>
                        </td>
                    </tr>`;

const list = (ctx: PageContext, raw: Uint8Array | null, rows: readonly TemplateRow[]): Html => {
    const { t } = ctx.texts;
    return rows.length === 0 ? emptyList('bi-123', t('There are no templates yet.')) : html`
    <div class="il-sheet il-set-sheet">
        <div class="table-responsive">
            <table class="table">
                <thead>
                    <tr>
                        <th>${t('Next number')}</th>
                        <th>${t('For')}</th>
                        <th class="d-none d-md-table-cell">${t('Categories')}</th>
                        <th class="text-end">${t('Actions')}</th>
                    </tr>
                </thead>
                <tbody>${join(rows.map((template) => row(ctx, raw, template)))}
                </tbody>
            </table>
        </div>
    </div>`;
};

const page = (ctx: PageContext, raw: Uint8Array | null, rows: readonly TemplateRow[]): Html => {
    const { texts } = ctx, { t } = texts;
    return html`${tabHead(t('Number Templates'), html`<button type="button" class="btn il-btn il-btn-go" data-bs-toggle="modal" data-bs-target="#addNumberTemplateModal"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Template')}</button>`)}
    <p class="il-set-say">
        ${t('A template is written as its next number, such as K-0001. The number at the end counts up, and leading zeros stay: K-0099 is followed by K-0100. Numbers already in use are skipped.')}
        ${t('The template of an item is chosen where its category is edited.')}
    </p>
${list(ctx, raw, rows)}

    <div class="modal fade il-win" id="addNumberTemplateModal" tabindex="-1" aria-labelledby="add-template-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'add-template-title', t('Add Template'))}
                <form method="post" action="/Settings?handler=AddNumberTemplate">
                    <div class="modal-body">
                        <div class="il-form">
                            <span class="il-set-label" id="add-template-for">${t('For')}</span>
                            <div class="il-set-ticks" role="radiogroup" aria-labelledby="add-template-for">
                                <div class="form-check">
                                    <input class="form-check-input" type="radio" name="kind" id="add-template-client" value="${KINDS[CLIENT_NUMBER]}" checked>
                                    <label class="form-check-label" for="add-template-client">${t('Clients')}</label>
                                </div>
                                <div class="form-check">
                                    <input class="form-check-input" type="radio" name="kind" id="add-template-item" value="${KINDS[ITEM_NUMBER]}">
                                    <label class="form-check-label" for="add-template-item">${t('Items')}</label>
                                </div>
                            </div>
                            <label for="add-template-next">${t('Next number')} <span class="text-danger">*</span></label>
                            <input type="text" name="next" id="add-template-next" class="form-control font-monospace" required
                                   maxlength="${MAXIMUM_LENGTH}" placeholder="K-0001" autocomplete="off">
                        </div>
                    </div>${windowFoot(texts, t('Add'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>

    <div class="modal fade il-win" id="editNumberTemplateModal" tabindex="-1" aria-labelledby="edit-template-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'edit-template-title', t('Edit Template'))}
                <form method="post" action="/Settings?handler=EditNumberTemplate">
                    <div class="modal-body">
                        <input type="hidden" name="id" id="edit-template-id">
                        <div class="il-form">
                            <label for="edit-template-next">${t('Next number')} <span class="text-danger">*</span></label>
                            <input type="text" name="next" id="edit-template-next" class="form-control font-monospace" required
                                   maxlength="${MAXIMUM_LENGTH}" autocomplete="off">
                        </div>
                    </div>${windowFoot(texts, t('Save'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>`;
};

export const numbersTab: TabContent = {
    body: ({ ctx, db, raw }) => page(ctx, raw, templateRows(db)),
    scripts: ['/js/settings-numbers.js'],
};

const change = (body: (r: Request, change: StockChange) => string): Run => (r) => bookForm(r, TAB, (c) => body(r, c));

/** The kind the form names, in any case or as its number; without one the first, which the form has ticked. */
function kindOf(r: Request): number {
    const entered = r.form('kind')[0];
    if (isBlank(entered)) return CLIENT_NUMBER;
    const kind = tryParseEnum(entered, KINDS, { ignoreCase: true });
    if (kind === null) throw new Refused(r.t('Choose clients or items.'));
    return KINDS.indexOf(kind);
}

export const addNumberTemplate: Run = change((r, c) =>
    r.t('The template {0} was added.', addTemplate(c, kindOf(r), textOrNull(r.form, 'next'))));

export const editNumberTemplate: Run = change((r, c) => {
    editTemplate(c, number(r.form, 'id') ?? 0, textOrNull(r.form, 'next'));
    return r.t('Template saved.');
});

export const deleteNumberTemplate: Run = change((r, c) => {
    deleteTemplate(c, number(r.form, 'id') ?? 0);
    return r.t('Template deleted. The numbers already given stay.');
});
