// The hand-written part of the module's screen in the settings: the mail server, for those who may change it
// (accounts/protected.ts), and below it who gets mails about what, for every admin. wwwroot/js/mail-settings.js, which only
// the first get, fills the one card from /api/mail/settings, wwwroot/js/mail-notify.js the other from /api/mail/notify.
import { mayManageProtected } from '../../accounts/protected.ts';
import { html, type Html } from '../../pages/html.ts';
import type { View } from '../settings/types.ts';

export function emailPanel(v: View): Html {
    const { ctx } = v;
    const { t, THtml } = ctx.texts;
    return html`${mayManageProtected(v.db, v.visitor.id) ? html`
    <div id="mail-settings" style="max-width: 720px;">
        <div class="form-text mb-3 d-none">${THtml('Password-reset emails link back using the <strong>Public base URL</strong> set in <a href="/Settings?tab=general">Settings → General</a>.')}</div>
    </div>
    <script src="${ctx.assets.asset('/js/mail-settings.js')}"></script>` : html`
    <div class="alert alert-info" style="max-width: 1080px;">
        ${t('Email delivery is managed by the system administrator on this hosted instance.')}
    </div>`}
    <div id="mail-notify" style="max-width: 720px;"></div>`;
}
