// The card "HTTPS / TLS" of the tab "Network" of the Settings page, and what its forms save (#65 step 11), a 1:1 port of
// Index.cshtml: a certificate from Let's Encrypt, or a file of one's own, and the restart. What is saved here counts from the next
// start of the server on. So a certificate file is checked with its password before it is saved, and refused when the server could
// not serve it (hosting/cert-file.ts). Its password is never on the page, in the log or in a message.
import { dirname } from 'node:path';
import {
    CERT_MAX_BYTES, certificateFit, exchangeCertificate, hasCertificate, readCertificate, removeCertificate, type Fit,
} from '../../hosting/cert-file.ts';
import { issuerNotice } from '../../hosting/certificate.ts';
import { HTTPS_PORT, httpsSettings } from '../../hosting/settings.ts';
import { empty } from '../../lib/answers.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { setting, setValue } from '../../lib/settings.ts';
import { readUpload, type Upload } from '../../lib/upload.ts';
import type { Db } from '../../db/sqlite.ts';
import { attrs, html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { readForm, type Form } from '../../signin/logout.ts';
import { done, failed, flag, number, textOrNull } from './answer.ts';
import { lockedByProxy } from './network-tunnel.ts';
import type { Request, Run, SettingsDeps, View } from './types.ts';

const PASSWORD = 'https.cert.password';
const dataDir = (deps: SettingsDeps): string => dirname(deps.db!.file);

function letsEncryptForm(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    const { mode, enabled, domain, letsencrypt } = httpsSettings(v.db);
    return html`
                            <form method="post" action="/Settings?handler=SaveLetsEncrypt">
                                <div class="row g-3 mb-3">
                                    <div class="col-12">
                                        <div class="form-check form-switch">
                                            <input class="form-check-input" type="checkbox" id="le-enabled"
                                                   name="leEnabled" value="true"${attrs({ checked: mode === 'letsencrypt' && enabled })} />
                                            <label class="form-check-label" for="le-enabled">${t('Enable automatic HTTPS')}</label>
                                        </div>
                                    </div>
                                    <div class="col-md-6">
                                        <label class="form-label small mb-1">${t('Domain')}</label>
                                        <input type="text" name="leDomain" class="form-control form-control-sm"${attrs({ value: domain })} placeholder="${t('e.g. inventory.mycompany.com')}" />
                                    </div>
                                    <div class="col-md-6">
                                        <label class="form-label small mb-1">${t('Email')} <span class="text-muted">${t('(renewal notices)')}</span></label>
                                        <input type="email" name="leEmail" class="form-control form-control-sm"${attrs({ value: letsencrypt.email })} placeholder="you@example.com" autocomplete="email" />
                                    </div>
                                    <div class="col-12">
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="le-tos"
                                                   name="leAcceptTos" value="true"${attrs({ checked: letsencrypt.tos })} />
                                            <label class="form-check-label small" for="le-tos">
                                                ${THtml("I accept the <a href='https://letsencrypt.org/repository/' target='_blank' rel='noopener'>Let's Encrypt Terms of Service</a>")}
                                            </label>
                                        </div>
                                    </div>
                                </div>
                                <button type="submit" class="btn btn-sm btn-primary"><i class="bi bi-floppy me-1"></i>${t('Save')}</button>
                                ${tokenField(v.raw)}
                            </form>`;
}

function certificateForm(v: View, uploaded: boolean): Html {
    const { t } = v.ctx.texts;
    const { enabled, domain } = httpsSettings(v.db);
    const missing = v.deps.host.missingIssuer; // of the certificate served since the start
    return html`
                            <form method="post" action="/Settings?handler=SaveHttps" enctype="multipart/form-data">
                                <div class="row g-3 mb-3">
                                    <div class="col-12">
                                        <div class="form-check form-switch">
                                            <input class="form-check-input" type="checkbox" id="https-enabled"
                                                   name="httpsEnabled" value="true"${attrs({ checked: enabled })} />
                                            <label class="form-check-label" for="https-enabled">${t('Enable HTTPS')}</label>
                                        </div>
                                    </div>
                                    <div class="col-md-8">
                                        <label class="form-label small mb-1">${t('Domain')} <span class="text-muted">${t('(for display only)')}</span></label>
                                        <input type="text" name="httpsDomain" class="form-control form-control-sm"${attrs({ value: domain })} placeholder="${t('e.g. inventory.mycompany.com')}" />
                                    </div>
                                    <div class="col-md-4">
                                        <label class="form-label small mb-1">${t('Port')}</label>
                                        <input type="number" name="httpsPort" class="form-control form-control-sm"
                                               value="${tryParseInt(setting(v.db, 'https.port') ?? '') ?? HTTPS_PORT}" min="1" max="65535" />
                                    </div>
                                    <div class="col-md-8">
                                        <label class="form-label small mb-1">
                                            ${t('Certificate (.pfx)')}${uploaded ? html`
                                            <span class="text-success ms-1"><i class="bi bi-check-circle-fill"></i> ${t('Certificate uploaded')}</span>` : ''}
                                        </label>
                                        <input type="file" name="certFile" class="form-control form-control-sm" accept=".pfx" />
                                        <div class="form-text">${t('Upload a new .pfx to replace the existing certificate.')}</div>
                                    </div>
                                    <div class="col-md-4">
                                        <label class="form-label small mb-1">${t('Certificate Password')}</label>
                                        <input type="password" name="httpsCertPassword" class="form-control form-control-sm"
                                               placeholder="${t('Leave blank to keep current')}" autocomplete="new-password" />
                                    </div>${uploaded && missing ? html`
                                    <div class="col-12">
                                        <div class="alert alert-warning small py-2 mb-0">${issuerNotice(t, missing)}</div>
                                    </div>` : ''}
                                </div>
                                <div class="d-flex gap-2 align-items-center flex-wrap">
                                    <button type="submit" class="btn btn-sm btn-primary">
                                        <i class="bi bi-floppy me-1"></i>${t('Save')}
                                    </button>${uploaded ? html`
                                    <button type="button" class="btn btn-sm btn-outline-danger" onclick="clearHttpsCert()">
                                        <i class="bi bi-trash me-1"></i>${t('Remove Certificate')}
                                    </button>` : ''}${v.deps.app.supervised ? html`
                                    <button type="button" class="btn btn-sm btn-outline-secondary" onclick="restartService()">
                                        <i class="bi bi-arrow-clockwise me-1"></i>${t('Restart Service')}
                                    </button>
                                    <span id="restart-status" class="small text-muted"></span>` : ''}
                                </div>
                                ${tokenField(v.raw)}
                            </form>`;
}

export function httpsCards(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    const { enabled, mode } = httpsSettings(v.db);
    const orders = v.deps.host.letsEncrypt !== false;
    const uploaded = hasCertificate(dataDir(v.deps));
    const active = enabled && (orders || mode !== 'letsencrypt');
    return html`
                <div class="accordion-item">
                    <h2 class="accordion-header">
                        <button class="accordion-button ${enabled || uploaded ? '' : 'collapsed'}"
                                type="button" data-bs-toggle="collapse" data-bs-target="#https-section">
                            <i class="bi bi-lock me-2 text-primary"></i>
                            ${t('HTTPS / TLS (Port 443)')}${active ? html`
                            <span class="badge bg-success ms-2">${t('Active')}</span>` : uploaded ? html`
                            <span class="badge bg-warning text-dark ms-2">${t('Cert uploaded, disabled')}</span>` : ''}
                        </button>
                    </h2>
                    <div id="https-section" class="accordion-collapse collapse ${enabled || uploaded ? 'show' : ''}">
                        <div class="accordion-body">
                            <h6 class="mb-2"><i class="bi bi-magic me-1"></i>${t("Automatic certificate (Let's Encrypt)")}</h6>${orders ? html`
                            <p class="text-muted small mb-3">
                                ${t("Inventory Store can obtain and automatically renew a free certificate from Let's Encrypt.")}
                                ${THtml("Your domain's DNS must point to this server, and ports <strong>80</strong> and <strong>443</strong> must be reachable from the internet.")}
                                ${t('Changes take effect after restarting the service.')}
                            </p>${letsEncryptForm(v)}` : html`
                            <div class="alert alert-info small py-2 mb-0">${t("Let's Encrypt is not available in this version. HTTPS needs a certificate file.")}</div>`}

                            <hr class="my-4" />

                            <h6 class="mb-2"><i class="bi bi-upload me-1"></i>${t('Or upload your own certificate')}</h6>
                            <p class="text-muted small mb-3">
                                ${t('Serve Inventory Store over HTTPS on your own domain using a certificate you provide.')}
                                ${THtml('Supply a <strong>.pfx</strong> file (certificate + private key bundled together).')}
                                ${t('Changes take effect after restarting the service.')}
                            </p>${certificateForm(v, uploaded)}${uploaded ? '' : html`
                            <div class="alert alert-info small py-2 mt-3 mb-0">
                                <strong>${t('How to create a .pfx:')}</strong>
                                ${t("If you have a PEM cert from Let's Encrypt or another CA, combine it with:")}
                                <code>openssl pkcs12 -export -out https.pfx -inkey privkey.pem -in fullchain.pem</code>
                            </div>`}
                        </div>
                    </div>
                </div>`;
}

/** A `string?` trimmed; null when nothing is left. */
function trimmed(form: Form, name: string): string | null {
    const value = textOrNull(form, name);
    return value === null ? null : trimNet(value);
}

/** The form with the file, sent as multipart/form-data; without a file any form does. */
async function sentHttps({ c }: Request): Promise<Upload | 400 | 413> {
    if (/^multipart\/form-data/i.test(c.req.header('Content-Type') ?? '')) return readUpload(c, 'certFile', CERT_MAX_BYTES);
    const form = await readForm(c);
    return form === null ? 413 : { file: null, form, waitedAt: null };
}

interface Checked {
    /** Why nothing may be saved; null: it fits, or there is nothing to check */
    readonly problem: string | null;
    /** The password to save; undefined: the saved one stays */
    readonly password?: string | null;
}

/**
 * Whether the pair that would count from now on fits: the new file or the one in place, the typed password or the saved one. Each
 * password is tried once, so the check inside the write costs nothing when the one before it saw the same settings.
 */
function checker({ t, deps }: Request, file: Uint8Array | null, typed: string | null, enabled: boolean): (db: Db) => Checked {
    const password = typed === null ? {} : { password: typed };
    const counts = file === null && typed === null && !enabled ? null : file ?? readCertificate(dataDir(deps));
    if (counts === null) return () => ({ problem: null, ...password });
    const changes = file !== null || typed !== null;
    const tried = new Map<string | null, Fit>();
    const fits = (tryWith: string | null): Fit => {
        const fit = tried.get(tryWith) ?? certificateFit(counts, tryWith);
        tried.set(tryWith, fit);
        return fit;
    };
    return (db) => {
        // The pair that counts already: a new port or domain must not depend on it
        const before = httpsSettings(db);
        if (!changes && before.enabled && before.mode === 'manual') return { problem: null };
        const saved = setting(db, PASSWORD) ?? null;
        const fit = fits(typed ?? saved);
        if (fit === 'fits') return { problem: null, ...password };
        // A new file without a password: the one of the file before must not stay beside it
        if (file !== null && typed === null && saved !== null && fits(null) === 'fits') return { problem: null, password: null };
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
            if (file !== null) put(file);
            return null;
        });
    });
    return problem === null ? done('network', r.t('HTTPS settings saved. Restart the service for changes to take effect.')) : failed('network', problem);
};

export const saveLetsEncrypt: Run = async (r) => {
    const { form, t, deps } = r;
    const locked = lockedByProxy(r);
    if (locked !== null) return locked;
    if (deps.host.letsEncrypt === false) return failed('network', t("Let's Encrypt is not available in this version. HTTPS needs a certificate file."));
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

export const clearHttpsCert: Run = async (r) => {
    const locked = lockedByProxy(r);
    if (locked !== null) return locked;
    await removeCertificate(dataDir(r.deps), () => r.write((db) => {
        const now = new Date(r.deps.now());
        // First the keys that may be new: writing one that is there uses up an id of the table
        setValue(db, PASSWORD, null, now);
        setValue(db, 'https.enabled', 'false', now);
    }));
    return done('network', r.t('Certificate removed. Restart the service to disable HTTPS.'));
};
