// npm run routes: writes the route table of forwarded.ts to server/forwarded-routes.json, the file the .NET app embeds
// (#65 step 8c). Commit the file with the change of the table; test/routes-table.test.ts fails while the two differ.
//
// node src/routes/dump.ts --contract: the route list of both tables in the form of tests/contract/routes.json, on
// stdout (contract-list.ts, #65 step 13). --contract --check <file>: compares it with the file instead, prints what
// differs and how many routes .NET still answers itself, and ends with 1 unless both are the same. Neither writes a
// file; .forgejo/scripts/dump-routes.sh --check --front node runs the second.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compareLists, contractJson, contractRows, isEqual, readSources, type ContractRow } from './contract-list.ts';
import { routesJson } from './forwarded.ts';

const ROUTES_FILE = fileURLToPath(new URL('../../forwarded-routes.json', import.meta.url));

function check(file: string): number {
    const rows = JSON.parse(readFileSync(file, 'utf8')) as ContractRow[];
    const result = compareLists(rows, contractRows(sources()));
    const show = (title: string, list: readonly string[]): void => {
        if (list.length > 0) process.stdout.write(`${title}:\n${list.map((line) => `  ${line}\n`).join('')}`);
    };
    show('.NET answers these itself', result.dotnet);
    show('missing in the tables of Node', result.lost);
    show(`in the tables of Node, not in ${file}`, result.unknown);
    show('different', result.different);
    process.stdout.write(`routes .NET still answers besides those of the hosting: ${result.dotnet.length}\n`);
    if (!isEqual(result)) return 1;
    process.stdout.write(`${file} matches the tables of Node (${rows.length} routes)\n`);
    return 0;
}
const sources = (): ReturnType<typeof readSources> => readSources(fileURLToPath(new URL('..', import.meta.url)));

const args = process.argv.slice(2);
if (args.length === 0) {
    writeFileSync(ROUTES_FILE, routesJson());
    process.stdout.write(`written: ${ROUTES_FILE}\n`);
} else if (args.length === 1 && args[0] === '--contract') {
    process.stdout.write(contractJson(contractRows(sources())));
} else if (args.length === 3 && args[0] === '--contract' && args[1] === '--check') {
    process.exitCode = check(args[2]!);
} else {
    process.stderr.write('usage: node src/routes/dump.ts [--contract [--check <routes.json>]]\n');
    process.exitCode = 2;
}
