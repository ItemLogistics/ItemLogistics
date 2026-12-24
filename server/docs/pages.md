# Pages

How the page kit works, and how to write or change a page with it. The details of each part are in the header of its file.

A page is a template beside its data (`src/modules/<name>/routes.ts` and `view.ts`, as the dashboard) or in `src/pages/` (as the
user guide page). Most pages stand in the frame: menu, header, the item, scan and install windows, the scripts every page
loads. The Terminal, the public stock page and the offline page have no frame: they never call `layout()`, and the records hold
each as one whole page (`fingerprints.mjs`, `whole: true`).

## The parts

| Part | Files | What it does |
|---|---|---|
| The page kit | `src/pages/html.ts`, `texts.ts`, `assets.ts`, `headers.ts`, `utc-time.ts`, `error-page.ts` | Tagged templates of `hono/html` that escape every value, and the few helpers that write what a template must not build by hand (`attrs`, `jsonData`, `num`, `localUrl`, `tHtml`); the texts of the visitor's language (`t`, `tn`); the `?v=` of each file in `wwwroot`; the cache and token headers; dates; the error page in the frame |
| The context | `src/pages/context.ts` | What the front knows of a request (names, account and token of the sign-in, the service worker's address, the time zone, the client's address, scheme and host, the request id, the typed path, the footer's year), sent as `X-Internal-Shell` with every request to a page route. A page without it answers 500, never with an empty one |
| The frame | `src/pages/layout/` | `layout(ctx, { title, active, body, scripts })` |
| The route table | `src/routes/table.ts` | Every route with its roles; `page: true` sends the context and answers HEAD; `aliases` such as `/Index`; `handlers` names the values of `?handler=`; `upload` lets one handler take a large body, for the roles it names; `module` switches the route off with its module |

## A new page

1. **The template:** the body takes a `PageContext` and is framed with `layout()`. Inline scripts stay out: values go into a
   `jsonData` block, code into a file in `wwwroot/js`, or in `src/modules/<key>/js` when only that module uses it. Either
   way its address is `/js/x.js`, no two files have one name, and it is added to `ASSETS` in `src/pages/assets.ts`. What a
   module shows in the view of an item and the edit window is its own script `item-<key>.js`, which adds itself to `itemParts`
   (`wwwroot/js/inventory-detail.js`) and is linked by `src/pages/layout/tail.ts` only while the module is on. A page of
   many rows (the reports, one file per tab in `view/`) writes its body as a generator of small pieces and answers with
   `renderParts` and `partsResponse`: the event loop is free every 500 pieces, and a request given up stops there.
2. **The handler** checks the role (`refused` of `src/lib/guard.ts`), calls `markPage` (so an error gives the error page in the
   frame), sets `tokenHeaders` when the page carries the sign-in's token, and answers with `pageResponse`. A file for download
   or a form that posts back is a handler of the page (`?handler=`).
3. **The entry** in `src/routes/table.ts` with `page: true`, then `npm run routes`. The front checks the sign-in and the role
   before the page is called; the handler checks the role again. With `module: '…'` the page or route is a 404 while that
   module is off (`src/lib/module-guard.ts`); a handler of the Settings page names its module in
   `src/modules/settings/handlers.ts`.
4. **The tests:** cases for the contract test ([tests/contract/README.md](../../tests/contract/README.md), "Page
   fingerprints"): the frame, the inside of `<main>` and the page scripts, per role, language and module state, and the HEAD
   answer. `test/pages-lint.test.ts` holds every template to its rules (quoted attributes, no value in an `on*` handler or a
   `<script>` body, local addresses only, `raw` only in `html.ts`); `test/layout-shell.test.ts` compares the frame with every
   recorded one.

A change of a page changes its records. Such an answer gets an entry in `tests/contract/changes.mjs` and is recorded again in the
same change; every other record stays equal.

## One catch-all, and why no other

The parameters of a pattern are `{name}` or `{name:int}`. The one catch-all of the app is `/guide/{**path}`: its value is looked
up in the fixed list of the guide's 12 files (`src/modules/guide/files.ts`), read once at start, never as a path on the disk.
`test/routes-table.test.ts` refuses any other: a catch-all takes paths nobody listed, so each one would need such a fixed list
before it is safe. A page with a free part in its address takes a `{name}` parameter and checks the value itself.

## What is measured and checked by hand

- **Containers** ([docs/linux-tests.md](../../docs/linux-tests.md)): every page per role over an update, the setup page, the sign-in
  brake behind a proxy, and that no page loads from another host.
- **Benchmarks** (`tests/bench/run.sh`, on a quiet machine): `pages.mjs` measures the frame, `dashboard.mjs` the dashboard on 20,000
  items, `reports.mjs` the reports and their files on a large site, each against another build.
