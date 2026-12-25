// The card "HTTPS / TLS" of the tab "Network" of the Settings page, and what its forms save (#65 step 11): a
// certificate from Let's Encrypt, or a file of one's own, and the restart. What is saved here counts from the next
// start of the server on. So a certificate file is checked with its password before it is saved, and refused when the server could
// not serve it (hosting/cert-file.ts); HTTPS with a file of one's own is refused without one. Its password is never on the page, in
// the log or in a message.
import { dirname } from 'node:path';
import { certificateChanged, recordEvent, switchedOn } from '../../audit/events.ts';
import {
    CERT_MAX_BYTES, exchangeCertificate, hasCertificate, readCertificate, readFit, removeCertificate, type ReadFit,
} from '../../hosting/cert-file.ts';
import { fileOfLocalCa } from '../../hosting/ca-file.ts';
import { issuerNotice } from '../../hosting/certificate.ts';
import { HTTPS_PORT, httpsSettings, type HttpsSettings } from '../../hosting/settings.ts';
import { empty } from '../../lib/answers.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { setting, setValue } from '../../lib/settings.ts';
import { readUpload, type Upload } from '../../lib/upload.ts';
import type { Db } from '../../db/sqlite.ts';
import { attrs, html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { sheet, state } from '../../pages/sheet.ts';
import { readForm, type Form } from '../../signin/logout.ts';
import type { Translate } from '../texts/catalog.ts';
import { done, failed, flag, number, textOrNull } from './answer.ts';
import type { Request, Run, SettingsDeps, View } from './types.ts';

const PASSWORD = 'https.cert.password';
const dataDir = (deps: SettingsDeps): string => dirname(deps.db!.file);

/** Whether the server takes its certificate from Let's Encrypt, and not from the file. */
const automatic = ({ enabled, mode }: HttpsSettings): boolean => enabled && mode === 'letsencrypt';

function letsEncryptForm(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    const settings = httpsSettings(v.db), { domain, letsencrypt } = settings;
    return html`
                <form method="post" action="/Settings?handler=SaveLetsEncrypt">
                    <div class="il-form">
                        <div class="form-check form-switch il-full">
                            <input class="form-check-input" type="checkbox" id="le-enabled"
                                   name="leEnabled" value="true"${attrs({ checked: automatic(settings) })} />
                            <label class="form-check-label" for="le-enabled">${t('Enable automatic HTTPS')}</label>
                        </div>
                        <label for="le-domain">${t('Domain')}</label>
                        <input type="text" id="le-domain" name="leDomain" class="form-control"${attrs({ value: domain })} placeholder="${t('e.g. inventory.mycompany.com')}" />
                        <label for="le-email">${t('Email')} <small>${t('(renewal notices)')}</small></label>
                        <input type="email" id="le-email" name="leEmail" class="form-control"${attrs({ value: letsencrypt.email })} placeholder="you@example.com" autocomplete="email" />
                        <div class="form-check il-full">
                            <input class="form-check-input" type="checkbox" id="le-tos" name="leAcceptTos" value="true"${attrs({ checked: letsencrypt.tos })} />
                            <label class="form-check-label" for="le-tos">
                                ${THtml("I accept the <a href='https://letsencrypt.org/repository/' target='_blank' rel='noopener'>Let's Encrypt Terms of Service</a>")}
                            </label>
                        </div>
                    </div>
                    <div class="il-set-go">
                        <button type="submit" class="btn il-btn il-btn-go"><i class="bi bi-floppy" aria-hidden="true"></i>${t('Save')}</button>
                    </div>
                    ${tokenField(v.raw)}
                </form>`;
}

/**
 * The file in place, which counts from the next start on, comes from the server's own authority: the script asks with this sentence
 * before it is replaced or removed, or HTTPS with it is switched off.
 */
function localNote({ ctx: { texts: { t } }, deps }: View): Html | '' {
    return !fileOfLocalCa(dataDir(deps)) ? '' : html`
                    <div class="il-note mt-3 mb-0">
                        <i class="bi bi-shield-lock" aria-hidden="true"></i>
                        <div>
                            <span id="local-ca">${t("This certificate comes from the server's own certificate authority. Without it, devices that only trust this authority warn about the app.")}</span>
                            <a href="/Settings?tab=certificates">${t('Certificates')}</a>
                        </div>
                    </div>`;
}

function certificateForm(v: View, uploaded: boolean): Html {
    const { t } = v.ctx.texts;
    const settings = httpsSettings(v.db), { enabled, domain } = settings;
    const missing = v.deps.host.missingIssuer; // of the certificate served since the start
    return html`
                <form method="post" action="/Settings?handler=SaveHttps" enctype="multipart/form-data">
                    <div class="il-form">
                        <div class="form-check form-switch il-full">
                            <input class="form-check-input" type="checkbox" id="https-enabled" name="httpsEnabled" value="true"${attrs({ checked: enabled && !automatic(settings) })} />
                            <label class="form-check-label" for="https-enabled">${t('Enable HTTPS')}</label>
                        </div>
                        <label for="https-domain">${t('Domain')} <small>${t('(for display only)')}</small></label>
                        <input type="text" id="https-domain" name="httpsDomain" class="form-control"${attrs({ value: domain })} placeholder="${t('e.g. inventory.mycompany.com')}" />
                        <label for="https-port">${t('Port')}</label>
                        <input type="number" id="https-port" name="httpsPort" class="form-control"
                               value="${tryParseInt(setting(v.db, 'https.port') ?? '') ?? HTTPS_PORT}" min="1" max="65535" />
                        <label for="https-cert">${t('Certificate (.pfx)')}</label>
                        <div>
                            <input type="file" id="https-cert" name="certFile" class="form-control" accept=".pfx" />
                            <div class="form-text">${uploaded ? html`${state('ok', 'bi-check-circle', t('Certificate uploaded'))}<br />` : ''}${t('Upload a new .pfx to replace the existing certificate.')}</div>
                        </div>
                        <label for="https-password">${t('Certificate Password')}</label>
                        <input type="password" id="https-password" name="httpsCertPassword" class="form-control"
                               placeholder="${t('Leave blank to keep current')}" autocomplete="new-password" />
                    </div>${uploaded && missing ? html`
                    <div class="alert alert-warning mt-3 mb-0">${issuerNotice(t, missing)}</div>` : ''}${uploaded ? localNote(v) : ''}
                    <div class="il-set-go">
                        <button type="submit" class="btn il-btn il-btn-go"><i class="bi bi-floppy" aria-hidden="true"></i>${t('Save')}</button>${uploaded ? html`
                        <button type="button" class="btn il-btn il-btn-risk" onclick="clearHttpsCert()">
                            <i class="bi bi-trash" aria-hidden="true"></i>${t('Remove Certificate')}
                        </button>` : ''}${v.deps.app.supervised ? html`
                        ${restartButton(t)}` : ''}
                    </div>
                    ${tokenField(v.raw)}
                </form>`;
}

/** The button of wwwroot/js/settings-network.js and the place of its answer: only where systemd starts the server again. */
export const restartButton = (t: Translate): Html => html`<button type="button" class="btn il-btn" onclick="restartService()">
                            <i class="bi bi-arrow-clockwise" aria-hidden="true"></i>${t('Restart Service')}
                        </button>
                        <span id="restart-status" class="small text-muted" role="status"></span>`;

export function httpsCard(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    const { enabled } = httpsSettings(v.db);
    const uploaded = hasCertificate(dataDir(v.deps));
    return sheet(t('HTTPS / TLS (Port 443)'), html`
            <div id="https-section">
                <h3>${t("Automatic certificate (Let's Encrypt)")}</h3>
                <p class="il-set-say">
                    ${t("ItemLogistics can obtain and automatically renew a free certificate from Let's Encrypt.")}
                    ${THtml("Your domain's DNS must point to this server, and ports <strong>80</strong> and <strong>443</strong> must be reachable from the internet.")}
                    ${t('Changes take effect after restarting the service.')}
                </p>${letsEncryptForm(v)}
                <h3 class="il-set-next">${t('Or upload your own certificate')}</h3>
                <p class="il-set-say">
                    ${t('Serve ItemLogistics over HTTPS on your own domain using a certificate you provide.')}
                    ${THtml('Supply a <strong>.pfx</strong> file (certificate + private key bundled together).')}
                    ${t('Changes take effect after restarting the service.')}
                </p>${certificateForm(v, uploaded)}${uploaded ? '' : html`
                <div class="il-note mt-3">
                    <i class="bi bi-info-circle" aria-hidden="true"></i>
                    <div>
                        <strong>${t('How to create a .pfx:')}</strong>
                        ${t("If you have a PEM cert from Let's Encrypt or another CA, combine it with:")}
                        <code>openssl pkcs12 -export -out https.pfx -inkey privkey.pem -in fullchain.pem</code>
                    </div>
                </div>`}
            </div>`, enabled ? { side: state('ok', 'bi-check-circle', t('Active')) }
        : uploaded ? { side: state('warn', 'bi-exclamation-triangle', t('Cert uploaded, disabled')) } : {});
}

/** A `string?` trimmed; null when nothing is left. */
function trimmed(form: Form, name: string): string | null {
    const value = textOrNull(form, name);
    return value === null ? null : trimNet(value);
}

/** The answer of every form of the tab behind a reverse proxy, for a page that is old or a post without one; else null. */
const lockedByProxy = ({ deps, t }: Request): Response | null => (deps.app.proxy.enabled
    ? failed('network', t('Network settings are disabled when in a hosted environment. The reverse proxy owns the public address and TLS.')) : null);

/** The form with the file, sent as multipart/form-data; without a file any form does. */
async function sentHttps({ c }: Request): Promise<Upload | 400 | 413> {
    if (/^multipart\/form-data/i.test(c.req.header('Content-Type') ?? '')) return readUpload(c, 'certFile', CERT_MAX_BYTES);
    const form = await readForm(c);
    return form === null ? 413 : { file: null, name: null, form, waitedAt: null };
}

interface Checked {
    /** Why nothing may be saved; null: it fits, or there is nothing to check */
    readonly problem: string | null;
    /** The password to save; undefined: the saved one stays */
    readonly password?: string | null;
    /** The certificate that was checked and fits */
    readonly found?: ReadFit;
}

/** This form without its tick must not end the automatic certificate: its tick is off while that one is on. */
const keepsAutomatic = (t: Translate): string =>
    t("The automatic certificate is in use. To change to your own, switch on '{0}'. To end it, switch off '{1}' in its form. Nothing was saved.", t('Enable HTTPS'), t('Enable automatic HTTPS'));

/**
 * Whether the pair that would count from now on fits: the new file or the one in place, the typed password or the saved one. Each
 * password is tried once, so the check inside the write costs nothing when the one before it saw the same settings. Without any file
 * HTTPS cannot be on.
 */
function checker({ t, deps }: Request, file: Uint8Array | null, typed: string | null, enabled: boolean): (db: Db) => Checked {
    const password = typed === null ? {} : { password: typed };
    const counts = file === null && typed === null && !enabled ? null : file ?? readCertificate(dataDir(deps));
    if (counts === null) return (db) => {
        if (enabled) return { problem: t('There is no certificate yet. Choose a .pfx file. Nothing was saved.') };
        return automatic(httpsSettings(db)) ? { problem: keepsAutomatic(t) } : { problem: null, ...password };
    };
    const changes = file !== null || typed !== null;
    const tried = new Map<string | null, ReadFit>();
    const read = (tryWith: string | null): ReadFit => {
        const fit = tried.get(tryWith) ?? readFit(counts, tryWith);
        tried.set(tryWith, fit);
        return fit;
    };
    return (db) => {
        const before = httpsSettings(db);
        if (!enabled && automatic(before)) return { problem: keepsAutomatic(t) };
        // The pair that counts already: a new port or domain must not depend on it
        if (!changes && before.enabled && before.mode === 'manual') return { problem: null };
        const saved = setting(db, PASSWORD) ?? null;
        const found = read(typed ?? saved), { fit } = found;
        if (fit === 'fits') return { problem: null, ...password, found };
        // A new file without a password: the one of the file before must not stay beside it
        if (file !== null && typed === null && saved !== null && read(null).fit === 'fits') return { problem: null, password: null, found: read(null) };
        return {
            problem: fit === 'wrong password' ? t('The password does not fit this certificate file. Nothing was saved.')
                : t('This file does not hold a certificate for a server with its private key, or its form is not supported. Nothing was saved.'),
        };
    };
}

export const saveHttps: Run = async (r) => {
    const locked = lockedByProxy(r);
    if (locked !== null) return locked;
    const sent = await sentHttps(r);
    if (typeof sent === 'number') return empty(r.c, sent);
    const { file, form } = sent;
    const enabled = flag(form, 'httpsEnabled') === true, typed = textOrNull(form, 'httpsCertPassword');
    const port = number(form, 'httpsPort') ?? 0;
    const problem = await exchangeCertificate(dataDir(r.deps), async (put) => {
        const check = checker(r, file, typed, enabled);
        // First without the lock of the database: a file can take seconds to open
        return check(r.db).problem ?? r.write((db) => {
            const checked = check(db);
            if (checked.problem !== null) {
                put(null);
                return checked.problem;
            }
            const now = new Date(r.deps.now());
            setValue(db, 'https.mode', 'manual', now);
            setValue(db, 'https.enabled', enabled ? 'true' : 'false', now);
            // A number that is no port would end the next start of the server
            setValue(db, 'https.port', String(port >= 1 && port <= 65_535 ? port : HTTPS_PORT), now);
            setValue(db, 'https.domain', trimmed(form, 'httpsDomain'), now);
            if (checked.password !== undefined) setValue(db, PASSWORD, checked.password, now);
            if (file !== null) {
                put(file);
                recordEvent(db, certificateChanged('saved', checked.found?.names ?? [], checked.found?.until ?? null));
            }
            return null;
        });
    });
    return problem === null ? done('network', r.t('HTTPS settings saved. Restart the service for changes to take effect.')) : failed('network', problem);
};

export const saveLetsEncrypt: Run = async (r) => {
    const { form, t, deps } = r;
    const locked = lockedByProxy(r);
    if (locked !== null) return locked;
    const enabled = flag(form, 'leEnabled') === true, tos = flag(form, 'leAcceptTos') === true;
    const domain = trimmed(form, 'leDomain'), email = trimmed(form, 'leEmail');
    if (enabled) {
        if (domain === null) return failed('network', t("A domain name is required for Let's Encrypt."));
        if (email === null) return failed('network', t("An email address is required for Let's Encrypt."));
        if (!tos) return failed('network', t("You must accept the Let's Encrypt Terms of Service."));
    }
    const now = new Date(deps.now());
    await r.write((db) => {
        // First the keys that may be new, as in clearHttpsCert
        setValue(db, 'https.letsencrypt.email', email, now);
        setValue(db, 'https.letsencrypt.tos', tos ? 'true' : 'false', now);
        setValue(db, 'https.mode', 'letsencrypt', now);
        setValue(db, 'https.enabled', enabled ? 'true' : 'false', now);
        setValue(db, 'https.port', String(HTTPS_PORT), now);
        setValue(db, 'https.domain', domain, now);
    });
    return done('network', `${t("Let's Encrypt settings saved. Restart the service to obtain and enable the certificate.")} `
        + t('Make sure your domain points to this server and ports 80 and 443 are reachable.'));
};

/**
 * What the audit history says of the certificate about to be removed: null without one, and with the module off, when the file is
 * not even opened. One that cannot be read is without names and end: it can be removed all the same.
 */
function certificateToGo({ db, deps }: Request): Pick<ReadFit, 'names' | 'until'> | null {
    if (!switchedOn(db) || !hasCertificate(dataDir(deps))) return null;
    try {
        const file = readCertificate(dataDir(deps));
        return file === null ? null : readFit(file, setting(db, PASSWORD) ?? null);
    } catch {
        return { names: [], until: null };
    }
}

export const clearHttpsCert: Run = async (r) => {
    const locked = lockedByProxy(r);
    if (locked !== null) return locked;
    // With the automatic certificate in use, the file is only one left over
    let stays = false;
    await removeCertificate(dataDir(r.deps), () => {
        const gone = certificateToGo(r);
        return r.write((db) => {
            stays = automatic(httpsSettings(db));
            const now = new Date(r.deps.now());
            // First the keys that may be new: writing one that is there uses up an id of the table
            setValue(db, PASSWORD, null, now);
            if (!stays) setValue(db, 'https.enabled', 'false', now);
            if (gone !== null) recordEvent(db, certificateChanged('removed', gone.names, gone.until));
        });
    });
    return done('network', stays ? r.t('Certificate removed. The automatic certificate stays in use.') : r.t('Certificate removed. Restart the service to disable HTTPS.'));
};
