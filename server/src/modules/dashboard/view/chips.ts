// The chips above "To do today" (#454): they show one kind of what there is to do, and nothing else of the list. Which one is in the address,
// /?todo=maintenance, checkouts, orders or software; without it, and with anything else, it is the whole list. They are there while the module of the
// prepared orders is on or one is overdue, else the list is as it is without them. "Maintenance" and "Software" belong to their modules as well.
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import type { DashboardSummary } from '../summary.ts';

const KINDS = ['all', 'maintenance', 'checkouts', 'orders', 'software'] as const;
export type Kind = typeof KINDS[number];

const kindsOf = (ctx: PageContext): readonly Kind[] => KINDS.filter((kind) =>
    (kind !== 'maintenance' || ctx.modules['maintenance'] === true) && (kind !== 'software' || ctx.modules['software'] === true));

/** What the list shows; null: all of it, without chips. */
export function shownOf(ctx: PageContext, s: DashboardSummary, wanted: string | undefined): Kind | null {
    if (ctx.modules['orders'] !== true && s.orders.count === 0) return null;
    return kindsOf(ctx).find((kind) => kind === wanted) ?? 'all';
}

export function chips(ctx: PageContext, shown: Kind): Html {
    const { t } = ctx.texts;
    const names: Record<Kind, string> = { all: t('All'), maintenance: t('Maintenance'), checkouts: t('Checkout time overdue'), orders: t('Overdue prepared orders'), software: t('Software') };
    const chip = (kind: Kind): Html => {
        const current = attrs({ 'aria-current': kind === shown ? 'page' : null });
        return kind === 'all' ? html`
            <a class="il-chip" href="/"${current}>${names[kind]}</a>` : html`
            <a class="il-chip" href="?todo=${kind}"${current}>${names[kind]}</a>`;
    };
    return html`
        <nav class="il-chips" aria-label="${t('Show')}">${join(kindsOf(ctx).map(chip))}
        </nav>`;
}
