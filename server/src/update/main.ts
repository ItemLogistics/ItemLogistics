// Entry point of node/update.mjs, the updater that runs as root (docs/offline-updates.md, sections 4 and 8.1):
//
//   itemlogistics-update verify <package.tar.gz> [<sig.json>]      (the wrapper: env -i <updater>/node/node update.mjs)
//
// Its own esbuild entry, bundled from Node's built-in modules and the files of this folder only, no third-party code
// (server/test/update.test.ts checks the imports). The wrappers run it with an empty environment; it reads none,
// except IL_ROOT in a test build (one that trusts test keys), which puts every server path below that folder.
import { builtInKeys, isTestBuild } from './keys.ts';
import { run } from './cli.ts';

// Output into a closed pipe (`... | head`) must not turn a result into a crash.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

const keys = builtInKeys();
const root = isTestBuild(keys) && process.env.IL_ROOT ? process.env.IL_ROOT : '/';
const code = await run(process.argv.slice(2), {
    keys, root,
    io: { out: (line) => process.stdout.write(`${line}\n`), err: (line) => process.stderr.write(`${line}\n`) },
});
process.exitCode = code;
