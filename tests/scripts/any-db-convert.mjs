// any-db-convert.mjs: what any-db.mjs changes in a test of the server, so that it does not name its database (#50):
// - new DatabaseSync(file, { timeout: 5_000 }) becomes openDb(file, { timeoutMs: 5_000 }) of any-db.ts, and
//   enableForeignKeyConstraints: false goes, as openDb has it so; the type DatabaseSync becomes Db, db.exec(sql) and runScript(db, sql) become execute(db, sql), and the imports follow
// - signinDb gives a Place and no path. Where TypeScript finds that a Place arrives at a text of the tests (a parameter, a member, a
//   result), that text becomes At. dirname(place) becomes folderOf(place), and what really needs the path of a file gets fileOf(place)
// - what only a connection to SQLite has gets asSqlite(db)
// A file of sqlite-only.json goes on working with the path: only fileOf comes into it.
// It goes round until TypeScript has nothing left that it can change. The rest is named with its line, and so is what TypeScript cannot see.
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const SQLITE = '../src/db/sqlite.ts', DB = '../src/db/db.ts', OPEN = '../src/db/open.ts', ANY = './any-db.ts', NODE = 'node:sqlite';
/** Where a name comes from in a test for both databases, if not from db/db.ts. */
const HOMES = { openDb: ANY, execute: ANY, fileOf: ANY, folderOf: ANY, At: ANY, Place: ANY, asSqlite: SQLITE, runScript: SQLITE, DatabaseSync: NODE };
const TYPES = new Set(['At', 'Place', 'Db', 'Row', 'Value', 'OpenOptions', 'Statement', 'Named']);
/** The top of a file, up to its last import: an import line further down is in a text. */
const topOf = (text) => /^(?:(?:\/\/.*|\/\*[^]*?\*\/|import\b[^;]*;)?\n)*/.exec(text)[0];
const IMPORT = /^import (type )?\{([^}]*)\} from '([^']+)';\n/gm;
/** One in any other form: import test from 'node:test'. */
const OTHER_IMPORT = /^import (?!(?:type )?\{[^}]*\} from )(?:[^';]* from )?'([^']+)';\n/gm;

/** The imports of a text put right: names it needs, in the module they come from; none that has lost its last use. was: the text before.
 * moves: a test for both databases, which takes nothing from db/sqlite.ts that db/db.ts has too. */
export function withImports(text, was, needs, moves) {
    const without = (all) => topOf(all).replace(IMPORT, '') + all.slice(topOf(all).length);
    const lines = [...topOf(text).matchAll(IMPORT)], body = without(text), before = without(was);
    const used = (name, where = body) => new RegExp(`(?<![\\w$.'/])${name.replace('$', '\\$')}(?![\\w$])`).test(where);
    const known = new Map(lines.map(([line, type, names, from]) => [line, { from, names: names.split(',').map((name) => name.trim()).filter((name) => name !== '')
        .map((name) => ({ type: type !== undefined || name.startsWith('type '), name: name.replace(/^type /, '') })) }]));
    const all = [...known.values()], has = (name) => all.some((line) => line.names.some((one) => one.name.split(/ as /).at(-1) === name));
    const put = (from, one) => {
        const line = all.find((l) => l.from === from) ?? all[all.push({ from, names: [] }) - 1];
        if (!line.names.some(({ name }) => name === one.name)) line.names.push(one);
    };
    for (const line of [...known.values()]) for (const one of [...line.names]) {
        const here = one.name.split(/ as /).at(-1), there = one.name.split(/ as /)[0];
        let home = line.from;
        if (moves && [SQLITE, OPEN, NODE].includes(line.from) && !['DatabaseSync', 'SQLInputValue'].includes(there)) home = HOMES[there] ?? DB;
        if (!used(here) && used(here, before)) home = null;
        if (home === line.from) continue;
        line.names.splice(line.names.indexOf(one), 1);
        if (home !== null) put(home, one);
    }
    for (const name of needs) if (used(name) && !has(name) && !new RegExp(`^(?:export )?(?:const|function|type) ${name}\\b`, 'm').test(body)) put(HOMES[name] ?? DB, { type: TYPES.has(name), name });
    const written = ({ from, names }) => {
        if (names.length === 0) return '';
        const types = names.every(({ type }) => type), sorted = names.toSorted((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)).toSorted((a, b) => Number(a.type) - Number(b.type));
        return `import ${types ? 'type ' : ''}{ ${sorted.map(({ type, name }) => (type && !types ? `type ${name}` : name)).join(', ')} } from '${from}';\n`;
    };
    const same = (line) => { const one = known.get(line); return one.names.length === line.match(/\{([^}]*)\}/)[1].split(',').filter((name) => name.trim() !== '').length; };
    // A line whose names have not changed stays as it is written; a new one goes before the first from a later module
    const kept = new Set(known.values()), others = [...topOf(text).matchAll(OTHER_IMPORT)];
    const out = [...lines, ...others].sort((a, b) => a.index - b.index).map(([line, ...rest]) => (known.has(line) ? { from: known.get(line).from, text: same(line) ? line : written(known.get(line)), at: line } : { from: rest[0], text: line, at: line }));
    const rank = (from) => (from.startsWith('./') ? 2 : from.startsWith('../') ? 1 : 0);
    for (const line of all.filter((one) => !kept.has(one))) {
        const next = out.findIndex(({ from }) => rank(from) > rank(line.from) || rank(from) === rank(line.from) && from > line.from);
        out.splice(next < 0 ? out.length : next, 0, { from: line.from, text: written(line), at: null });
    }
    let rest = text, last = 0, result = '';
    if (out.every(({ at }) => at === null)) return out.map(({ text: line }) => line).join('') + rest;
    for (const [i, { text: line, at }] of out.entries()) {
        if (at === null) { result += line; continue; }
        const start = rest.indexOf(at, last), first = out.slice(0, i).every((one) => one.at === null);
        result = first ? rest.slice(0, start) + result + line : result + rest.slice(last, start) + line;
        last = start + at.length;
    }
    return result + rest.slice(last);
}

/**
 * The files of <server>/test as they should be: texts, the changed ones, and left, what is to do by hand. kindOf(file) is 'both' for a test that
 * is for both databases, 'sqlite' for one that is about SQLite, and 'maker' for what is not looked at. planted: files that are not on the
 * disk, by their name; then only these and what they import are read.
 */
export function convert(server, kindOf, planted) {
    return loaded(server, planted).run(kindOf);
}

const at = (server, path) => pathToFileURL(join(server, 'node_modules/typescript', path)).href;
const { API, TypeFlags } = await import(at(new URL('../../server', import.meta.url).pathname, 'dist/api/sync/api.js'));
const { SyntaxKind: K, getTokenPosOfNode } = await import(at(new URL('../../server', import.meta.url).pathname, 'dist/ast/index.js'));

function loaded(server, planted) {
    const test = join(server, 'test'), config = join(server, planted === undefined ? 'tsconfig.json' : 'tsconfig.planted.json'), texts = new Map(), real = new Map(), needs = new Map(), left = new Map();
    if (planted !== undefined) {
        for (const [file, text] of planted) texts.set(join(test, file), text);
        texts.set(config, JSON.stringify({ extends: './tsconfig.json', include: [], files: [...planted.keys()].map((file) => `test/${file}`) }));
    }
    const api = new API({ cwd: server, fs: { readFile: (path) => texts.get(path), fileExists: (path) => (texts.has(path) ? true : undefined) } });
    const name = (path) => relative(test, path);
    let project, edits, places;
    const look = (changed) => {
        project = api.updateSnapshot({ openProjects: [config], ...(changed ? { fileChanges: { changed } } : {}) }).getProjects()[0];
        const source = project.program.getSourceFile(join(server, 'src/db/place.ts')), alias = source.statements.find((one) => one.kind === K.TypeAliasDeclaration && one.name.text === 'At');
        places = project.checker.getTypeFromTypeNode(alias.type);
    };
    const sources = (kindOf, kinds) => project.program.getSourceFileNames().filter((path) => path.startsWith(`${test}/`) && path.endsWith('.ts') && kinds.includes(kindOf(name(path)))).map((path) => project.program.getSourceFile(path));
    const start = (node, source) => getTokenPosOfNode(node, source), textOf = (node, source) => source.text.slice(start(node, source), node.end);
    const sourceOf = (node) => { while (node.parent !== undefined && node.kind !== K.SourceFile) node = node.parent; return node; };
    const walk = (node, see) => { see(node); node.forEachChild((child) => walk(child, see)); };
    const edit = (source, from, to, text, ...need) => {
        const mine = edits.get(source.fileName) ?? edits.set(source.fileName, []).get(source.fileName);
        if (mine.some((one) => from < one.to && to > one.from || one.from === from && one.to === to)) return;
        mine.push({ from, to, text });
        for (const one of need) (needs.get(source.fileName) ?? needs.set(source.fileName, new Set()).get(source.fileName)).add(one);
    };
    const byHand = (source, from, why) => {
        const file = name(source.fileName), line = source.text.slice(0, from).split('\n').length;
        left.set(`${file}:${line}`, { file, line, why: why.replace(/\s+/g, ' ') });
    };
    const apply = (kindOf) => {
        for (const [path, mine] of edits) {
            const was = project.program.getSourceFile(path).text;
            if (!real.has(path)) real.set(path, was);
            let text = was;
            for (const { from, to, text: now } of mine.toSorted((a, b) => b.from - a.from || b.to - a.to)) text = text.slice(0, from) + now + text.slice(to);
            texts.set(path, withImports(text, was, needs.get(path) ?? [], kindOf(name(path)) === 'both'));
        }
        const changed = [...edits.keys()];
        edits = new Map();
        if (changed.length > 0) look(changed);
        return changed.length > 0;
    };

    // ---- What names SQLite ----
    const isConnection = (node) => ['DatabaseSync', 'Db'].includes(project.checker.getTypeAtLocation(node)?.getSymbol()?.name);
    const named = (source) => {
        const names = new Set([...source.text.matchAll(IMPORT)].filter(([, , , from]) => [NODE, SQLITE, OPEN].includes(from)).flatMap(([, , list]) => list.split(',').map((one) => one.trim().replace(/^type /, ''))));
        if (names.size > 0) edit(source, 0, 0, '', 'openDb', 'execute', 'Db', 'asSqlite');
        walk(source, (node) => {
            if (node.kind === K.NewExpression && textOf(node.expression, source) === 'DatabaseSync') opened(node, source);
            else if (node.kind === K.TypeReference && textOf(node, source) === 'DatabaseSync') edit(source, start(node, source), node.end, 'Db');
            else if (node.kind === K.CallExpression) executed(node, source);
            else if (node.kind === K.VariableStatement && /^const \{ DatabaseSync \} = await import\('node:sqlite'\);$/.test(textOf(node, source))) edit(source, source.text.lastIndexOf('\n', getTokenPosOfNode(node, source)), node.end, '');
        });
    };
    /** new DatabaseSync(at, options) */
    const opened = (node, source) => {
        const [file, options] = node.arguments, kept = [], unknown = [];
        for (const one of options?.properties ?? []) {
            const key = one.name === undefined ? '...' : textOf(one.name, source);
            if (key === 'enableForeignKeyConstraints' && one.initializer?.kind === K.FalseKeyword) continue;
            if (key === 'timeout' && one.initializer !== undefined) kept.push(`timeoutMs: ${textOf(one.initializer, source)}`);
            else if (key === 'readOnly') kept.push(textOf(one, source)); else unknown.push(key);
        }
        if (file === undefined || unknown.length > 0 || options !== undefined && options.kind !== K.ObjectLiteralExpression) return byHand(source, start(node, source), `openDb has no ${unknown.join(', ') || 'such call'}`);
        const { end } = file;
        edit(source, start(node, source), start(file, source), 'openDb(', 'openDb');
        edit(source, end, node.end, kept.length === 0 ? ')' : `, { ${kept.join(', ')} })`);
    };
    /** db.exec(sql), asSqlite(db).exec(sql), runScript(db, sql) */
    const executed = (node, source) => {
        const called = node.expression;
        if (called.kind === K.Identifier && called.text === 'runScript') return edit(source, start(called, source), called.end, 'execute', 'execute');
        if (called.kind !== K.PropertyAccessExpression || called.name.text !== 'exec' || node.arguments.length !== 1 || !isConnection(called.expression)) return;
        let db = called.expression;
        if (db.kind === K.CallExpression && textOf(db.expression, source) === 'asSqlite') [db] = db.arguments;
        edit(source, start(node, source), start(db, source), 'execute(', 'execute');
        edit(source, db.end, start(node.arguments[0], source), ', ');
    };

    // ---- Where a place arrives at a text ----
    const parens = (node) => { while (node.parent.kind === K.ParenthesizedExpression || node.parent.kind === K.NonNullExpression) node = node.parent; return node; };
    /** A declaration in a test for both databases whose type says string: At instead. */
    const widened = (declaration, kindOf) => {
        const source = declaration === undefined ? undefined : sourceOf(declaration);
        if (source === undefined || !source.fileName.startsWith(`${test}/`) || kindOf(name(source.fileName)) !== 'both') return false;
        // let file = '', which gets its value later
        if (declaration.type === undefined && declaration.initializer?.kind === K.StringLiteral) return edit(source, declaration.name.end, declaration.name.end, ': At', 'At'), true;
        if (declaration.type === undefined) return false;
        const parts = declaration.type.kind === K.UnionType ? [...declaration.type.types] : [declaration.type], text = parts.find((part) => part.kind === K.StringKeyword);
        if (text === undefined) return false;
        edit(source, start(text, source), text.end, 'At', 'At');
        return true;
    };
    const declared = (symbol) => symbol?.valueDeclaration?.resolve() ?? symbol?.declarations?.[0]?.resolve();
    const functionOf = (node) => { do node = node.parent; while (node !== undefined && ![K.ArrowFunction, K.FunctionDeclaration, K.FunctionExpression, K.MethodDeclaration].includes(node.kind)); return node; };
    /** What says that a text is expected here: a parameter, a member, a variable, a result. */
    const expectedBy = (node) => {
        const { parent } = node;
        if (parent.kind === K.CallExpression || parent.kind === K.NewExpression) {
            const params = project.checker.getResolvedSignature(parent)?.getParameters() ?? [], i = parent.arguments.indexOf(node);
            return declared(params[Math.min(i, params.length - 1)]);
        }
        if (parent.kind === K.PropertyAssignment || parent.kind === K.ShorthandPropertyAssignment) {
            const type = project.checker.getContextualType(parent.parent), member = type === undefined ? undefined : project.checker.getPropertyOfType(project.checker.getNonNullableType(type) ?? type, parent.name.text);
            return declared(member);
        }
        if (parent.kind === K.VariableDeclaration || parent.kind === K.Parameter) return parent;
        if (parent.kind === K.ReturnStatement || parent.kind === K.ArrowFunction) return parent.kind === K.ArrowFunction ? parent : functionOf(parent);
        if (parent.kind === K.BinaryExpression) return declared(project.checker.getSymbolAtLocation(parent.left));
        return undefined;
    };
    /** The path of the file, where nothing but a path will do. */
    const asPath = (node, source, kindOf) => {
        const { parent } = node;
        if (parent.kind === K.CallExpression && textOf(parent.expression, source) === 'dirname' && kindOf(name(source.fileName)) === 'both') return edit(source, start(parent.expression, source), parent.expression.end, 'folderOf', 'folderOf');
        wrapped(node, source, kindOf, 'fileOf');
    };
    const wrapped = (node, source, kindOf, by) => {
        // In a test about SQLite the file is taken where the database is made, not at each use
        if (kindOf(name(source.fileName)) === 'sqlite' && node.kind === K.Identifier) {
            const variable = declared(project.checker.getSymbolAtLocation(node)), made = variable?.initializer;
            if ([K.VariableDeclaration, K.Parameter].includes(variable?.kind) && variable.type === undefined && made?.kind === K.CallExpression && sourceOf(variable) === source) node = made;
        }
        const short = node.parent.kind === K.ShorthandPropertyAssignment ? `${textOf(node, source)}: ` : '';
        edit(source, start(node, source), node.end, `${short}${by}(${textOf(node, source)})`, by);
    };
    const nodeAt = (source, from, to) => {
        let found;
        walk(source, (node) => { if (node !== source && node.end === to && start(node, source) === from) found = node; });
        return found;
    };
    const nodeFrom = (source, from, kind) => {
        let found;
        walk(source, (node) => { if (node.kind === kind && start(node, source) === from) found = node; });
        return found;
    };
    const PLACES = /\bPlace\b|\bAt\b/;
    /** Whether a value can be a Place, also one beside a path or nothing. */
    const isPlace = (type) => {
        if (type === undefined || (type.flags & (TypeFlags.Object | TypeFlags.Union)) === 0) return false;
        const { checker } = project, real = checker.getNonNullableType(type) ?? type;
        return !checker.isTypeAssignableTo(real, checker.getStringType()) && checker.isTypeAssignableTo(real, places);
    };
    const mended = (diagnostic, source, kindOf) => {
        const { code, text } = diagnostic, words = text.split(/ to (?:parameter of )?type | on type /);
        // Of a return TypeScript names the word alone
        const node = nodeAt(source, diagnostic.pos, diagnostic.end) ?? nodeFrom(source, diagnostic.pos, K.ReturnStatement);
        if (node === undefined) return false;
        if (code === 2339 && node.parent.kind === K.PropertyAccessExpression) {
            const owner = node.parent.expression;
            if (PLACES.test(words[1])) return asPath(owner, source, kindOf), true;
            return /'Db'/.test(words[1]) && ['createSession', 'exec', 'isOpen', 'serialize'].includes(node.text) && (wrapped(owner, source, kindOf, 'asSqlite'), true);
        }
        if (code === 2769) {
            const call = nodeWith(node, K.CallExpression, K.NewExpression), inside = (one) => (one.kind === K.ArrayLiteralExpression ? [...one.elements].flatMap(inside) : [one]);
            const wrong = [...call?.arguments ?? []].flatMap(inside).filter((one) => isPlace(project.checker.getTypeAtLocation(one)));
            for (const one of wrong) asPath(one, source, kindOf);
            return wrong.length > 0;
        }
        if (/^Type 'Db' is missing .* from type 'DatabaseSync'/.test(text) || code === 2345 && /of type 'Db' .* 'DatabaseSync'/.test(text)) return wrapped(node, source, kindOf, 'asSqlite'), true;
        // (file = signinDb(t)) that is given a path as well
        if (code === 2345 && /'string'/.test(words[0]) && PLACES.test(words[1])) {
            const param = expectedBy(node), home = param === undefined ? undefined : sourceOf(param);
            if (param?.kind !== K.Parameter || param.type !== undefined || param.initializer === undefined || kindOf(name(home.fileName)) === 'maker') return false;
            if (kindOf(name(home.fileName)) === 'both') edit(home, param.name.end, param.name.end, ': At', 'At'); else wrapped(param.initializer, home, kindOf, 'fileOf');
            return true;
        }
        if (![2345, 2322].includes(code) || !PLACES.test(words[0]) || PLACES.test(words[1] ?? '')) return false;
        let value = node;
        if (node.parent.kind === K.PropertyAssignment && node.parent.name === node) value = node.parent.initializer;
        if (node.kind === K.ReturnStatement) value = node.expression;
        if ([K.VariableDeclaration, K.Parameter].includes(node.parent.kind) && node.parent.name === node) value = node.parent.initializer;
        if (node.kind === K.Parameter) value = node.initializer;
        if (node.parent.kind === K.BinaryExpression && node.parent.left === node) value = node.parent.right;
        if (value === undefined || !isPlace(project.checker.getTypeAtLocation(value))) return false;
        value = parens(value);
        if (!widened(expectedBy(value), kindOf)) asPath(value, source, kindOf);
        return true;
    };
    const nodeWith = (node, ...kinds) => { while (node !== undefined && !kinds.includes(node.kind)) node = node.parent; return node; };
    /**
     * What TypeScript takes though a place is no text: `${place}-wal`, place + '-wal', and a place compared with a path. When the
     * other side is neither a path nor a place, only somebody who reads the test knows what is meant.
     */
    const joined = (source, kindOf) => {
        const texts = [], pairs = [];
        const paired = (one, other, never) => {
            const [a, b] = [one, other].map((node) => (node.kind === K.ArrayLiteralExpression ? node.elements : undefined));
            if (a !== undefined && b !== undefined) for (let i = 0; i < Math.min(a.length, b.length); i++) paired(a[i], b[i], false); else pairs.push({ one, other, never });
        };
        walk(source, (node) => {
            if (node.kind === K.TemplateSpan) texts.push(node.expression);
            if (node.kind === K.BinaryExpression) {
                const sign = node.operatorToken.kind;
                if (sign === K.PlusToken) texts.push(node.left, node.right);
                if (sign === K.PlusEqualsToken) texts.push(node.right);
                if ([K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken].includes(sign)) pairs.push({ one: node.left, other: node.right, never: true });
            }
            const [, compares] = node.kind === K.CallExpression ? /^assert\.((?:not)?(?:deep)?(?:strict)?equal)$/i.exec(textOf(node.expression, source)) ?? [] : [];
            // Two places are never the same object, so notEqual says nothing of them, as above === and !== do not
            if (compares !== undefined && node.arguments.length > 1) paired(node.arguments[0], node.arguments[1], /^not(?!deep)/i.test(compares));
        });
        const nodes = [...new Set([...texts, ...pairs.flatMap(({ one, other }) => [one, other])])];
        if (nodes.length === 0) return;
        const types = new Map(project.checker.getTypeAtLocation(nodes).map((type, i) => [nodes[i], type])), { checker } = project;
        for (const node of texts) if (isPlace(types.get(node))) asPath(node, source, kindOf);
        for (const { one, other, never } of pairs) {
            const [a, b] = [one, other].map((node) => isPlace(types.get(node)));
            if (a && b && never) byHand(source, start(one, source), 'compares two places, which are never the same object');
            if (a === b) continue;
            const place = a ? one : other, type = types.get(a ? other : one);
            if ((type.flags & (TypeFlags.Null | TypeFlags.Undefined)) !== 0) continue;
            const isText = (type.flags & (TypeFlags.Any | TypeFlags.Unknown)) === 0 && checker.isTypeAssignableTo(checker.getNonNullableType(type) ?? type, checker.getStringType());
            if (isText) asPath(place, source, kindOf); else byHand(source, start(place, source), 'compares a place with what is no place and perhaps no path: fileOf(place), if it is one');
        }
    };

    return {
        run(kindOf) {
            try {
                edits = new Map();
                look();
                for (const source of sources(kindOf, ['both'])) named(source);
                apply(kindOf);
                for (let round = 0; round < 40; round++) {
                    left.clear();
                    for (const source of sources(kindOf, ['both', 'sqlite'])) joined(source, kindOf);
                    for (const diagnostic of project.program.getSemanticDiagnostics()) {
                        const source = diagnostic.fileName?.startsWith(`${test}/`) ? project.program.getSourceFile(diagnostic.fileName) : undefined;
                        if (source === undefined) continue;
                        if (kindOf(name(source.fileName)) === 'maker' || !mended(diagnostic, source, kindOf)) byHand(source, diagnostic.pos, diagnostic.text);
                    }
                    if (!apply(kindOf)) break;
                }
                // Once more, only for what it names: the lines are those of the changed text
                for (const source of sources(kindOf, ['both'])) named(source);
                const changed = [...texts].filter(([path, text]) => real.has(path) && text !== real.get(path)).map(([path, text]) => [name(path), text]).sort(([a], [b]) => (a < b ? -1 : 1));
                return { texts: new Map(changed), left: [...left.values()].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line)) };
            } finally {
                api.close();
            }
        },
    };
}
