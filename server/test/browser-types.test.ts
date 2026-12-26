// What the compiler does not say about the types of the browser scripts (browser/types, #336): that a declared name is really
// given by its script, that nothing is declared twice where two declarations would melt into one, and that no script steps
// around the check. A script is looked at as soon as its files are there. The check itself, browser/typecheck.mjs, runs with
// npm run typecheck; here it gets a small folder with one mistake after the other and has to refuse each.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { type Node, SyntaxKind } from 'typescript/unstable/ast';
import { isAsExpression, isIdentifier, isMetaProperty, isParenthesizedExpression, isParenthesizedTypeNode, isSourceFile, isUnionTypeNode, isVariableDeclaration, isVariableStatement } from 'typescript/unstable/ast/is';
import { API } from 'typescript/unstable/sync';
import { html } from '../src/pages/html.ts';
import { layout } from '../src/pages/layout/index.ts';
import { context } from './pages-helpers.ts';

interface Checker {
    scriptSources(server: string): Map<string, string>;
    checkPages(server: string, pages?: string[]): Promise<{ pages: string[]; errors: { error: string; pages: string[] }[] }>;
}
const load = async <T>(path: string): Promise<T> => (await import(new URL(path, import.meta.url).href)) as T;
const { scriptSources, checkPages } = await load<Checker>('../browser/typecheck.mjs');
const { blankTsComments } = await load<{ blankTsComments(source: string): string }>('../../tests/scripts/stock-writes.mjs');
const SERVER = fileURLToPath(new URL('..', import.meta.url));

/** The line in x.d.ts below which the names stand that x.js gives without window; x.ts declares them itself. */
const TOP_LEVEL = '// top level: goes when the script is TypeScript';
/** The shared files that may declare names: those of the libraries, and those the server writes. */
const NAMES_OF_OTHERS = ['from-server', 'libraries'];
/** The files that add to what the compiler knows of the browser. */
const ADDS_TO_BROWSER = ['strict', 'sw'];

const compiler = new API({ cwd: SERVER });
after(() => compiler.close());

interface Declared { name: string; at: number; mayBeMissing: boolean }
interface Source {
    text: string;
    /** The names it declares at its top level */
    names: Declared[];
    /** Its interfaces and types, wherever they stand */
    types: string[];
    /** The ways around the check: "any", switched off, or a module instead of a script */
    waysAround: string[];
    hasNamespace: boolean;
}

/** Whether a type itself allows undefined, and not only what a function of that type gives back. */
const allowsUndefined = (type: Node | undefined): boolean => type !== undefined
    && (type.kind === SyntaxKind.UndefinedKeyword || (isParenthesizedTypeNode(type) ? allowsUndefined(type.type) : isUnionTypeNode(type) && type.types.some(allowsUndefined)));
const unwrapped = (node: Node): Node => (isParenthesizedExpression(node) ? unwrapped(node.expression) : node);
const nameOf = (node: Node): string => {
    const { name } = node as Node & { name?: Node };
    return name !== undefined && isIdentifier(name) ? name.text : '(no name)';
};

/** What a file declares, as the parser of the compiler reads it. */
function sourceOf(file: Node, text: string): Source {
    const names: Declared[] = [], types: string[] = [], ways = new Set<string>(), lines = text.split('\n'), codeLines = blankTsComments(text).split('\n');
    let hasNamespace = false;
    const declares = (node: Node, type?: Node): void => void names.push({ name: nameOf(node), at: node.end, mayBeMissing: allowsUndefined(type) });
    const hasReason = (end: number): boolean => {
        const at = text.slice(0, end).split('\n').length - 1;
        return codeLines[at] !== lines[at] || (at > 0 && codeLines[at - 1]!.trim() === '' && lines[at - 1]!.trim() !== '');
    };
    const look = (node: Node): void => {
        const atTop = isSourceFile(node.parent);
        if (isVariableStatement(node) && atTop) for (const one of node.declarationList.declarations) if (isVariableDeclaration(one)) declares(one, one.type);
        if ((node.kind === SyntaxKind.FunctionDeclaration || node.kind === SyntaxKind.ClassDeclaration) && atTop) declares(node);
        if (node.kind === SyntaxKind.InterfaceDeclaration || node.kind === SyntaxKind.TypeAliasDeclaration) types.push(nameOf(node));
        if (node.kind === SyntaxKind.ModuleDeclaration || node.kind === SyntaxKind.EnumDeclaration) hasNamespace = true;
        if (node.kind === SyntaxKind.AnyKeyword) ways.add('the type any');
        if ([SyntaxKind.ImportDeclaration, SyntaxKind.ImportEqualsDeclaration, SyntaxKind.ImportType, SyntaxKind.ImportKeyword].includes(node.kind) || (isMetaProperty(node) && node.keywordToken === SyntaxKind.ImportKeyword)) ways.add('import');
        if ([SyntaxKind.ExportDeclaration, SyntaxKind.ExportAssignment, SyntaxKind.ExportKeyword].includes(node.kind)) ways.add('export');
        if (isAsExpression(node)) {
            const inner = unwrapped(node.expression);
            if (isAsExpression(inner) && inner.type.kind === SyntaxKind.UnknownKeyword && !hasReason(inner.end)) ways.add('"as unknown as" without a comment that says why');
        }
        node.forEachChild(look);
    };
    file.forEachChild(look);
    for (const [mark] of text.matchAll(/@ts-(?:ignore|expect-error|nocheck)/g)) ways.add(mark);
    return { text, names, types, waysAround: [...ways], hasNamespace };
}

/** Reads files with the compiler, without looking at what they mean. */
function read(paths: readonly string[]): (path: string) => Source {
    const dir = mkdtempSync(join(tmpdir(), 'browser-types-read-')), config = join(dir, 'tsconfig.json');
    try {
        writeFileSync(config, JSON.stringify({ compilerOptions: { noLib: true, noResolve: true, types: [] }, files: paths }));
        const snapshot = compiler.updateSnapshot({ openProjects: [config] }), program = snapshot.getProject(config)!.program;
        const sources = new Map(paths.map((path) => [path, sourceOf(program.getSourceFile(path)!, readFileSync(path, 'utf8'))]));
        snapshot.dispose();
        return (path) => sources.get(path)!;
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** The script as the browser gets it, as far as a test needs it: without types and comments. */
const plainCode = (path: string): string => transformSync(readFileSync(path, 'utf8'), { loader: path.endsWith('.ts') ? 'ts' : 'js', minifyWhitespace: true, legalComments: 'none' }).code;

/** What a script gives: its names on window, and whether it has a name at its top level. */
function given(path: string): { onWindow: ReadonlySet<string>; atTop: (name: string) => boolean } {
    const code = plainCode(path);
    // A script makes the names of its top level before its first line runs, and that line ends it
    const page = vm.createContext({}), stop = 'stopped before the first line';
    try {
        vm.runInContext(`throw ${JSON.stringify(stop)};\n${code}`, page);
    } catch (error) {
        if (error !== stop) throw error;
    }
    return {
        onWindow: new Set([...code.matchAll(/\bwindow\.([\w$]+)=(?!=)/g)].map((m) => m[1]!)),
        // typeof of a let or const that has no value yet is an error
        atTop: (name) => vm.runInContext(`(() => { try { return typeof ${name} !== 'undefined' || Object.hasOwn(globalThis, '${name}'); } catch { return true; } })()`, page) as boolean,
    };
}

const LIBRARY = ((): ReadonlySet<string> => {
    const packages = join(SERVER, 'node_modules/@typescript'), names = new Set<string>();
    for (const folder of readdirSync(packages).map((name) => join(packages, name, 'lib')))
        for (const file of readdirSync(folder).filter((name) => /^lib\.(?:dom|es).*\.d\.ts$/.test(name)))
            for (const [, name] of readFileSync(join(folder, file), 'utf8').matchAll(/^(?:declare )?(?:interface|type|class) ([\w$]+)/gm)) names.add(name!);
    return names;
})();

/** What is wrong with the types and the scripts of a folder server/. */
function problems(server: string): string[] {
    const found: string[] = [], sources = scriptSources(server), types = join(server, 'browser/types'), seen = new Map<string, string>();
    const files = readdirSync(types, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts')).sort();
    const scripts = [...sources.values()].filter((path) => path.endsWith('.ts')), sourceAt = read([...scripts, ...files.map((file) => join(types, file))]);
    for (const path of scripts) {
        const script = sourceAt(path);
        for (const type of script.types) found.push(`${relative(server, path)}: the type ${type} belongs into browser/types`);
        for (const what of script.waysAround) found.push(`${relative(server, path)}: ${what}`);
    }
    if (found.some((text) => /: (?:import|export)$/.test(text))) return found;    // a module: no names to look for
    for (const file of files) {
        const { text, names, ...is } = sourceAt(join(types, file)), name = basename(file, '.d.ts'), source = sources.get(name), isAbsent = file.startsWith('absent/');
        const say = (what: string): void => void found.push(`types/${file}: ${what}`);
        if (!/^(?:absent\/)?[\w-]+\.d\.ts$/.test(file)) say('is not x.d.ts or absent/x.d.ts');
        for (const what of is.waysAround) say(what);
        if (is.hasNamespace) say('a namespace, module or enum');
        for (const type of is.types) {
            if (seen.has(type)) say(`the type ${type} is in ${seen.get(type)} already`);
            seen.set(type, `types/${file}`);
            if (!ADDS_TO_BROWSER.includes(file.slice(0, -'.d.ts'.length)) && LIBRARY.has(type)) say(`the type ${type} is one of the browser`);
        }
        const line = text.indexOf(TOP_LEVEL), isAbove = ({ at }: Declared): boolean => line < 0 || at < line;
        if (line !== text.lastIndexOf(TOP_LEVEL)) say('two parts "top level"');
        if (source === undefined) {
            if (isAbsent) say('there is no such script');
            else if (names.length > 0 && !NAMES_OF_OTHERS.includes(name)) say(`declares ${names.map((one) => one.name).join(', ')}, but there is no script ${name}`);
            continue;
        }
        const { onWindow, atTop } = given(source), script = relative(server, source);
        if (isAbsent) {
            for (const { name: one, mayBeMissing } of names) {
                if (!mayBeMissing) say(`${one} without "| undefined"`);
                if (!onWindow.has(one) && !atTop(one)) say(`${script} does not give ${one}`);
            }
            continue;
        }
        for (const { name: one } of names.filter(isAbove)) if (!onWindow.has(one)) say(`${script} does not give window.${one}${atTop(one) ? ', but has it at its top level' : ''}`);
        if (line < 0) continue;
        if (source.endsWith('.ts')) say(`the part "top level" is still there, but ${script} declares these names itself`);
        else for (const { name: one } of names.filter((each) => !isAbove(each))) if (!atTop(one)) say(`${script} does not have ${one} at its top level`);
    }
    return found;
}

test('the types and the scripts of the repository', () => {
    assert.ok(LIBRARY.size > 1_500 && LIBRARY.has('HTMLElement') && LIBRARY.has('Range'), `${LIBRARY.size} types of the browser read`);
    assert.deepEqual(problems(SERVER), []);
});

test('app-config.js sets the names of types/from-server.d.ts, and the frame writes the values of its block', () => {
    const block = (page: string): string => page.match(/<script type="application\/json" id="app-config">([^<]*)<\/script>/)![1]!;
    const pageOf = (user: object | null): string => layout(context({ user }), { title: 'T', active: null, body: html`` }).toString();
    const set = (textContent: string): Record<string, unknown> => {
        const window = {};
        vm.runInNewContext(plainCode(scriptSources(SERVER).get('app-config')!), { window, document: { getElementById: (id: string) => (id === 'app-config' ? { textContent } : null) } });
        return window;
    };
    const names = join(SERVER, 'browser/types/from-server.d.ts'), declared = read([names])(names).names.map((one) => one.name);
    const window = set(block(pageOf({})));
    assert.deepEqual([...Object.keys(window), 'I18N'].sort(), declared.sort());
    assert.deepEqual(['APP_TZ', 'canManage', 'modules', 'costCurrency'].map((name) => typeof window[name]), ['string', 'boolean', 'object', 'string']);
    // Without a sign-in there is only the time zone, so it is the only one without "| undefined"
    assert.deepEqual(Object.keys(set(block(pageOf(null)))), ['APP_TZ']);
    const fields = readFileSync(join(SERVER, 'browser/types/app-config.d.ts'), 'utf8').matchAll(/^ {4}readonly (\w+)\?:/gm);
    assert.deepEqual([...fields].map((m) => m[1]).sort(), Object.keys(JSON.parse(block(pageOf({}))) as object).sort());
});

// ── A small folder that is right, and then one mistake after the other ───

const RIGHT = {
    'browser/pages.json': '{ "both": ["giver", "old", "user"], "alone": { "with": "both", "without": ["giver", "old"] } }',
    'browser/giver.ts': "window.greet = function (name) { return 'Hello ' + name; };\nfunction twice(n: number): number { return 2 * n; }\nconst limit = 5;",
    'wwwroot/js/old.js': 'window.oldOne = function (n) { return n; };\nasync function later() { return 1; }\nlet first = 1, second = 2;',
    'src/modules/registry.ts': '',
    'src/modules/shop/js/user.ts': "if (typeof greet === 'function') greet('Kim').trim();\nif (typeof limit !== 'undefined') limit.toFixed();\ndocument.title = shopName;",
    'browser/types/giver.d.ts': '/** Says hello. */\ndeclare function greet(name: string): string;\n',
    'browser/types/old.d.ts': `declare function oldOne(n: number): number;\n${TOP_LEVEL}\ndeclare function later(): Promise<number>;\ndeclare let first: number, second: number;\n`,
    'browser/types/absent/giver.d.ts': 'declare var greet: ((name: string) => string) | undefined;\ndeclare const limit: number | undefined;\n',
    'browser/types/from-server.d.ts': 'declare var shopName: string;\n',
    'browser/types/api-shop.d.ts': 'interface ShopAnswer { name: string }\n',
};
type Tree = Partial<Record<keyof typeof RIGHT, string>> & Record<string, string>;

function folder(t: TestContext, changed: Tree = {}): string {
    const dir = mkdtempSync(join(tmpdir(), 'browser-types-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const [name, text] of Object.entries({ ...RIGHT, ...changed })) {
        mkdirSync(join(dir, name, '..'), { recursive: true });
        writeFileSync(join(dir, name), text);
    }
    return dir;
}
const plus = (file: keyof typeof RIGHT, text: string): Tree => ({ [file]: `${RIGHT[file]}\n${text}\n` });
const errorsOf = async (dir: string, pages?: string[]): Promise<string[]> => (await checkPages(dir, pages)).errors.map(({ error, pages: on }) => `${on.join()}: ${error}`);

test('the check of a page: a missing script, a wrong argument, a name nobody asked for, an unknown name of window', async (t) => {
    const USER = 'src/modules/shop/js/user.ts', refused = async (changed: Tree, ...errors: RegExp[]): Promise<void> => {
        const found = await errorsOf(folder(t, changed));
        assert.equal(found.length, errors.length, found.join('\n'));
        errors.forEach((error, at) => assert.match(found[at]!, error));
    };
    await refused({});
    // The page without the giver has greet with "| undefined": only a script that asks first may call it. The options are
    // those of the repository: nothing of Node, nothing that has to be translated, no index without a look
    await refused(plus(USER, ["greet('Kim');", 'limit.toFixed();', "if (typeof greet === 'function') greet(5);", 'twice(2);', "['a'][0].trim();", 'process.exit();', 'enum Kind { One }'].join('\n')),
        /^both,alone: .*user\.ts\(6,40\): error TS2345/, /^both,alone: .*user\.ts\(8,1\): error TS2532/, /^both,alone: .*user\.ts\(9,1\): error TS2\d+: Cannot find name 'process'/,
        /^both,alone: .*user\.ts\(10,6\): error TS1294/, /^alone: .*user\.ts\(4,1\): error TS2722/, /^alone: .*user\.ts\(5,1\): error TS18048/, /^alone: .*user\.ts\(7,1\): error TS2304: Cannot find name 'twice'/);
    // A name of window nobody declared, and two scripts of a page with one name
    await refused(plus('browser/giver.ts', 'window.nobody = 1;\nlet first = 2;'), /^both: .*giver\.ts\(4,8\): error TS2339/, /^both: .*giver\.ts\(5,5\): error TS2451/, /^both: .*old\.d\.ts\(4,13\): error TS2451/);

    for (const [changed, error] of [
        [{ 'browser/pages.json': '{ "both": ["giver", "gone"] }' }, /"both" has gone, and there is no such script/],
        [{ 'browser/pages.json': '{ "both": ["giver"], "a": { "with": "both", "without": ["user"] } }' }, /"a" leaves out user, which "both" does not have/],
        [{ 'browser/pages.json': '{ "a": { "with": "b" }, "b": { "with": "a" } }' }, /made from itself/],
        [{ 'wwwroot/js/giver.js': '' }, /two scripts have the name giver/],
    ] as const) await assert.rejects(checkPages(folder(t, changed as unknown as Tree)), error);
    await assert.rejects(checkPages(folder(t), ['nowhere']), /no page "nowhere"/);
    assert.deepEqual((await checkPages(folder(t), ['alone'])).pages, ['alone']);
});

test('the page check of the repository: what comes from outside is unknown, and nothing is newer than the oldest browser', async (t) => {
    const tree = { 'browser/types/strict.d.ts': readFileSync(join(SERVER, 'browser/types/strict.d.ts'), 'utf8') };
    const lines = ["JSON.parse('{}').name;", "void fetch('/x').then((answer) => answer.json()).then((x) => x.name);", 'void Promise.try(() => 1);', '[2, 1].toSorted();', '/a/v.test(document.title);',
        "switch (document.title) { case 'a': document.title = 'b'; case 'c': break; }"];
    const found = await errorsOf(folder(t, { ...tree, ...plus('src/modules/shop/js/user.ts', lines.join('\n')) }), ['both']);
    // unknown, unknown, es2025, es2023, es2024, and a case that runs into the next one
    assert.deepEqual(found.map((error) => error.match(/user\.ts\((\d+),\d+\): error (TS\d+)/)?.slice(1).join()), ['4,TS2571', '5,TS18046', '6,TS2550', '7,TS2550', '8,TS1501', '9,TS7029'], found.join('\n'));
});

test('the service worker is checked alone, as a worker', async (t) => {
    const tree = { 'browser/pages.json': '{ "worker": ["sw"] }', 'browser/types/sw.d.ts': readFileSync(join(SERVER, 'browser/types/sw.d.ts'), 'utf8') };
    const right = "self.addEventListener('install', function (event) { event.waitUntil(self.skipWaiting()); });";
    assert.deepEqual(await errorsOf(folder(t, { ...tree, 'browser/sw.ts': right })), []);
    const wrong = await errorsOf(folder(t, { ...tree, 'browser/sw.ts': `${right}\ndocument.title = shopName;` }));
    assert.deepEqual(wrong.map((error) => error.match(/TS\d+: .*name '\w+'/)?.[0]), ["TS2584: Cannot find name 'document'", "TS2304: Cannot find name 'shopName'"]);
});

test('what the compiler does not say is found', (t) => {
    const cases: readonly (readonly [Tree, readonly RegExp[]])[] = [
        [{}, []],
        [plus('browser/types/giver.d.ts', 'declare var gone: string;'), [/^types\/giver\.d\.ts: browser\/giver\.ts does not give window\.gone$/]],
        [plus('browser/types/giver.d.ts', 'declare function twice(n: number): number;'), [/does not give window\.twice, but has it at its top level$/]],
        [plus('browser/types/giver.d.ts', TOP_LEVEL), [/the part "top level" is still there/]],
        [plus('browser/types/old.d.ts', 'declare const third: number;'), [/wwwroot\/js\/old\.js does not have third at its top level$/]],
        [plus('browser/types/old.d.ts', 'declare let first: Map<string, number>, fourth: (a: number, b: number) => void;'), [/does not have fourth/]],
        [plus('browser/types/absent/giver.d.ts', 'declare var gone: string | undefined;'), [/^types\/absent\/giver\.d\.ts: browser\/giver\.ts does not give gone$/]],
        [plus('browser/types/absent/giver.d.ts', 'declare function twice(n: number): number;'), [/twice without "\| undefined"/]],
        // Of one that is not there it is the name that has to be "| undefined", not only what it gives back
        [plus('browser/types/absent/giver.d.ts', 'declare function twice(n: number): number | undefined;'), [/twice without/]],
        [plus('browser/types/absent/giver.d.ts', 'declare var twice: (n: number) => number | undefined;'), [/twice without/]],
        [{ 'browser/types/absent/giver.d.ts': 'declare let limit: number, twice: string | undefined;' }, [/limit without/]],
        [plus('browser/types/absent/giver.d.ts', 'declare var twice: { a: string; b: string } | undefined;'), []],
        [plus('browser/types/absent/giver.d.ts', 'declare var twice: ((o: { a: string; b: string }) => void) | undefined;'), []],
        [plus('browser/types/old.d.ts', 'declare let first: (a: string, b: { x: string; y: string }) => void;\ndeclare let second: Record<string, { x: string; y: string }>;'), []],
        [plus('browser/types/giver.d.ts', '/** gone */ declare var gone: string;'), [/does not give window\.gone$/]],
        [{ 'browser/types/absent/gone.d.ts': 'declare var gone: string | undefined;' }, [/^types\/absent\/gone\.d\.ts: there is no such script$/]],
        [plus('browser/types/api-shop.d.ts', 'declare var shop: ShopAnswer;'), [/declares shop, but there is no script api-shop/]],
        [plus('browser/types/api-shop.d.ts', 'declare namespace shop { var a: string; }'), [/a namespace/]],
        // Two of one name become one without a word of the compiler
        [plus('browser/types/giver.d.ts', 'interface ShopAnswer { other: string }'), [/^types\/giver\.d\.ts: the type ShopAnswer is in types\/api-shop\.d\.ts already$/]],
        [plus('browser/types/api-shop.d.ts', 'interface Location { shelf: string }'), [/the type Location is one of the browser/]],
        [plus('browser/types/api-shop.d.ts', 'type Partial<T> = T;'), [/the type Partial is one of the browser/]],
        [{ 'browser/types/strict.d.ts': 'interface Response { json(): Promise<unknown> }' }, []],
        [plus('browser/giver.ts', 'interface Row { a: string }'), [/^browser\/giver\.ts: the type Row belongs into browser\/types$/]],
        [plus('browser/giver.ts', 'type Rows<T> = T[];'), [/the type Rows belongs/]],
        [plus('browser/giver.ts', 'type Rows<T = string> = T[];'), [/the type Rows belongs/]],
        [plus('browser/giver.ts', 'const q = 1; interface Row { a: string }'), [/the type Row belongs/]],
        [plus('browser/giver.ts', '// any, import and export in a comment\nAbortSignal.any([]); const text = `<p>any</p>`;'), []],
        [plus('browser/giver.ts', 'const x: any = 1;'), [/the type any$/]],
        [plus('browser/giver.ts', 'const x = `${(limit as any).y}`;'), [/the type any$/]],
        [plus('browser/giver.ts', 'const x: Array<any> = [];'), [/the type any$/]],
        [plus('browser/types/giver.d.ts', 'type GiverRow = any[];'), [/the type any$/]],
        ...['type GiverRow = (a: string) => any;', 'type GiverRow = [any, string];', 'type GiverRow<T> = T extends string ? any : string;', 'interface GiverRow { a?: any }']
            .map((text): readonly [Tree, readonly RegExp[]] => [plus('browser/types/giver.d.ts', text), [/the type any$/]]),
        [plus('browser/giver.ts', 'const x = limit > 1 ? limit as any : 2;'), [/the type any$/]],
        [plus('browser/giver.ts', '// @ts-ignore'), [/@ts-ignore$/]],
        [plus('src/modules/shop/js/user.ts', '/* @ts-expect-error */ limit.x;'), [/^src\/modules\/shop\/js\/user\.ts: @ts-expect-error$/]],
        [plus('browser/types/giver.d.ts', "type GiverRow = import('../src/a.ts').Row;"), [/import$/]],
        [plus('browser/giver.ts', "import { a } from './a.ts';"), [/import$/]],
        [plus('browser/giver.ts', "void import('./a.ts');"), [/import$/]],
        [plus('browser/giver.ts', 'const x = import.meta.url; function Y() { return new.target; }'), [/import$/]],
        [plus('browser/giver.ts', 'export {};'), [/export$/]],
        [plus('browser/giver.ts', 'const x = limit as unknown as string;'), [/"as unknown as" without a comment/]],
        [plus('browser/giver.ts', "const u = 'ÄÖÜ€😀';\n// not the reason of the next but one\nconst v = 1;\nconst x = (limit as unknown) as string;"), [/"as unknown as" without/]],
        [plus('browser/giver.ts', '// the server writes text here\nconst x = limit as unknown as string;\nconst y = limit as unknown as string; // as above'), []],
    ];
    for (const [changed, errors] of cases) {
        const found = problems(folder(t, changed)), at = JSON.stringify(changed);
        assert.equal(found.length, errors.length, `${at}\n${found.join('\n')}`);
        errors.forEach((error, n) => assert.match(found[n]!, error, at));
    }
});
