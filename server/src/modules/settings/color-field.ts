// The colours to choose from, in the windows of a category and of a condition (#455). The script is browser/settings-catalog.ts.
import { PALETTE } from '../../lib/color.ts';
import type { PageContext } from '../../pages/context.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';

/** The hidden field color holds the chosen one, '' for the first choice. form: how the ids start. none: what the first choice is called. hint: a line below. */
export const colorField = ({ texts: { t } }: PageContext, form: 'addCat' | 'editCat' | 'addCondition' | 'editCondition', none: string, hint?: string): Html => html`
                            <span class="il-set-label" id="${form}ColorLabel">${t('Color')} <small>${t('(optional)')}</small></span>
                            <div>
                                <input type="hidden" name="color" id="${form}Color" value="">
                                <div class="il-set-colors" id="${form}Swatches" role="group" aria-labelledby="${form}ColorLabel"${attrs({ 'aria-describedby': hint === undefined ? null : `${form}ColorHint` })}>
                                    <button type="button" class="swatch-btn" data-color="" title="${none}" aria-pressed="true"><i class="bi bi-slash-lg" aria-hidden="true"></i></button>${join(PALETTE.map(([color, name]) => html`
                                    <button type="button" class="swatch-btn" data-color="${color}" title="${t(name)}" aria-pressed="false" style="background:${color}"></button>`))}
                                </div>${hint === undefined ? '' : html`
                                <div class="form-text" id="${form}ColorHint">${hint}</div>`}
                            </div>`;
