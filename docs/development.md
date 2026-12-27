# Development

How the repository is laid out, how to build, run and test the server, and how a change becomes a release. How the server itself
works is in [server/README.md](../server/README.md). How to report something or send a patch: [CONTRIBUTING.md](../CONTRIBUTING.md).

- [Layout](#layout)
- [Build and run](#build-and-run)
- [The scripts of the pages](#the-scripts-of-the-pages)
- [SQL for both databases](#sql-for-both-databases)
- [Tests](#tests)
- [The package](#the-package)
- [CI and the merge rule](#ci-and-the-merge-rule)
- [Releases](#releases)
- [Reports from GitHub](#reports-from-github)
- [A security repair](#a-security-repair)

## Layout

```
server/src/          the server: TypeScript, run by Node without a build step
server/browser/      scripts of the pages, in TypeScript; those of one module are in server/src/modules/<key>/js. types/ says
                     what they give each other, pages.json which of them a page loads
server/wwwroot/      style sheets, pictures, fonts and libraries of the pages; no script of our own
server/texts/        translations; the English texts are in the code; the translations only one module uses are in
                     server/src/modules/<key>/de.json
server/api-docs/     Swagger UI for the documentation of the Public API
server/data/         the time zones a site can choose
server/test/         tests of the server
server/docs/         how pages and simple APIs are written
schema/              the tables of the database, written by npm run schema
tests/contract/      the recorded answers of every route, and the test that compares them
tests/e2e/           browser tests
tests/scripts/       tests of the browser scripts, the package, the installer and the release scripts
tests/postgres/      starts a PostgreSQL for the tests
tests/fixtures/      files that several tests read
tests/shared-db/     many bookings at the same time on one database
tests/linux-update/  installing and updating in containers, by hand (linux-tests.md)
tests/bench/         measurements against another build and of both databases, by hand
linux/system/        system/ of the package: installer, units, admin and backup scripts
samples/             the sample CSV file of the README
tools/               the tools of a release: tag, compare, sign, publish
.forgejo/            CI workflows and build scripts
docs/                these documents, the mark as a file, and the pictures of the README (written by a command, see below)
```

## Build and run

You need Linux on x86-64 and Node 26.15.0, the version that ships and that CI uses. npm refuses older ones and 27. On Debian or
Ubuntu, these are the tools for building and for all tests but the one on PostgreSQL:

```bash
sudo apt update && sudo apt install git curl python3 openssl libatomic1 iproute2 procps
git clone https://forgejo.skyfar.de/SkyfaR/ItemLogistics.git
cd ItemLogistics
```

This downloads the right Node, checks it and puts it into a folder of its own. The last two lines hold for this terminal only:

```bash
mkdir -p ~/.local/node-26.15.0
tar -xzf "$(sh .forgejo/scripts/fetch-node.sh linux-x64.tar.gz)" -C ~/.local/node-26.15.0 --strip-components=1
export PATH="$HOME/.local/node-26.15.0/bin:$PATH"
node --version    # v26.15.0
```

Then start the server from its sources. There is one build tool, esbuild, which `npm ci` brings:

```bash
cd server
npm ci
ITEMLOGISTICS_DATA="$HOME/.local/share/itemlogistics-dev" ITEMLOGISTICS_ENVIRONMENT=Development \
  node --disable-sigusr1 --use-system-ca --openssl-legacy-provider src/main.ts start
```

The app is then at `http://localhost:5051`, and the first page creates the admin. The database is `inventory-dev.db` in the
data folder. Ctrl-C ends the app. After a change of the server start it again; the scripts in `server/browser` and in the
folders of the modules, and what lies in `server/wwwroot`, are read again when they change. A new file needs a new start.

How the scripts of the pages are written and served: [The scripts of the pages](#the-scripts-of-the-pages).

The bundle is the file that ships. This builds it and runs it in place of the sources:

```bash
cd server
npm run build            # dist/server.mjs, dist/update.mjs, the updater, and dist/postgres.mjs, for PostgreSQL
ITEMLOGISTICS_DATA="$HOME/.local/share/itemlogistics-dev" ITEMLOGISTICS_ENVIRONMENT=Development \
  node --disable-sigusr1 --use-system-ca --openssl-legacy-provider dist/server.mjs start
```

There is no default for the data folder: without `ITEMLOGISTICS_DATA` the server does not start.

`node src/main.ts` without a command prints the other commands: the database setup, the certificates and the queue of the
notifications.

## The scripts of the pages

Every script of our own is TypeScript: `server/browser/x.ts`, or `server/src/modules/<key>/js/x.ts` when only that module uses
it. For the pages both are `/js/x.js`, and `server/browser/sw.ts`, the service worker, is `/sw.js`. A comment that names only
`x.js` means the script by this address. No two scripts have the same name.

**Served.** There is no build step. The server takes the types out of a script when it reads it (`server/src/pages/browser-text.ts`)
and changes nothing else: names, comments and lines are those of the source, and nothing is translated for older browsers. What
is newer than ES2022 is refused by the check of the types. A script with a syntax error answers 404 until it is repaired, and the
log names the file and the reason. The package holds the result as JavaScript in its `wwwroot`
(`.forgejo/scripts/browser-scripts.ts`), and its build compares every script with what the repository serves.

**Written.** The scripts are no modules: without `import` and `export`, the scripts of a page share their names.

- What a script gives to others it sets as `window.x = ...`, and `server/browser/types/<script>.d.ts` declares it. What it has at
  its top level as `function`, `let` or `const` it declares itself.
- A name that a page uses although the giving script may be missing there is declared a second time, with `| undefined`, in
  `server/browser/types/absent/<script>.d.ts`. Ask with `typeof x === 'function'` before the call.
- Types with a name are only in `server/browser/types`: those of one script in its file, those of the answers of the server in
  `api-*.d.ts`, those several scripts use in `shared-*.d.ts`. `from-server.d.ts` has the names the server writes into the page.
- `any`, `@ts-ignore` and the like are refused, and `as unknown as` needs a comment that says why.

**Checked.** `npm run typecheck` checks each page alone, with the scripts it loads: `server/browser/pages.json` lists them. A new
script goes into these lists and into `ASSETS` (`server/src/pages/assets.ts`). After a change of what is served, record its new
version ([tests/contract/README.md](../tests/contract/README.md)).

| Test | What it holds |
|---|---|
| `server/test/browser-text.test.ts` | what is served is the source without its types, for every script |
| `server/test/browser-types.test.ts` | the declarations are those of the scripts, and nothing steps around the check |
| `server/test/browser-pages.test.ts` | the lists are what the pages load, for each role and with each module off |
| `server/test/module-scripts.test.ts` | addresses and names, and no script of our own is JavaScript |
| `tests/scripts/*.test.mjs` | what the scripts do, on a page of the test. `webText('js/x.js')` gives the text as it is served |
| `tests/e2e` | the pages in the browser |

## SQL for both databases

The server runs on SQLite or, as an option, on PostgreSQL ([database.md](database.md)). A statement is written so that both read it in the same way;
`node tests/scripts/sql-both.mjs` lists what is not, and a test refuses it. Its lists name the files that are for SQLite only.
`node tests/scripts/sql-texts.mjs` lists every whole statement it reads, one for each way the code can put it together.

Only a file for SQLite alone imports from `db/sqlite.ts`. All others take `Db` and the helpers from `db/db.ts` and open with
`openDb` of `db/open.ts`; `node tests/scripts/db-imports.mjs` changes the import lines that say otherwise, `--check` only names
them and then ends with 1.
Where the data is says `DbAccess.place` (`db/place.ts`); the files beside it, such as the certificate, are in `DbAccess.dataDir`.

- A flag is a number: `"IsLost" <> 0`, `"IsLost" = 0`. A condition is no number: `sum(CASE WHEN ... THEN 1 ELSE 0 END)`.
- Several rows have an `ORDER BY` that ends with a unique column, or `-- any order` at the end when the code sorts or counts
  them (`/* any order */` in a text that others put in brackets). `LIMIT 1` needs one too. A column that can be NULL says
  `NULLS FIRST` (as SQLite sorts upwards) or `NULLS LAST`.
- Every selected column is counted or in `GROUP BY`, every query in `FROM` has a name.
- An `INSERT` names its columns; `insert()` of `db/db.ts` gives the new Id (`run()` for a table without one), `ON CONFLICT` says what happens to a double one.
- `lower(x) LIKE lower(?)`, no `GLOB`. A list is bound as one JSON text with `idsIn()` or `textsIn()` of `stock/in-list.ts`.
- A parameter alone in a `SELECT` has a type: `CAST(? AS BIGINT)`. A new name with capitals is in double quotes.
- Many rows of one table go in with `insertMany()`, with the name of the table written out there, as a test looks for who writes what;
  `takeIds()` gives Ids that are needed before their rows. The import of items and the audit history do so.
- **An error of the database ends the transaction.** PostgreSQL refuses every statement after it, also the `COMMIT`. Code in a write that
  catches one and goes on needs a savepoint of its own, as `guarded()` in `modules/lookup/cache.ts` and `apart()` in
  `modules/search/keep.ts`, or it catches only `Refused`, which no database throws.
- One write runs at a time, also with PostgreSQL (`db/postgres/writer.ts`). A `readPaged()` never begins inside another one: with
  PostgreSQL 16 run at a time, and it could wait for itself.
- `isBusy()`: nothing was saved, and a try again is right. `isAway()`: the connection broke, which `lib/db-access.ts` answers with 503;
  only with `NotKnown` can the write be saved, so nothing repeats it by itself.
- Several reads that must see one state of the data begin with `readTogether()`; `hasTable()` and `columnsOf()` ask about tables.
- Times, random values, JSON and joined texts are made or read in the code, not by a function of one database.

## Tests

In `server/`:

```bash
npm run typecheck        # the server, then the browser scripts page by page; one page: node browser/typecheck.mjs frame
npm test                 # the sources; a file alone: node --test test/texts.test.ts
npm run build && npm run smoke    # the bundle
../tests/postgres/run.sh npm run test:postgres    # on PostgreSQL, see below
```

`run.sh` starts a PostgreSQL of its own for the last one and removes it afterwards. It downloads nothing: PostgreSQL has to be
installed on this computer, or docker has to hold the image that the script names.

A test with a database does not say which one it is: `testPlace` of `server/test/any-db.ts`, or `signinDb` with three accounts,
makes it, `openDb` opens it, and `execute` runs several statements. `sqlite-only.json` has the tests about SQLite itself, each
with the reason; all others with a database run on both, and `npm run test:postgres` runs them on PostgreSQL. `node tests/scripts/any-db.mjs`
changes a test that opens SQLite by itself and names what is left; `--check` changes nothing. A file alone, or one test of it:

```bash
../tests/postgres/run.sh node --test --test-name-pattern='last pieces' test/stock-both.test.ts
TEST_POSTGRES_IMAGE=postgres:15-alpine ../tests/postgres/run.sh npm run test:postgres    # another version that docker holds
```

A test that has to tell the two apart takes `POSTGRES` or `onlySqlite('why')` from `any-db.ts`. It also has what is written differently
in each: `failing` makes a write fail, `triggersOff` changes the history past its protection, `alter` changes a table, `whole` is
everything in the database, `commandFor` tells a command of `server.mjs` which database it is, `workTime` is the clock of a timing test,
and `joinPlace` is for the threads and processes of a test. A row with an Id of its own may be put in
anywhere: the next one of the table counts on from there.

In the repository's top folder. The tests of the browser scripts, the package and the contract harness need no packages from
npm:

```bash
node --test tests/scripts/*.test.mjs tests/contract/*.test.mjs
```

These start the bundle, so run `npm run build` in `server/` first. They need `python3`, `openssl`, `ip` and `ps`. The contract test
ends in a network of its own, where fixed ports are free, so users without root must be allowed to make one. Debian allows it. Ubuntu
from 24.04 on refuses it, and the run then ends with `hosting.sh: needs unshare -rn`. This allows it until the next restart of the computer; the
browser tests need it too:

```bash
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0    # only on Ubuntu
```


```bash
CHECK_WRITES=1 tests/contract/run.sh        # every route against its recorded answers
tests/shared-db/run.sh                      # many bookings at once
DB=postgres PORT=7192 tests/contract/run.sh # both also against a PostgreSQL that is started for the run
```

The browser tests run in Chromium. `npx` downloads it here and installs the system packages it needs with `apt`, for which it asks
for your password. On another distribution leave `--with-deps` out and install them yourself. The tests need `python3`, which writes
the demo data. They start the bundle as it is, so build it after every change of the server; an old one is tested without a warning.
[tests/e2e/README.md](../tests/e2e/README.md) has single tests, workers and ports.

```bash
(cd server && npm run build)
cd tests/e2e
npm ci
npx playwright-core install --with-deps chromium
./ci.sh
DB=postgres ../postgres/run.sh ./ci.sh    # on PostgreSQL, which is started for the run
```

### Files that are written by a command

A test compares each of them with the code. After such a change, write the file again and look at the difference in the
review:

```bash
cd server
npm run schema           # schema/sqlite/current.sql and schema/postgres/current.sql, after a new migration or a change in src/db/start
npm run routes           # tests/contract/routes.json, after a change of a route
```

Whoever changes how one of the pages in the pictures looks makes the pictures of the user guide and of the README again in the
same change (build the server first; needs `pngquant` and `oxipng`), and looks at them:

```bash
tests/e2e/guide-pictures.sh . 6901
```

The recorded answers of the contract test: [tests/contract/README.md](../tests/contract/README.md).

## The package

```bash
sh .forgejo/scripts/package-linux.sh release
sh .forgejo/scripts/dump-routes.sh --check release/itemlogistics-<version>-linux-x64.tar.gz    # its routes are those of routes.json
```

The first command downloads the pinned Node (SHA256-checked, kept in `~/.cache/node-dist`), builds the bundle with it,
puts the package together in `release/` and starts it as a test. What is in the package, and how its version is made:
[install.md](install.md#build-the-package-yourself). Software from others that goes into it needs an entry in
[NOTICES.md](../NOTICES.md); `tests/scripts/notices.test.mjs` checks the npm packages and the libraries of the pages.
The script starts the server on a port from 20000 to 39999 and the next two; `SMOKE_PORT=<port>` names the first of them.

The container tests of installing and updating are not in CI. Run them by hand before a release:
[linux-tests.md](linux-tests.md).

## CI and the merge rule

Forgejo runs `.forgejo/workflows/`. `ci.yml` checks and tests the server, also on PostgreSQL, runs the tests of the
scripts, builds the package and checks its routes. `e2e.yml` runs three jobs on every push: "Browser tests", "Contract and
shared database" and "Contract on PostgreSQL". `postgres-15.yml` runs the tests on PostgreSQL 15 once a week, the oldest version that is supported, and marks no pull
request. `e2e-postgres.yml` runs the browser tests on PostgreSQL on `master`, on a pull request that changes a file with statements, and by hand; it
is no condition of a merge. A pull request is merged only when CI and all three jobs of `e2e.yml` are green. CI keeps the package of each green commit on
`master` for the project's test server, which installs it; the files of that server are not in this repository. All but the newest 10
and those under two days old are deleted (`.forgejo/scripts/prune-packages.mjs`). A fork without the secret `RELEASE_TOKEN` publishes nothing.

Issues and pull requests are on Forgejo. `#12` in a commit or a comment is a number there.

## Releases

The details, the key and what to do after a break are in [update-signing.md](update-signing.md#4-sign-and-publish-a-release).

1. Run the container tests: [linux-tests.md](linux-tests.md). They are not in CI.
2. Merge the texts: `docs/releases/<version>.md` for both release pages, and beside it the two short `.txt` files that the app shows
   before an update.
3. `sh tools/tag-release.sh <version>` makes the signed tag. `git push origin v<version>` starts `release.yml`.
4. CI tests the commit, builds the package and puts it into a draft on Forgejo.
5. Download the files of the draft into an empty folder.
6. Build the same commit again on your own computer and compare: `node tools/compare-packages.mjs <package of CI> <own package>`.
7. Sign the package of CI offline: `node tools/sign-update.mjs sign ...`.
8. Put the source archive of the barcode reader into the folder.
9. `node tools/publish-release.mjs <version> --dir <folder>` looks at everything. With `--go forgejo`, then `--go github` it publishes.
10. Close the reports on GitHub that this release answers.

## Reports from GitHub

People report on GitHub, and the work happens on Forgejo. The talk stays on GitHub. What is accepted gets an issue on Forgejo, in our
own words and with the full address of the report. After the release that has it, the report gets the answer "in 1.0.1" and is
closed. Write no "fixes #12" in a commit: GitHub would close its own issue 12.

## A security repair

The branches, `master` and the logs of CI can be read by everybody. So a repair made there would show the hole before anybody can
install the new version. It is made like this:

1. The report and all questions stay in the private report on GitHub. Nothing about it goes into the public repository.
2. Bring a private copy of the repository to the state of the public `master`. The repair, its tests, CI and the review happen there.
   Its titles and texts are neutral. The copy must not have the secret `RELEASE_TOKEN`, neither its own nor one of the account: with it, CI
   uploads the package of every commit on `master` to the packages of the account. Those can be public although the copy is
   private, and the package shows the repair.
3. Prepare the rest there too: the merge on `master`, the texts of the release and the signed tag. The advisory waits as a draft in
   the private report.
4. Then all at once, when whoever signs is there: `git push --atomic <the public repository> master v<version>`, and the steps 4 to 9
   above. The release should be out within an hour, as the repair can be read in that time.
5. Publish the advisory after the release. It says which versions have the hole and who must update.
