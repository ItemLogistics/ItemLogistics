// npm run routes: writes the route list of table.ts to tests/contract/routes.json. Commit the file with the change of the table.
// node src/routes/dump.ts --check: compares the two instead, prints what differs, and ends with 1 unless they are the same.
// .forgejo/scripts/dump-routes.sh runs both. It needs no node_modules.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { contractJson, contractRows, differences, readSources, type ContractRow } from './contract-list.ts';

const FILE = fileURLToPath(new URL('../../../tests/contract/routes.json', import.meta.url));

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
    process.stderr.write('usage: node src/routes/dump.ts [--check]\n');
    process.exit(2);
}
const rows = contractRows(readSources(fileURLToPath(new URL('..', import.meta.url))));
if (args.length === 0) {
    writeFileSync(FILE, contractJson(rows));
    process.stdout.write(`written: ${FILE} (${rows.length} routes)\n`);
} else {
    const text = readFileSync(FILE, 'utf8');
    const found = differences(JSON.parse(text) as ContractRow[], rows);
    if (found.length === 0 && text !== contractJson(rows)) found.push('the order or the form of the file');
    if (found.length > 0) {
        process.stdout.write(`${FILE} is not the list of the table (npm run routes writes it):\n${found.map((line) => `  ${line}\n`).join('')}`);
        process.exitCode = 1;
    } else process.stdout.write(`${FILE} is the list of the table (${rows.length} routes)\n`);
}
