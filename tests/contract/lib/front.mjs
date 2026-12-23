// Which cases a run asks when Node's own front answers (APP_FRONT=node, #65 step 12): those whose route is in one of the
// two route tables, server/forwarded-routes.json and server/src/routes/hosting.ts. The others are left out and counted:
// their routes are .NET's until the page or area has moved. The count must be 0 before .NET leaves.
// With .NET in front (APP_FRONT=dotnet, the default) every case is asked.
import { appendFileSync, readFileSync } from 'node:fs';
import { loadRoutes, matchCase, routeIndex, splitTarget } from './cases.mjs';

// What the front itself answers but does not yet, so it would only show as differences: the PR that builds it takes its
// line out. The static files are in neither table.
export const NOT_BUILT = [
    /^GET \/api\/local\/status$/, /^POST \/api\/admin\/restart$/, // 12g
    /^(GET|POST) \/api\/tunnel\//, // the tunnels
];

// inTables(tables): whether a route of loadRoutes is in one of the tables. The entry of a page takes HEAD, its aliases
// and every handler too; another method on a path of the tables is refused by the front (kind unrouted).
export function inTables(tables) {
    const known = new Set(tables.flatMap(r => [r.pattern, ...(r.aliases ?? [])].flatMap(p =>
        [`${r.method} ${p}`, ...(r.page ? [`HEAD ${p}`] : [])])));
    const paths = new Set(tables.map(r => r.pattern));
    return ({ method, path, kind }) => {
        const own = splitTarget(path).path;
        return known.has(`${method} ${own}`) || (kind === 'unrouted' && paths.has(own)) || kind === 'static';
    };
}

// caseFilter(env): { asks(case), leave(n), left, report() }. A case that names no route of the list is asked, so that the
// mistake shows. report() prints the number and adds it to LEFT_OUT_FILE, from which run.sh makes its sum.
export async function caseFilter(env = process.env, tables = null) {
    if (env.APP_FRONT !== 'node') return { asks: () => true, leave() {}, left: 0, report() {} };
    const read = tables ?? [...JSON.parse(readFileSync(new URL('../../../server/forwarded-routes.json', import.meta.url), 'utf8')),
        ...(await import('../../../server/src/routes/hosting.ts')).HOSTING];
    const routes = loadRoutes();
    const index = routeIndex(routes);
    const answered = new Set(routes.filter(inTables(read)).map(r => `${r.method} ${r.path}`).filter(id => !NOT_BUILT.some(p => p.test(id))));
    const filter = {
        left: 0,
        asks(c) {
            const answers = request => {
                const { route } = matchCase(index, { method: 'GET', ...request });
                return route === undefined || answered.has(route);
            };
            // The token of a request comes from the page it is sent from (sendWithToken of identities.mjs)
            const needsPage = c.owner !== undefined && c.csrf !== false && !['GET', 'HEAD'].includes(c.method ?? 'GET');
            if (answers(c) && (!needsPage || answers({ path: c.owner }))) return true;
            filter.left++;
            return false;
        },
        leave(n) {
            filter.left += n;
        },
        report() {
            console.log(`APP_FRONT=node: ${filter.left} requests left out, Node does not answer their routes yet`);
            if (env.LEFT_OUT_FILE) appendFileSync(env.LEFT_OUT_FILE, `${filter.left}\n`);
        },
    };
    return filter;
}
