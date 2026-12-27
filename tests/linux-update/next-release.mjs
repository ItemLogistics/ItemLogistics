// Makes a later release out of a copy of the working tree, for the container tests (docs/linux-tests.md): one more migration, which
// adds a column to InventoryItems and one to Users, and the two columns in the list of the audit history.
//
//   node tests/linux-update/next-release.mjs <tree>      from the repository's top folder; <tree> is the copy, never the repository
//
// The id sorts behind every real migration. packages.sh turns STOPS on in the bundle of a second package, whose migration then
// fails after both columns were added. In memory it runs through, as the shape of the release is made that way.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const tree = process.argv[2];
if (!tree || !existsSync(join(tree, 'server/src/db/migrations.ts')) || resolve(tree) === resolve('.')) {
    console.error('usage: next-release.mjs <a copy of the working tree>');
    process.exit(2);
}

const MIGRATION = `import { run } from './sqlite.ts';
import type { Migration } from './migration.ts';

const STOPS = false;

export const ctest: Migration = {
    id: 'v9999_ctest',
    sqlite(db) {
        run(db, 'ALTER TABLE "InventoryItems" ADD COLUMN "CtestWeight" INTEGER NULL');
        run(db, \`ALTER TABLE "Users" ADD COLUMN "CtestLanguage" TEXT NOT NULL DEFAULT 'de'\`);
        if (STOPS && db.location() !== null) throw new Error('ctest: stopped on purpose');
        return new Map();
    },
    postgres: [
        'ALTER TABLE "InventoryItems" ADD COLUMN "CtestWeight" bigint NULL',
        \`ALTER TABLE "Users" ADD COLUMN "CtestLanguage" text COLLATE "C" NOT NULL DEFAULT 'de'\`,
        ...(STOPS ? ["DO 'BEGIN RAISE EXCEPTION ''ctest: stopped on purpose''; END'"] : []),
    ],
};
`;

/** Changes the one place in the file that the pattern finds; the code has moved on when there is not exactly one. */
function edit(path, pattern, to) {
    const file = join(tree, path), text = readFileSync(file, 'utf8');
    const found = text.match(new RegExp(pattern, 'gm'))?.length ?? 0;
    if (found !== 1) throw new Error(`${path}: ${found} places for ${pattern}, not one`);
    writeFileSync(file, text.replace(new RegExp(pattern, 'm'), to));
}

writeFileSync(join(tree, 'server/src/db/ctest-migration.ts'), MIGRATION, { flag: 'wx' });
edit('server/src/db/migrations.ts', String.raw`^(export const MIGRATIONS: readonly Migration\[\] = \[[^\]]*?),?\s*\];$`, '$1, ctest];');
edit('server/src/db/migrations.ts', String.raw`^import type \{ Migration \} from '\./migration\.ts';$`, "$&\nimport { ctest } from './ctest-migration.ts';");
// A new column stands behind the others, so it does in this list too
for (const [table, column] of [['InventoryItems', 'CtestWeight'], ['Users', 'CtestLanguage']])
    edit('server/src/audit/tables.ts', String.raw`^( {4}${table}: \{\n(?: {8}.*\n)*?)( {8}\},\n {4}\},)$`, `$1            ${column}: 'skip',\n$2`);
