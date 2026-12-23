# Pages in Node (#65 step 8)

Step 8 moved the frame of the pages (menu, header, the item, scan and install windows, the scripts every page loads)
and the first pages to this server: the dashboard, the public stock page, the user guide page and the guide's files,
the offline page, and the sign-in, password reset and first-run setup pages. Step 9 moved the Reports page with its CSV
files (`src/modules/reports`), which its module switches off (`moduleRefused`, `src/lib/guard.ts`), step 10 the Clients
page with its CSV import (`src/modules/clients`), the Terminal (`src/modules/terminal`) and the Inventory page
(`src/modules/inventory`, whose forms still go to the .NET page model). The .NET pages that are left (Settings, the error page) still render their own body and get the frame from Node. The Terminal, the public
stock page and the offline page have no frame: they never call `layout()`, and the records hold each as one whole page
(`fingerprints.mjs`, `whole: true`). This page says how the page kit works and how to move the next page with it (steps 9 to 11). The details
of each part are in the header of its file.

## The parts

| Part | Files | What it does |
|---|---|---|
| The page kit | `src/pages/html.ts`, `texts.ts`, `assets.ts`, `headers.ts`, `utc-time.ts`, `error-page.ts` | Tagged templates of `hono/html` that escape every value, and the few helpers that write what a template must not build by hand (`attrs`, `jsonData`, `num`, `localUrl`, `tHtml`); the texts of the visitor's language (`t`, `tn`); the `?v=` of each file in `wwwroot` as `asp-append-version` writes it; the cache and token headers as .NET writes them; dates as the `utc-time` tag helper; the error page in the frame |
| The context | `src/pages/context.ts` | What only .NET knows (names, account and token claim, the update banner, the service worker's address, the cached time zone, the zone of the site the reports count their days in, the client's address, scheme and host, the request id, the typed path, the footer's year), sent as `X-Internal-Shell` on every request to a page route. A page without it answers 500, never with an empty one |
| The frame | `src/pages/layout/` | `layout(ctx, { title, active, body, scripts })` for Node's pages; `POST /internal/layout` (`src/pages/layout-route.ts`) gives the same frame in three parts to the .NET shim `Pages/Shared/_Layout.cshtml`, which writes its own body between them |
| The route table | `src/routes/forwarded.ts` | Every route .NET forwards, with its roles; `page: true` sends the context and answers HEAD; `aliases` such as `/Index`; `upload` lets one handler take a large body and answer late, for the roles it names. `npm run routes` writes `server/forwarded-routes.json`, which .NET embeds |

## Moving a page

1. **Record first, from .NET.** The contract records every page whole as a fingerprint (`tests/contract/README.md`,
   "Page fingerprints"): the frame, the inside of `<main>` and the page scripts, per role, language and module state,
   and the HEAD answer of each page entry. A page whose answers the records do not cover yet gets its cases in a
   commit before the move, recorded from .NET, never after the move (that would compare Node with Node). The route
   dump lists no HEAD for a Razor page (Razor Pages answers HEAD with the GET handler), so that commit also adds a
   `head` row for each of the page's addresses to `routes-extra.json`, as step 8b did (`routes.test.mjs` then needs
   its "none left" note changed).
2. **Write the page** beside its data (`src/modules/<name>/routes.ts` and `view.ts`, as the dashboard) or in
   `src/pages/` (as the user guide page): the body as a template that takes a `PageContext`, framed with `layout()`;
   the handler checks the role (`refused` of `src/lib/guard.ts`), calls `markPage` (so an error gives the error page in
   the frame), sets `tokenHeaders` when the page carries the sign-in's token, and answers with `pageResponse`. Copy the
   Razor markup 1:1: ids, classes, attribute order, texts and scripts, including what looks odd; a fix is its own
   issue. Inline scripts stay out: values go into a `jsonData` block, code into a file in `wwwroot/js`. A page of many
   rows (the reports, one file per tab in `view/`) writes its body as a generator of small pieces and answers with
   `renderParts` and `partsResponse`: the event loop is free every 500 pieces, and a request given up stops there.
3. **Add the entry** to `FORWARDED` with `page: true` and the page's aliases, run `npm run routes`, and delete the Razor
   page and the C# only it used (`sh .forgejo/scripts/csharp-lines.sh --update` lowers the limit). `routes.json` then
   names the stand-in as the handler and gains a `HEAD` row for each entry and alias; the `head` rows of step 1 leave
   `routes-extra.json`. A page that answers `?handler=` names its handlers in `handlers` of the entry, as the app then
   lists the page only; `loadRoutes()` of `tests/contract/lib/cases.mjs` adds a row for each, so the gates still see them.
4. **Prove it** with the records as they are: the contract with `CONTRACT_TARGET=next CONTRACT_STEP=<step>`, every
   fingerprint, header and HEAD record equal; only an answer the owner wants changed gets an entry in
   `tests/contract/changes.mjs` and is recorded again in the same change. `server/test/pages-lint.test.ts` holds every
   template to its rules (quoted attributes, no value in an `on*` handler or a `<script>` body, local addresses only,
   `raw` only in `html.ts`); `layout-shell.test.ts` compares the frame with every recorded one;
   `tests/scripts/scripts.test.mjs` keeps the Razor pages in the frame.

What a moved page gives up: while Node starts or is stopped, a page that needs no sign-in answers 503 "Node server
unavailable"; one that needs a sign-in answers a signed-in browser 503 "Signing in is not possible just now. Try again
in a minute." before it reaches Node, as every signed-in request, and sends any other to the sign-in page. A framed .NET page answers "Node server unavailable" too when its frame
does not come within 3 s (since step 8d). The pages Node writes need no `wwwroot` of their own: Node reads the files
.NET serves (`--wwwroot`).

## One catch-all, and why no other

`NodeHostRules` accepts patterns whose parameters are `{name}` or `{name:int}`, which `CanonicalPath` rebuilds as
`System.Uri` would, so the path .NET forwards is the path it checked. The one exception is `/guide/{**path}` (step 8f):
its value is rebuilt part by part between its slashes, each part encoded once (a part of dots only has each dot
encoded twice, as `System.Uri` drops a dot part encoded once), and Node looks the value up in the fixed list of
the guide's 12 files (`src/modules/guide/files.ts`), read once at start, never as a path on the disk. Any other
catch-all is refused, by `NodeHostRulesTests` and `routes-table.test.ts`: a catch-all forwards paths nobody listed, so
each one would need the same rebuilding rule and the same fixed list before it is safe. A page with a free part in its
address takes a `{name}` parameter and checks the value itself.

## What the step's release checks cover

- **Containers** (`docs/linux-tests.md`): `n1-pages` and `n1-pages-setup` (every page per role over an update from the
  release before, the sign-in brake behind a proxy, accounts and passwords made by Node's pages over a rollback with
  `--keep-data`), `pages-airgap` (no page loads from another host, the guide's files, the offline barcode answer) and
  `n1-reset-hosts` (the reset page with each kind of host name). `docs/updating.md`, "Pages over updates and
  rollbacks", has the table for admins.
- **Benchmarks** (`tests/bench/run.sh`, not part of step 8k's runs: to be run on a quiet machine before the release):
  `pages.mjs` measures the frame of the Settings page, which .NET still renders, `dashboard.mjs` the dashboard on 20,000 items,
  `reports.mjs` (step 9) the reports and their files on a large site, each against the build before.
