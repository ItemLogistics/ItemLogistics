// The sign-in pages' bodies, 1:1 ports of their Razor views (#65 step 8): the login page (Auth/Login.cshtml, 8h). Ids,
// field names and classes stay as they were, so login.js and the browser tests find what they found before.
import type { PageContext } from '../../pages/context.ts';
import { attrs, html, type Html } from '../../pages/html.ts';
import { layout } from '../../pages/layout/index.ts';
import { languageLinks } from '../../pages/layout/nav.ts';

export interface LoginView {
    /** The success alert (?success=), none when null */
    readonly success: string | null;
    /** The hidden returnUrl field's value (?returnUrl=), no value attribute when null */
    readonly returnUrl: string | null;
    /** The link to the forgot page when the email module is on and mail is ready, else the hint about the admin reset */
    readonly forgotLink: boolean;
    /** The masked antiforgery token of #af-token */
    readonly token: string;
}

export function loginBody(ctx: PageContext, view: LoginView): Html {
    const { t, THtml } = ctx.texts;
    return html`
<div class="min-vh-100 d-flex align-items-center justify-content-center bg-body">
    <div class="card shadow-sm" style="width: 400px;">
        <div class="card-body p-4">
            <div class="text-center mb-4">
                <i class="bi bi-box-seam display-4 text-primary"></i>
                <h2 class="mt-2">Inventory Store</h2>
            </div>

${view.success === null ? '' : html`                <div class="alert alert-success">${view.success}</div>
`}            <div id="login-error" class="alert alert-danger d-none"></div>

            <form id="login-form" autocomplete="on">
                <input type="hidden" id="af-token" name="__RequestVerificationToken" value="${view.token}" />
                <input type="hidden" id="returnUrl"${attrs({ value: view.returnUrl })} />
                <div class="mb-3">
                    <label for="username" class="form-label">${t('Username')}</label>
                    <input id="username" name="username" class="form-control"
                           autocomplete="username" autofocus />
                </div>
                <div class="mb-3">
                    <label for="password" class="form-label">${t('Password')}</label>
                    <input id="password" name="password" class="form-control"
                           type="password" autocomplete="current-password" />
                </div>
                <div class="form-check mb-4">
                    <input id="stay" name="stay" class="form-check-input" type="checkbox" value="true" />
                    <label for="stay" class="form-check-label">${t('Stay signed in on this device')}</label>
                </div>
                <button id="login-btn" type="submit" class="btn btn-primary w-100">
                    ${t('Sign In')}
                </button>
            </form>
${view.forgotLink ? html`                <p class="text-center text-muted small mt-3 mb-0">
                    <a href="/Auth/ForgotPassword">${t('Forgot your password?')}</a>
                </p>
` : html`                <p class="text-center text-muted small mt-3 mb-0">
                    ${THtml('Forgot your password? An admin can set a new one. A lost admin password is reset on the server with <code>reset-admin-password.sh</code>.')}
                </p>
`}            <div class="text-center small mt-3">
${languageLinks(ctx, 'text-muted')}
            </div>
        </div>
    </div>
</div>

`;
}

export function loginPage(ctx: PageContext, view: LoginView): Html {
    return layout(ctx, {
        title: ctx.texts.t('Login'), active: null, body: loginBody(ctx, view),
        scripts: html`
<script src="${ctx.assets.asset('/js/login.js')}"></script>
`,
    });
}
