// The hand-written part of the module's screen in the settings: where the schedules are and what they do.
import { html, type Html } from '../../pages/html.ts';
import type { View } from '../settings/types.ts';

export function maintenancePanel(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    return html`
    <p class="text-muted small" style="max-width: 720px;">
        ${THtml("Set a service schedule on a reusable item under its <strong>Edit &rsaquo; Maintenance</strong> tab, then send it out for service from the item's view.")}
        ${t('Due and overdue items show a warning on scan, checkout, and the Terminal.')}
    </p>`;
}
