// The hand-written part of the module's screen in the settings: the mail server, for those who may change it
// (accounts/protected.ts), and below it who gets mails about what, for every admin. js/mail-settings.ts, which only
// the first get, fills the one card from /api/mail/settings, js/mail-notify.ts the other from /api/mail/notify.
import { mayManageProtected } from '../../accounts/protected.ts';
import { html, type Html } from '../../pages/html.ts';
import type { View } from '../settings/types.ts';

export function emailPanel(v: View): Html {
    const { ctx } = v;
    const { t, THtml } = ctx.texts;
    return html`${mayManageProtected(v.db, v.visitor.id) ? html`
    <div id="mail-settings">
        <p class="il-set-say il-full d-none">${THtml('Password-reset emails link back using the <strong>Public base URL</strong> set in <a href="/Settings?tab=general">Settings → General</a>.')}</p>
    </div>
    <script src="${ctx.assets.asset('/js/mail-settings.js')}"></script>` : html`
    <div class="alert alert-info"><i class="bi bi-lock" aria-hidden="true"></i>
        ${t('Email delivery is managed by the system administrator on this hosted instance.')}
    </div>`}
    <div id="mail-notify"></div>`;
}
