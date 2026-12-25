// The direct run (run-direct.sh, #65 step 11): the network tab of Settings and its forms as installed, without the
// reverse proxy in front, where phase A sees only the notice that the proxy owns the address and TLS. The app reads the
// HTTPS settings at its start only, so nothing here opens a port or orders a certificate. The pages are recorded by their
// fingerprint: with nothing saved, with Let's Encrypt, and with a certificate. Then the forms, each with its messages, the settings it saves and whether the certificate file exists (verify cert-file); they go on
// from what the ones before them saved, as they do for a user, so each names the one before it in after.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const page = (name, more = {}) => ({ name, method: 'GET', path: '/Settings?tab=network', fingerprint: true, ...more });
const post = (name, handler, form, more = {}) =>
    ({ name, path: `/Settings?handler=${handler}`, form, owner: '/Settings?tab=network', verify: 'cert-file', ...more });
const de = { lang: 'de' };
const UPLOAD = '0123456789abcdef'.repeat(2);
const CERT_PASSWORD = 'contract-cert-password';
const folder = dataDir => join(dataDir, 'contract-cert');
const pfx = ({ dataDir }) => ({ certFile: { name: 'my site.pfx', type: 'application/x-pkcs12', content: readFileSync(join(folder(dataDir), 'https.pfx')) } });
const noPfx = { certFile: { name: 'https.pfx', type: 'application/x-pkcs12', content: 'no certificate' } };
const lets = { leEnabled: 'true', leDomain: ' inventory.example.test ', leEmail: ' admin@example.test ', leAcceptTos: 'true' };
const letsSaved = {
    'https.mode': 'letsencrypt', 'https.enabled': 'true', 'https.port': '443', 'https.domain': 'inventory.example.test',
    'https.letsencrypt.email': 'admin@example.test', 'https.letsencrypt.tos': 'true',
};

// A certificate of its own (certificate and key in one .pfx, as the form asks for), gone again after the last case
export const setUp = ({ dataDir }) => {
    const dir = folder(dataDir), at = name => join(dir, name);
    const openssl = args => execFileSync('openssl', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    mkdirSync(dir, { recursive: true });
    openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=inventory.example.test', '-keyout', at('key.pem'), '-out', at('cert.pem')]);
    openssl(['pkcs12', '-export', '-out', at('https.pfx'), '-inkey', at('key.pem'), '-in', at('cert.pem'), '-passout', `pass:${CERT_PASSWORD}`]);
    return () => rmSync(dir, { recursive: true, force: true });
};

export default [
    page('network'),
    page('network-de', de),
    page('network-manager', { identity: 'manager' }),
    // The certificates of a server as installed, without HTTPS (#103)
    page('certificates', { path: '/Settings?tab=certificates' }),
    page('certificates-de', { path: '/Settings?tab=certificates', ...de }),
    page('network-info', { path: '/Settings?tab=info' }),
    page('network-lets-encrypt', { setting: letsSaved }),
    page('network-lets-encrypt-off', { setting: { ...letsSaved, 'https.enabled': 'false', 'https.letsencrypt.tos': 'false' } }),

    // No field at all, then without a file: only the settings
    post('save-https-none', 'SaveHttps', {}),
    post('save-https-no-file', 'SaveHttps', { httpsEnabled: 'false', httpsPort: '8443', httpsDomain: ' inventory.example.test ' }, { after: 'save-https-none' }),
    post('save-https-port-no-number', 'SaveHttps', { httpsEnabled: 'false', httpsPort: 'abc', httpsDomain: 'inventory.example.test' }, { after: 'save-https-no-file' }),
    post('save-https-port-high', 'SaveHttps', { httpsEnabled: 'false', httpsPort: '70000', httpsDomain: 'inventory.example.test' }, { after: 'save-https-port-no-number' }),
    post('clear-https-cert-no-file', 'ClearHttpsCert', {}, { after: 'save-https-port-high' }),
    // The certificate with its password; the password stays when the next form leaves it out
    post('save-https-file', 'SaveHttps', { httpsEnabled: 'true', httpsPort: '443', httpsDomain: 'inventory.example.test', httpsCertPassword: CERT_PASSWORD },
        { files: pfx, secrets: { 'https.cert.password': CERT_PASSWORD }, after: 'clear-https-cert-no-file' }),
    page('network-certificate', { after: 'save-https-file' }),
    page('network-certificate-de', { after: 'save-https-file', ...de }),
    post('save-https-keeps-password-de', 'SaveHttps', { httpsPort: '443', httpsDomain: '', httpsCertPassword: ' ' },
        { secrets: { 'https.cert.password': CERT_PASSWORD }, after: 'save-https-file', ...de }),
    page('network-certificate-off', { after: 'save-https-keeps-password-de' }),
    // A file that is no certificate, and an empty one
    post('save-https-no-certificate', 'SaveHttps', { httpsEnabled: 'true', httpsPort: '443' }, { files: noPfx, after: 'save-https-keeps-password-de' }),
    post('save-https-empty-file', 'SaveHttps', { httpsEnabled: 'true', httpsPort: '443' },
        { files: { certFile: { ...noPfx.certFile, content: '' } }, after: 'save-https-no-certificate' }),
    post('clear-https-cert-en', 'ClearHttpsCert', {}, { after: 'save-https-empty-file' }),
    post('clear-https-cert-de', 'ClearHttpsCert', {}, { after: 'clear-https-cert-en', ...de }),

    // Let's Encrypt: refused without a domain, an address or the terms, in this order; then saved, and switched off
    ...['en', 'de'].flatMap(lang => [
        post(`save-lets-encrypt-no-domain-${lang}`, 'SaveLetsEncrypt', { ...lets, leDomain: ' ' }, { lang }),
        post(`save-lets-encrypt-no-email-${lang}`, 'SaveLetsEncrypt', { ...lets, leEmail: '' }, { lang }),
        post(`save-lets-encrypt-no-terms-${lang}`, 'SaveLetsEncrypt', { ...lets, leAcceptTos: 'false' }, { lang }),
    ]),
    post('save-lets-encrypt-en', 'SaveLetsEncrypt', lets, { after: 'clear-https-cert-de' }),
    page('network-lets-encrypt-saved', { after: 'save-lets-encrypt-en' }),
    post('save-lets-encrypt-off-de', 'SaveLetsEncrypt', { leDomain: 'inventory.example.test', leEmail: 'admin@example.test' }, { after: 'save-lets-encrypt-en', ...de }),
    post('save-lets-encrypt-none', 'SaveLetsEncrypt', {}, { after: 'save-lets-encrypt-off-de' }),

    // An update from the browser (#103), from the server itself and without a proxy in front: this app is no package, so nothing is written
    { name: 'updates-signature', path: '/api/updates/signature' },
    { name: 'updates-package', path: `/api/updates/package/${UPLOAD}`, route: '/api/updates/package/{id}' },
    { name: 'updates-install', path: `/api/updates/${UPLOAD}/install`, route: '/api/updates/{id}/install' },
    { name: 'updates-discard-de', path: `/api/updates/${UPLOAD}/discard`, route: '/api/updates/{id}/discard', ...de },
    { name: 'certificates-names', path: '/api/certificates/names' },
    { name: 'certificates-names-de', path: '/api/certificates/names', ...de },
];
