// The hand-written part of the module's screen in the settings: how large the audit history is, where it ends, what the last check
// found, and "Check now" (js/settings-audit.ts asks /api/audit/check). How long entries are kept is in the form above it.
import { html, join, type Html } from '../../pages/html.ts';
import { sheet } from '../../pages/sheet.ts';
import { utcTime } from '../../pages/utc-time.ts';
import type { View } from '../settings/types.ts';
import { checkLines, factsOf, isSound, lastCheck } from './check-now.ts';

export function auditPanel(v: View): Html {
    const { t } = v.ctx.texts, access = v.deps.db!;
    // On a connection of its own: a read that finds the history damaged would end that of the page with an error
    const { facts: { first, last, entries, size }, checked } = access.read((db) => ({ facts: factsOf(db, access.place, v.ctx.lang), checked: lastCheck(db, access.place, v.deps.log) }));
    const sound = checked !== null && isSound(checked.values);
    return sheet(t('Check the history'), html`
            <dl class="il-kv">
                <dt>${t('Entries')}</dt>
                <dd id="audit-entries">${entries}</dd>
                <dt>${t('Size')}</dt>
                <dd id="audit-size">${size}</dd>
                <dt>${t('First entry')}</dt>
                <dd id="audit-first">${utcTime(first, 'datetime')}</dd>
                <dt>${t('Last entry')}</dt>
                <dd id="audit-last">${last === null ? '—' : html`<span>${t('No. {0}', last.id)}</span> · ${utcTime(last.at, 'datetime')}`}</dd>
                <dt>${t('Check value')}</dt>
                <dd><code id="audit-hash">${last?.hash ?? '—'}</code></dd>
                <dt>${t('Last check')}</dt>
                <dd id="audit-checked">${checked === null ? t('Never') : utcTime(checked.at, 'datetime')}</dd>
            </dl>
            <div class="il-set-go">
                <button type="button" id="audit-check" class="btn il-btn il-btn-go" onclick="checkHistory()"><i class="bi bi-shield-check" aria-hidden="true"></i>${t('Check now')}</button>
                <span id="audit-check-status" class="small" role="status"></span>
            </div>
            <div id="audit-result" class="il-note mt-3${checked === null ? ' d-none' : sound ? '' : ' il-note-alarm'}">
                <i class="bi ${checked === null || sound ? 'bi-check-circle' : 'bi-exclamation-triangle'}" aria-hidden="true"></i>
                <div>${checked === null ? '' : join(checkLines(v.db, v.ctx.texts, checked.values).map((line) => html`<div>${line}</div>`))}</div>
            </div>
            <p class="il-set-say mt-3 mb-0">${t('Whoever controls the server could rewrite the whole history. To rule that out, compare the check value with an earlier export or print.')}</p>`);
}
