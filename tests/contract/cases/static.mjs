// What every visitor may load: a static file, the app manifests, the translations for the browser scripts, the user
// guide (behind sign-in), and the ACME challenge path (404 while Let's Encrypt is off, as in a contract run).
export default [
    { name: 'static-file', path: '/favicon.svg', route: '/{**file}' },
    { name: 'static-missing', path: '/nope.txt', route: '/{**file}' },
    { name: 'manifest', path: '/manifest.webmanifest' },
    { name: 'terminal-manifest', path: '/terminal.webmanifest' },
    // The whole translation catalog: too large for one record line, and every new text changes it.
    { name: 'i18n', path: '/i18n/de.js', route: '/i18n/{code}.js', statusOnly: true },
    { name: 'i18n-unknown', path: '/i18n/xx.js', route: '/i18n/{code}.js' },
    { name: 'guide', path: '/guide/index.html' },
    { name: 'guide-file', path: '/guide/favicon.svg', route: '/guide/{**path}' },
    { name: 'guide-missing', path: '/guide/nope.css', route: '/guide/{**path}' },
    // The guide page's own resource (user-guide.html, outside the guide/ prefix since #65 step 7b) is not served raw
    { name: 'guide-raw', path: '/guide/user-guide.html', route: '/guide/{**path}' },
    { name: 'acme', path: '/.well-known/acme-challenge/contract-token', route: '/.well-known/acme-challenge/{token}' },
];
