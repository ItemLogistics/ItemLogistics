// The JavaScript that is served for a script in TypeScript (pages/browser-text.ts, #336): only its types are gone. Every script
// is held against esbuild, which takes the types out in a way of its own, so a Node that does it differently shows here.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { transformSync } from 'esbuild';
import { plainScript, webBytes } from '../src/pages/browser-text.ts';
import { browserScripts, webText } from './web-files.ts';

const program = (source: string, loader: 'js' | 'ts'): string => transformSync(source, { loader, minifyWhitespace: true, tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } } }).code;
const same = (source: string, name: string): void => assert.equal(program(plainScript(source), 'js'), program(source, 'ts'), name);

test('every script in TypeScript is served as the program it is', () => {
    const typed = [...browserScripts()].filter(([, path]) => path.endsWith('.ts'));
    assert.ok(typed.some(([name]) => name === 'js/i18n.js') && typed.some(([name]) => name === 'js/settings-numbers.js'));
    for (const [name, path] of typed) {
        same(readFileSync(path, 'utf8'), name);
        assert.equal(webText(name), plainScript(readFileSync(path, 'utf8')), name);
    }
});

test('JavaScript stays as it is, to the last blank', () => {
    for (const text of ['', '\n', "let a = 'x' ;  \n\n\n  // as string\n;(b)\n", 'let ä = "\u2028";\r\n\tif (a) { }  ', '`  ${a}  \n  `;'])
        assert.equal(plainScript(text), text);
});

const CASES: readonly (readonly [string, string])[] = [
    // What stands in a line goes, with the blank that only divided it
    ['let v: Array<string> = x;', 'let v = x;'],
    ['let v = x as unknown as string;', 'let v = x;'],
    ['f(x satisfies Y, z as Q);', 'f(x, z);'],
    ['const v = f(y as HTMLElement).z!.a![0]!;', 'const v = f(y).z.a[0];'],
    ['if (a! in b) c();', 'if (a in b) c();'],
    ['for (const x of y as string[]) z(x!);', 'for (const x of y) z(x);'],
    ['const f = <T,>(x: T) => x;', 'const f = (x) => x;'],
    ['const f = async <T>(x: T, y?: number): Promise<T> => x;', 'const f = async (x, y) => x;'],
    ['function f(this: Element, a: Event): void {}', 'function f(a) {}'],
    ['function f(this: Element): void {}', 'function f() {}'],
    ['class A {\n    private x: number = 1;\n    declare y: string;\n    get?: 1\n}', 'class A {\n    x = 1;\n    get;\n}'],
    // In a text only what is code
    ['const s = `a  ${(x as string)} as b  ${y as\n    string}  \n  c`;', 'const s = `a  ${(x)} as b  ${y\n    }  \n  c`;'],
    // Other characters than those of ASCII, in the type and around it
    ["let ä: 'ä€' | '€' = 'ö'; // ü", "let ä = 'ö'; // ü"],
    ['let é: Größe;\nlet b: Maß = 1;', 'let é;\nlet b = 1;'],
    // Over several lines: a line that held nothing else goes, comments stay
    ['let a = b as\n    unknown as\n    string;\nc();', 'let a = b\n    ;\nc();'],
    ['f(function (a: {\n    b: string;\n    c: number;\n}, d) {});', 'f(function (a\n, d) {});'],
    ['const f = (a: number):\n    { x: 1 } => a;', 'const f = (a\n    ) => a;'],
    ['// One\ninterface A { b: string }\n\n// Two\nlet c = 1;', '// One\n\n// Two\nlet c = 1;'],
    ['let a = 1; // x  \nlet b: string;  \nlet c;  ', 'let a = 1; // x  \nlet b;  \nlet c;  '],
    // The ";" Node writes for a type stays only where the lines around it would join
    ['let v = x\ntype Q = 1\n(y)', 'let v = x\n;\n(y)'],
    ['let v = x\ninterface Q { a: 1 }\n// why\n[1].map(f)', 'let v = x\n;\n// why\n[1].map(f)'],
    ['let v = x\ntype Q = 1\nf()', 'let v = x\nf()'],
    ['let v = x\n/* a */\ntype Q = 1\n// b\nf()', 'let v = x\n/* a */\n// b\nf()'],
    ['let v = x; // a\ntype Q = 1\n/* b */ (y)', 'let v = x; // a\n/* b */ (y)'],
    ['let v = x;\n// a\ntype Q = 1\n(y)', 'let v = x;\n// a\n(y)'],
    // Behind code a comment may look like the end of a statement, and a text like a comment
    ['let v = x // done;\ntype Q = 1\n(y)', 'let v = x // done;\n;\n(y)'],
    ['let v = x // {\n// a\ntype Q = 1\n[1].map(f)', 'let v = x // {\n// a\n;\n[1].map(f)'],
    ['let v = x // a; /* b */\ntype Q = 1\n(y)', 'let v = x // a; /* b */\n;\n(y)'],
    ['let v = x /* a; /* b */\ntype Q = 1\n(y)', 'let v = x /* a; /* b */\n;\n(y)'],
    ['let v = x\n/* a;\n// b */\ntype Q = 1\n(y)', 'let v = x\n/* a;\n// b */\n;\n(y)'],
    ['let v = `a;\n// b`\ntype Q = 1\n[0]', 'let v = `a;\n// b`\n;\n[0]'],
    ["let v = '//;' // a\ntype Q = 1\n(y)", "let v = '//;' // a\n;\n(y)"],
    ["let v = /'/ // ';\ntype Q = 1\n(y)", "let v = /'/ // ';\n;\n(y)"],
    ["let v = 'a'; // b\ntype P = 1\ntype Q = 1\n(y)", "let v = 'a'; // b\n(y)"],
    ['let v = x;\n/* a */\n// b\ntype P = 1\ntype Q = 1\n(y)', 'let v = x;\n/* a */\n// b\n(y)'],
    ['function f() {\n    type Q = 1;\n    (y)\n}', 'function f() {\n    (y)\n}'],
    ['type Q = 1;\n(y)', '(y)'],
];

test('the types go and leave no trace', () => {
    for (const [source, plain] of CASES) {
        assert.equal(plainScript(source), plain, source);
        same(source, source);
    }
});

test('what is more than a type, and what is no program, is an error', () => {
    for (const source of ['enum A { B }', 'class A { constructor(private b: string) {} }', 'let x = <string>y;', 'let = ;']) assert.throws(() => plainScript(source), source);
});

test('Node says nothing about it, and other warnings go on', async () => {
    // Node warns once in a process, so the first script of a new one shows it
    const first = `import { plainScript } from ${JSON.stringify(new URL('../src/pages/browser-text.ts', import.meta.url).href)}; console.log(plainScript('let a: string;'));`;
    assert.deepEqual(await promisify(execFile)(process.execPath, ['--input-type=module', '-e', first]), { stdout: 'let a;\n', stderr: '' });
    const before = process.emitWarning, said: unknown[] = [];
    process.emitWarning = (...all: unknown[]): void => void said.push(all[0]);
    const own = process.emitWarning;
    try {
        plainScript('let a: string;');
        assert.throws(() => plainScript('let = ;'));
        assert.equal(process.emitWarning, own);
        process.emitWarning('another');
    } finally {
        process.emitWarning = before;
    }
    assert.deepEqual(said, ['another']);
});

test('only a file .ts is changed', (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'browser-text-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const text = 'let a: string;\n', bytes = (name: string): string => { writeFileSync(join(folder, name), text); return webBytes(join(folder, name)).toString(); };
    assert.deepEqual(['a.ts', 'a.js', 'a.css'].map(bytes), ['let a;\n', text, text]);
});
