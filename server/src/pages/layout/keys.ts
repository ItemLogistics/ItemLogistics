// The key bar (#199) at the foot of the overview and of the inventory, not on a phone: which keys do something here and now.
// desk-keys.js fills it, with what the role may do, the item that is shown and the row with the cursor, and does what the keys do.
import type { PageContext } from '../context.ts';
import { html, type Html } from '../html.ts';
import type { Active } from './index.ts';

export const keyBar = (ctx: PageContext, active: Active | null): Html | string => (active === 'Dashboard' || active === 'Inventory'
    ? html`
        <div id="key-bar" class="il-keys no-print" role="group" aria-label="${ctx.texts.t('Keyboard shortcuts')}"></div>` : '');
