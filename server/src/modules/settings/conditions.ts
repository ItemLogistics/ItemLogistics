// The tab "Conditions" of the Settings page (#455), built like that of the tags: the list with the number of pieces that have each, the
// windows that add and rename a condition, and their handlers. The rules are in stock/conditions.ts, the script is browser/settings-catalog.ts.
import type { PageContext } from '../../pages/context.ts';
import { html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { emptyList, tabHead, windowFoot, windowHead } from '../../pages/sheet.ts';
import * as stock from '../../stock/conditions.ts';
import type { Condition } from '../../stock/units.ts';
import { number, textOrNull } from './answer.ts';
import { bookForm } from './booking.ts';
import { pager, PAGERS } from './item-list.ts';
import { tagPill } from './tags.ts';
import type { Run, TabContent } from './types.ts';

const TAB = 'conditions';

function row({ texts: { t } }: PageContext, raw: Uint8Array | null, { id, name }: Condition, { active, retired }: stock.ConditionPieces): Html {
    return html`
                    <tr>
                        <td data-condition>${tagPill(name)}</td>
                        <td class="text-end">${active}</td>
                        <td class="il-set-acts">
                            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq js-edit-condition" data-id="${id}" data-name="${name}" title="${t('Rename')}"><i class="bi bi-pencil" aria-hidden="true"></i></button>
                            <form method="post" data-name="${name}" data-pieces="${active}" data-retired="${retired}"
                                  onsubmit="return confirmDeleteCondition(this.dataset)" action="/Settings?handler=DeleteCondition">
                                <input type="hidden" name="conditionId" value="${id}">
                                <button type="submit" class="btn il-btn il-btn-quiet il-btn-risk il-btn-sq" title="${t('Delete')}"><i class="bi bi-trash" aria-hidden="true"></i></button>
                                ${tokenField(raw)}
                            </form>
                        </td>
                    </tr>`;
}

function* list(ctx: PageContext, raw: Uint8Array | null, rows: readonly Condition[], pieces: ReadonlyMap<number, stock.ConditionPieces>): Generator<Html> {
    const { t } = ctx.texts;
    if (rows.length === 0) {
        yield emptyList('bi-bandaid', t('No conditions yet. Add one, such as "Broken" or "Test device", and set it at a piece with a serial number.'));
        return;
    }
    yield html`
    <p class="il-set-say">${t('A condition is only a hint: where a piece is decides whether it can be checked out.')}</p>
    <div class="il-sheet il-set-sheet">
        <div class="table-responsive">
            <table class="table">
                <thead>
                    <tr>
                        <th>${t('Condition')}</th>
                        <th class="text-end">${t('Pieces')}</th>
                        <th class="text-end">${t('Actions')}</th>
                    </tr>
                </thead>
                <tbody id="conds-tbody">`;
    for (const condition of rows) yield row(ctx, raw, condition, pieces.get(condition.id) ?? { active: 0, retired: 0 });
    yield html`
                </tbody>
            </table>
        </div>${pager(ctx.texts, PAGERS.conditions, 10)}
    </div>`;
}

const windows = ({ texts }: PageContext, raw: Uint8Array | null): Html => {
    const { t } = texts;
    return html`

    <div class="modal fade il-win" id="addConditionModal" tabindex="-1" aria-labelledby="add-condition-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'add-condition-title', t('Add Condition'))}
                <form method="post" action="/Settings?handler=AddCondition">
                    <div class="modal-body">
                        <div class="il-form">
                            <label for="add-condition-name">${t('Name')} <span class="text-danger">*</span></label>
                            <div>
                                <input name="name" id="add-condition-name" class="form-control" required maxlength="100">
                                <div class="form-text">${t('Conditions are coloured automatically from their name.')}</div>
                            </div>
                        </div>
                    </div>${windowFoot(texts, t('Create'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>

    <div class="modal fade il-win" id="editConditionModal" tabindex="-1" aria-labelledby="edit-condition-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'edit-condition-title', t('Rename Condition'))}
                <form method="post" action="/Settings?handler=EditCondition">
                    <input type="hidden" name="conditionId" id="editConditionId">
                    <div class="modal-body">
                        <div class="il-form">
                            <label for="editConditionName">${t('Name')} <span class="text-danger">*</span></label>
                            <input name="name" id="editConditionName" class="form-control" required maxlength="100">
                        </div>
                    </div>${windowFoot(texts, t('Save'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>`;
};

function* page(ctx: PageContext, raw: Uint8Array | null, rows: readonly Condition[], pieces: ReadonlyMap<number, stock.ConditionPieces>): Generator<Html> {
    const { t } = ctx.texts;
    yield tabHead(t('Conditions'), html`<button type="button" class="btn il-btn il-btn-go" data-bs-toggle="modal" data-bs-target="#addConditionModal"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Condition')}</button>`);
    yield* list(ctx, raw, rows, pieces);
    yield windows(ctx, raw);
}

export const conditionsTab: TabContent = {
    body: ({ ctx, db, raw }) => page(ctx, raw, stock.conditions(db), stock.piecesByCondition(db)),
    scripts: ['/js/settings-catalog.js'],
};

export const addCondition: Run = (r) => bookForm(r, TAB, (change) => r.t("Condition '{0}' created.", stock.addCondition(change, textOrNull(r.form, 'name'))));

export const editCondition: Run = (r) => bookForm(r, TAB, (change) => {
    stock.editCondition(change, number(r.form, 'conditionId') ?? 0, textOrNull(r.form, 'name'));
    return r.t('Condition updated.');
});

export const deleteCondition: Run = (r) => bookForm(r, TAB, (change) => {
    stock.deleteCondition(change, number(r.form, 'conditionId') ?? 0);
    return r.t('Condition deleted.');
});
