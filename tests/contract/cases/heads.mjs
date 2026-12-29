// The pages that moved to Node in #65 steps 8 and 10f, /Account (#13) and Settings (step 11), answer HEAD and their /Index aliases
// too. Razor Pages answered HEAD with the GET handler, so these HEADs had no row of their own; each page's Node
// entry now gives routes.json a HEAD row (kind minimal) for it, and routes-extra.json keeps head rows only for a page that has
// not moved yet (Settings). Those of /Inventory are in inventory-page.mjs. Each HEAD is recorded by
// status, type and Location, anonymous and as admin; the aliases by their digest, as every identity. The anonymous HEAD
// of /Auth/Setup and /Auth/ForgotPassword gets the redirect of a contract run, as their GET cases in auth.mjs do.
const PAGES = ['/', '/Public', '/Public/Index', '/UserGuide', '/UserGuide/Index', '/Offline', '/Auth/Login',
    '/Auth/ForgotPassword', '/Auth/ResetPassword', '/Auth/Setup', '/Account', '/Orders', '/Orders/Index', '/Services', '/Services/Index', '/Software', '/Software/Index', '/Clients', '/Clients/Index', '/Terminal', '/Terminal/Index',
    '/Settings', '/Settings/Index'];
const nameOf = path => (path === '/' ? 'root' : path.slice(1).toLowerCase().replace(/\//g, '-'));

export default [
    ...PAGES.map(path => ({
        name: `head-${nameOf(path)}`, method: 'HEAD', path, identities: ['anonymous', 'admin'], statusOnly: true,
    })),
    { name: 'alias-user-guide', path: '/UserGuide/Index' },
    { name: 'alias-public', path: '/Public/Index' },
    { name: 'alias-clients', path: '/Clients/Index' },
    { name: 'alias-orders', path: '/Orders/Index' },
    { name: 'alias-services', path: '/Services/Index' },
    { name: 'alias-software', path: '/Software/Index' },
    { name: 'alias-terminal', path: '/Terminal/Index' },
    { name: 'alias-settings', path: '/Settings/Index' },
];
