// The sign-in pages' bodies, 1:1 ports of their Razor views (#65 step 8): the login page (Auth/Login.cshtml, 8h), the
// forgot and reset pages (Auth/ForgotPassword.cshtml, Auth/ResetPassword.cshtml, 8i), the first-run setup page
// (Auth/Setup.cshtml, 8j). Ids, field names and classes stay as they were, so login.js, setup-zone.js and the browser
// tests find what they found before. The forms of 8i and 8j are written as Razor's
// tag helpers wrote them: the data-val attributes of each field's rules, the validation span (field-validation-valid,
// or field-validation-error with the message and input-validation-error on the field), and the antiforgery field last.
import type { PageContext } from '../../pages/context.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import { layout } from '../../pages/layout/index.ts';
import { languageLinks } from '../../pages/layout/nav.ts';
import type { TimeZone } from '../../lib/time-zones.ts';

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

            <form id="login-form" method="post" autocomplete="on">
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

/** A field of a Razor form: its value as shown (null: a password field, which never shows one), its message if it failed. */
export interface FieldView {
    readonly value: string | null;
    readonly error: string | null;
}

const fieldClass = (field: FieldView): string => (field.error === null ? 'form-control' : 'form-control input-validation-error');

function validation(name: string, field: FieldView): Html {
    return field.error === null
        ? html`<span class="text-danger small field-validation-valid" data-valmsg-for="${name}" data-valmsg-replace="true"></span>`
        : html`<span class="text-danger small field-validation-error" data-valmsg-for="${name}" data-valmsg-replace="true">${field.error}</span>`;
}

const antiforgery = (token: string): Html => html`<input name="__RequestVerificationToken" type="hidden" value="${token}">`;

const CARD_START = html`
<div class="min-vh-100 d-flex align-items-center justify-content-center bg-body">
    <div class="card shadow-sm" style="width: 400px;">
        <div class="card-body p-4">
            <div class="text-center mb-4">
                <i class="bi bi-box-seam display-4 text-primary"></i>
                <h2 class="mt-2">Inventory Store</h2>
            </div>

`;
const CARD_END = html`        </div>
    </div>
</div>
`;

export interface ForgotView {
    /** The confirmation instead of the form */
    readonly submitted: boolean;
    /** The warning above the form: no link from this address, or the brake's wait */
    readonly warning: string | null;
    readonly field: FieldView;
    readonly token: string;
}

export function forgotBody(ctx: PageContext, view: ForgotView): Html {
    const { t } = ctx.texts;
    const required = t('This field is required.');
    const inner = view.submitted ? html`                <div class="alert alert-success">
                    ${t("If that account exists and has an email on file, we've sent a password reset link to it.")}
                </div>
                <p class="text-center mb-0"><a href="/Auth/Login">${t('Back to sign in')}</a></p>
` : html`${view.warning === null ? '' : html`                    <div class="alert alert-warning">${view.warning}</div>
`}                <p class="text-muted small mb-3">${t("Enter your username or email and we'll email you a link to reset your password.")}</p>
                <form method="post">
                    <div class="mb-3">
                        <label class="form-label" for="Input_UsernameOrEmail">${t('Username or email')}</label>
                        <input class="${fieldClass(view.field)}" autocomplete="username" autofocus type="text" data-val="true" data-val-required="${required}" id="Input_UsernameOrEmail" name="Input.UsernameOrEmail" value="${view.field.value ?? ''}" />
                        ${validation('Input.UsernameOrEmail', view.field)}
                    </div>
                    <button type="submit" class="btn btn-primary w-100">${t('Send reset link')}</button>
                ${antiforgery(view.token)}</form>
                <p class="text-center text-muted small mt-3 mb-0"><a href="/Auth/Login">${t('Back to sign in')}</a></p>
`;
    return html`${CARD_START}${inner}${CARD_END}`;
}

export function forgotPage(ctx: PageContext, view: ForgotView): Html {
    return layout(ctx, { title: ctx.texts.t('Forgot Password'), active: null, body: forgotBody(ctx, view) });
}

export interface ResetView {
    /** "This link is invalid or has expired." with the link to a new one, instead of the form */
    readonly invalid: boolean;
    /** The error above the form ("Passwords do not match.") */
    readonly error: string | null;
    readonly token: FieldView;
    readonly password: FieldView;
    readonly confirm: FieldView;
    readonly antiforgery: string;
}

export function resetBody(ctx: PageContext, view: ResetView): Html {
    const { t } = ctx.texts;
    const required = t('This field is required.');
    const inner = view.invalid ? html`                <div class="alert alert-danger">${t('This link is invalid or has expired.')}</div>
                <p class="text-center mb-0"><a href="/Auth/ForgotPassword">${t('Request a new link')}</a></p>
` : html`${view.error === null ? '' : html`                    <div class="alert alert-danger">${view.error}</div>
`}                <form method="post">
                    <input type="hidden" ${view.token.error === null ? '' : html`class="input-validation-error" `}data-val="true" data-val-required="${required}" id="Input_Token" name="Input.Token" value="${view.token.value ?? ''}" />
                    <div class="mb-3">
                        <label class="form-label" for="Input_NewPassword">${t('New Password')}</label>
                        <input class="${fieldClass(view.password)}" type="password" minlength="8" autocomplete="new-password" autofocus data-val="true" data-val-minlength="${t('Use at least {1} characters.', 'NewPassword', 8)}" data-val-minlength-min="8" data-val-required="${required}" id="Input_NewPassword" name="Input.NewPassword" />
                        ${validation('Input.NewPassword', view.password)}
                    </div>
                    <div class="mb-4">
                        <label class="form-label" for="Input_ConfirmPassword">${t('Confirm Password')}</label>
                        <input class="${fieldClass(view.confirm)}" type="password" minlength="8" autocomplete="new-password" data-val="true" data-val-required="${required}" id="Input_ConfirmPassword" name="Input.ConfirmPassword" />
                        ${validation('Input.ConfirmPassword', view.confirm)}
                    </div>
                    <button type="submit" class="btn btn-primary w-100">${t('Reset password')}</button>
                ${antiforgery(view.antiforgery)}</form>
`;
    return html`${CARD_START}${inner}${CARD_END}`;
}

export function resetPage(ctx: PageContext, view: ResetView): Html {
    return layout(ctx, { title: ctx.texts.t('Reset Password'), active: null, body: resetBody(ctx, view) });
}

export interface SetupView {
    /** The error above the form ("Passwords do not match.") */
    readonly error: string | null;
    readonly firstName: FieldView;
    readonly lastName: FieldView;
    readonly username: FieldView;
    readonly email: FieldView;
    readonly password: FieldView;
    readonly confirm: FieldView;
    /** The zones to choose from, and the value the select shows chosen (case ignored; '' the device time zone) */
    readonly zones: readonly TimeZone[];
    readonly zone: string | null;
    readonly antiforgery: string;
}

export function setupBody(ctx: PageContext, view: SetupView): Html {
    const { t } = ctx.texts;
    const required = t('This field is required.');
    const chosen = view.zone?.toLowerCase();
    const option = (value: string, text: string): Html =>
        html`<option value="${value}"${value.toLowerCase() === chosen ? html` selected="selected"` : ''}>${text}</option>`;
    const options = join(view.zones.map((z) => html`
                                ${option(z.id, z.display)}`));
    return html`
<div class="min-vh-100 d-flex align-items-center justify-content-center bg-light">
    <div class="card shadow-sm" style="width: 460px;">
        <div class="card-body p-4">
            <div class="text-center mb-4">
                <i class="bi bi-box-seam display-4 text-primary"></i>
                <h2 class="mt-2 mb-1">${t('Welcome to Inventory Store')}</h2>
                <p class="text-muted">${t('Create an admin account to get started.')}</p>
            </div>

${view.error === null ? '' : html`                <div class="alert alert-danger">${view.error}</div>
`}
            <form method="post">
                <div class="row g-3">
                    <div class="col-6">
                        <label class="form-label" for="Input_FirstName">${t('First Name')}</label>
                        <input class="form-control" autocomplete="given-name" type="text" id="Input_FirstName" name="Input.FirstName" value="${view.firstName.value ?? ''}" />
                    </div>
                    <div class="col-6">
                        <label class="form-label" for="Input_LastName">${t('Last Name')}</label>
                        <input class="form-control" autocomplete="family-name" type="text" id="Input_LastName" name="Input.LastName" value="${view.lastName.value ?? ''}" />
                    </div>
                    <div class="col-12">
                        <label class="form-label" for="Input_Username">${t('Username')} <span class="text-danger">*</span></label>
                        <input class="${fieldClass(view.username)}" autocomplete="username" type="text" data-val="true" data-val-maxlength="${t('Use at most {1} characters.', 'Username', 100)}" data-val-maxlength-max="100" data-val-minlength="${t('Use at least {1} characters.', 'Username', 3)}" data-val-minlength-min="3" data-val-required="${required}" id="Input_Username" maxlength="100" name="Input.Username" value="${view.username.value ?? ''}" />
                        ${validation('Input.Username', view.username)}
                    </div>
                    <div class="col-12">
                        <label class="form-label" for="Input_Email">${t('Email')} <span class="text-muted small">${t('(optional)')}</span></label>
                        <input class="${fieldClass(view.email)}" type="email" autocomplete="email" data-val="true" data-val-email="${t('Enter a valid email address.')}" id="Input_Email" name="Input.Email" value="${view.email.value ?? ''}" />
                    </div>
                    <div class="col-12">
                        <label class="form-label" for="Input_Password">${t('Password')} <span class="text-danger">*</span></label>
                        <input class="${fieldClass(view.password)}" type="password" autocomplete="new-password" data-val="true" data-val-minlength="${t('Use at least {1} characters.', 'Password', 8)}" data-val-minlength-min="8" data-val-required="${required}" id="Input_Password" name="Input.Password" />
                        ${validation('Input.Password', view.password)}
                    </div>
                    <div class="col-12">
                        <label class="form-label" for="Input_ConfirmPassword">${t('Confirm Password')} <span class="text-danger">*</span></label>
                        <input class="${fieldClass(view.confirm)}" type="password" autocomplete="new-password" data-val="true" data-val-required="${required}" id="Input_ConfirmPassword" name="Input.ConfirmPassword" />
                        ${validation('Input.ConfirmPassword', view.confirm)}
                    </div>
                    <div class="col-12">
                        <label class="form-label" for="Input_TimeZoneId">${t('Time Zone')}</label>
                        <select class="form-select" id="setup-timezone" name="Input.TimeZoneId">
                            ${option('', t("Use each viewer's device time zone"))}${options}
                        </select>
                        <div class="form-text">${t('Times across the app are shown in this zone. You can change it later in Settings.')}</div>
                    </div>
                    <div class="col-12 mt-2">
                        <button type="submit" class="btn btn-primary w-100">${t('Create Admin Account')}</button>
                    </div>
                </div>
            ${antiforgery(view.antiforgery)}</form>
            <script src="${ctx.assets.asset('/js/setup-zone.js')}"></script>
        </div>
    </div>
</div>

`;
}

export function setupPage(ctx: PageContext, view: SetupView): Html {
    return layout(ctx, { title: ctx.texts.t('Initial Setup'), active: null, body: setupBody(ctx, view) });
}
