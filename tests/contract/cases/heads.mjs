// The pages that move to Node in #65 step 8 answer HEAD and their /Index aliases too (decision 51): Razor Pages answers
// HEAD with the GET handler, so routes.json has no HEAD row; routes-extra.json holds them (kind head) until the PR that
// maps a page entry, whose dump writes them. Each HEAD is recorded by status, type and Location, anonymous and as
// admin; the aliases by their digest, as every identity. The anonymous HEAD of /Auth/Setup and /Auth/ForgotPassword
// gets the redirect of a contract run, as their GET cases in auth.mjs do.
const PAGES = ['/', '/Index', '/Public', '/Public/Index', '/UserGuide', '/UserGuide/Index', '/Offline', '/Auth/Login',
    '/Auth/ForgotPassword', '/Auth/ResetPassword', '/Auth/Setup'];
const nameOf = path => (path === '/' ? 'root' : path.slice(1).toLowerCase().replace(/\//g, '-'));

export default [
    ...PAGES.map(path => ({
        name: `head-${nameOf(path)}`, method: 'HEAD', path, identities: ['anonymous', 'admin'], statusOnly: true,
    })),
    { name: 'alias-index', path: '/Index' },
    { name: 'alias-user-guide', path: '/UserGuide/Index' },
    { name: 'alias-public', path: '/Public/Index' },
];
