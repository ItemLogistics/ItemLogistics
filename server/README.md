# TypeScript server

The server that runs beside the .NET app and takes over one area after another (issue #65, step 3 on). It answers
`/internal/health` for the .NET app and the test route `/test/node-echo` (which the .NET app forwards only in
Development, for `tests/node-host`). The .NET app starts it when `ITEMLOGISTICS_NODE_MODE=on` (see the main README,
"TypeScript server"); it forwards no route users reach yet, and nothing of it ships.

It needs Node 26.15.0, the version CI uses and the one that will ship (pinned in `.forgejo/scripts/fetch-node.sh`).

## Install, check, test, build

```bash
cd server
npm ci                # exact versions from package-lock.json; .npmrc turns install scripts off
npm run typecheck     # tsc (TypeScript 7) as a checker only, it writes no files
npm test              # node --test on the .ts files
npm run build         # esbuild: one file, dist/server.mjs, the only thing that will ship
npm run smoke         # the same process tests on dist/server.mjs, copied into an empty folder
```

Development runs the `.ts` files directly: Node strips the types. So only syntax Node can strip is allowed
(`erasableSyntaxOnly`: no enums, namespaces or parameter properties), and imports name the `.ts` file.

## How the .NET app runs it

```bash
node --disable-sigusr1 src/main.ts serve        # development
node --disable-sigusr1 server.mjs serve         # the bundle
```

The .NET app removes every `NODE_*` variable from Node's environment, and `--disable-sigusr1` keeps other programs from
opening the inspector.

- **Key:** the first line on stdin is the internal key, 32 to 256 visible ASCII characters, new at every start. It is
  never in a file, the environment or the command line, and never in a log line. Every request must send it in the
  `X-Internal-Key` header, or gets 401 with no body.
- **Language:** the .NET app sends the visitor's language (`en`, `de`), as it resolved it, in `X-Internal-Culture`. It
  removes every `X-Internal-*` and proxy header the client sent, and every `X-Internal-*` header of Node's answers.
- **Parent gone:** when stdin closes, the process stops. It also stops on SIGTERM and SIGINT.
- **Address:** `127.0.0.1` only, on a free port, or on `ITEMLOGISTICS_NODE_PORT`. Ports 5050 and 5051 belong to the
  .NET app and are refused.
- **Output:** JSON lines on stdout. One of them has `"event":"ready"` and the port:

  ```json
  {"time":"2026-12-17T12:00:00.000Z","level":"info","msg":"ready","event":"ready","hostname":"127.0.0.1","port":40123,"pid":4711}
  ```
- **Exit codes:** 0 stopped, 1 could not listen or stop in time, 2 wrong command, key or port.

To try it by hand, keep stdin open after the key with `cat`, and stop it with Ctrl+C:

```bash
KEY=$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')
(echo "$KEY"; cat) | node src/main.ts serve
curl -H "X-Internal-Key: $KEY" http://127.0.0.1:<port>/internal/health     # ok
```

`echo "$KEY" | node src/main.ts serve` stops at once: the end of stdin means the parent is gone.
