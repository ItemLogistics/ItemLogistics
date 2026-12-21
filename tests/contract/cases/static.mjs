// What every visitor may load: a static file, the app manifests, the translations for the browser scripts, the user
// guide (behind sign-in), and the ACME challenge path (404 while Let's Encrypt is off, as in a contract run).
// The guide's edges (#65 step 8f, recorded from the .NET app before the guide's files moved to Node): another case of
// the prefix or of a name, a %2F inside a name, a trailing slash, a dotfile, a backslash, and no name at all.
import { refusedBy } from '../lib/cases.mjs';
import { SIGNED_IN } from '../lib/identities.mjs';

const GUIDE_FILE = '/guide/{**path}';
const guide = (name, path, more = {}) => ({ name, path, route: GUIDE_FILE, ...more });

export default [
    { name: 'static-file', path: '/favicon.svg', route: '/{**file}' },
    { name: 'static-missing', path: '/nope.txt', route: '/{**file}' },
    { name: 'manifest', path: '/manifest.webmanifest' },
    { name: 'terminal-manifest', path: '/terminal.webmanifest' },
    // The whole translation catalog: too large for one record line, and every new text changes it.
    { name: 'i18n', path: '/i18n/de.js', route: '/i18n/{code}.js', statusOnly: true },
    { name: 'i18n-unknown', path: '/i18n/xx.js', route: '/i18n/{code}.js' },
    { name: 'guide', path: '/guide/index.html' },
    guide('guide-file', '/guide/favicon.svg'),
    guide('guide-missing', '/guide/nope.css'),
    // The guide page's own resource (user-guide.html, outside the guide/ prefix since #65 step 7b) is not served raw
    guide('guide-raw', '/guide/user-guide.html'),
    // Its bytes are compared in tests/node-host/guide.test.mjs (tests/fixtures/guide-files.json)
    guide('guide-css', '/guide/theme.css', { statusOnly: true }),
    guide('guide-upper', '/GUIDE/favicon.svg'),
    { name: 'guide-index-upper', path: '/guide/INDEX.HTML', route: '/guide/index.html' },
    guide('guide-case', '/guide/FAVICON.svg'),
    guide('guide-encoded-slash', '/guide/fonts%2FInter-latin.woff2'),
    guide('guide-trailing-slash', '/guide/favicon.svg/'),
    guide('guide-dotfile', '/guide/.hidden'),
    guide('guide-backslash', '/guide/..%5C..%5Cinternal%5Cx'),
    // Signed in, the Development app of a contract run answers it with its exception page (the production answer, 400
    // with no body, is checked by .forgejo/scripts/package-linux.sh), so only the refused identities
    guide('guide-empty', '/guide/', {
        identities: refusedBy(SIGNED_IN),
        partial: 'signed in, a contract run (Development) shows the exception page; package-linux.sh checks the 400',
    }),
    { name: 'acme', path: '/.well-known/acme-challenge/contract-token', route: '/.well-known/acme-challenge/{token}' },
];
