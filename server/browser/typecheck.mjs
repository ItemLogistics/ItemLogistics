// Checks the types of the browser scripts, page by page:
//
//   node browser/typecheck.mjs [page...]     every page, or the ones named; exit code 1 when one of them has an error
//
// The scripts of a page share their names, so each page is a check of its own, with the scripts it loads: pages.json lists
// them. A name of a list is the script without its ending, "sw" the service worker. An entry is a list, or
//   { "with": "frame", "without": [...], "body": [...], "add": [...] }
// which is the list of another page without some scripts, with those the content of the page links (after the scripts of the
// head) and those that come last.
//
// What a check reads, all from types/ but the scripts:
//   x.ts and types/x.d.ts    for each script of the page; a script that is still .js counts with its .d.ts alone
//   types/absent/x.d.ts      for each script the page does not load: its names with "| undefined"
//   every other .d.ts        the shared ones: the libraries, the names the server writes, its answers. A type that an absent
//                            file names has to be here too, as the page does not read x.d.ts
// The service worker is no page: it is checked with its own .d.ts alone.
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TSC = join(HERE, '../node_modules/typescript/bin/tsc');
const WORKER = 'worker';
const SIDE_BY_SIDE = 4;

/** The names in a folder; none when it is missing, as Git keeps no empty folder. */
function namesIn(folder) {
    try {
        return readdirSync(folder, { withFileTypes: true });
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }
}
const filesIn = (folder, ending) => namesIn(folder).filter((e) => e.isFile() && ending.test(e.name)).map((e) => join(folder, e.name)).sort();

/** Every script of the folder server/ by its name, with the path of its source, .ts or .js. */
export function scriptSources(server) {
    const modules = join(server, 'src/modules');
    const paths = [join(server, 'browser'), join(server, 'wwwroot/js'), ...namesIn(modules).filter((e) => e.isDirectory()).map((module) => join(modules, module.name, 'js'))]
        .flatMap((folder) => filesIn(folder, /^[^.]+\.[jt]s$/)).concat(filesIn(join(server, 'wwwroot'), /^sw\.js$/));
    const sources = new Map();
    for (const path of paths) {
        const name = basename(path).slice(0, -3);
        if (sources.has(name)) throw new Error(`two scripts have the name ${name}: ${sources.get(name)} and ${path}`);
        sources.set(name, path);
    }
    return sources;
}

/** The scripts of each page in the order the page loads them, from browser/pages.json. */
export function pageLists(server) {
    const entries = JSON.parse(readFileSync(join(server, 'browser/pages.json'), 'utf8'));
    const listOf = (page, asked = []) => {
        const entry = entries[page];
        if (entry === undefined || asked.includes(page)) throw new Error(`pages.json: "${page}" is ${entry === undefined ? 'not there' : 'made from itself'}`);
        if (Array.isArray(entry)) return entry;
        const { with: from, without = [], body = [], add = [] } = entry, base = listOf(from, [...asked, page]);
        const missing = without.filter((name) => !base.includes(name));
        if (missing.length > 0) throw new Error(`pages.json: "${page}" leaves out ${missing.join(', ')}, which "${from}" does not have`);
        const rest = base.filter((name) => !without.includes(name)), content = rest.indexOf('app-config');
        return [...rest.slice(0, content), ...body, ...rest.slice(content), ...add];
    };
    return new Map(Object.keys(entries).map((page) => [page, listOf(page)]));
}

/** The files the check of a page reads. */
function filesOf(server, page, list, sources) {
    const unknown = list.filter((name) => !sources.has(name));
    if (unknown.length > 0) throw new Error(`pages.json: "${page}" has ${unknown.join(', ')}, and there is no such script`);
    const types = filesIn(join(server, 'browser/types'), /\.d\.ts$/), nameOf = (path) => basename(path, '.d.ts');
    const absent = filesIn(join(server, 'browser/types/absent'), /\.d\.ts$/);
    return [
        ...types.filter((path) => (sources.has(nameOf(path)) ? list.includes(nameOf(path)) : page !== WORKER)),
        ...(page === WORKER ? [] : absent.filter((path) => !list.includes(nameOf(path)))),
        ...list.map((name) => sources.get(name)).filter((path) => path.endsWith('.ts')),
    ];
}

/** Runs the compiler on one page; what it reports, one entry for each error with the lines that belong to it. */
function errorsOf(server, folder, page, files) {
    const config = join(folder, `${page}.json`);
    writeFileSync(config, JSON.stringify({ extends: join(HERE, 'tsconfig.json'), files, ...(page === WORKER ? { compilerOptions: { lib: ['es2022', 'webworker'] } } : {}) }));
    return new Promise((resolve, reject) => {
        execFile(process.execPath, [TSC, '-p', config, '--pretty', 'false'], { cwd: server, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
            const errors = stdout.trimEnd().split(/\r?\n(?!\s)/).filter((text) => text !== '');
            if (error !== null && (typeof error.code !== 'number' || errors.length === 0)) reject(new Error(`${page}: the compiler did not run: ${stderr || error.message}`));
            else resolve(errors);
        });
    });
}

/** Checks these pages of the folder server/ (all without a list): each error once, with the pages that have it. */
export async function checkPages(server, asked = []) {
    const lists = pageLists(server), sources = scriptSources(server), pages = asked.length === 0 ? [...lists.keys()] : asked;
    for (const page of pages) if (!lists.has(page)) throw new Error(`no page "${page}"; there are ${[...lists.keys()].join(', ')}`);
    const folder = mkdtempSync(join(tmpdir(), 'il-typecheck-')), errors = new Map(), waiting = [...pages];
    try {
        await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => {
            for (let page = waiting.shift(); page !== undefined; page = waiting.shift())
                errors.set(page, await errorsOf(server, folder, page, filesOf(server, page, lists.get(page), sources)));
        }));
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
    // In the order of the pages, whichever was ready first
    const found = new Map();
    for (const page of pages) for (const error of errors.get(page)) found.set(error, [...found.get(error) ?? [], page]);
    return { pages, errors: [...found].map(([error, on]) => ({ error, pages: on })) };
}

if (import.meta.main) {
    try {
        const { pages, errors } = await checkPages(join(HERE, '..'), process.argv.slice(2));
        for (const { error, pages: on } of errors) console.log(`${error}\n    on ${on.length > 4 ? `${on.slice(0, 3).join(', ')} and ${on.length - 3} more` : on.join(', ')}`);
        console.log(`browser scripts: ${pages.length} page lists checked, errors: ${errors.length}`);
        process.exitCode = errors.length === 0 ? 0 : 1;
    } catch (error) {
        console.error(error.message);
        process.exitCode = 2;
    }
}
