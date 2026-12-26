# Pages

How the page kit works, and how to write or change a page with it. The details of each part are in the header of its file.

A page is a template beside its data (`src/modules/<name>/routes.ts` and `view.ts`, as the dashboard) or in `src/pages/` (as the
account page). Most pages stand in the frame: menu, header, the item, scan and install windows, the scripts every page
loads. The Terminal, the public stock page and the offline page have no frame: they never call `layout()`, and the records hold
each as one whole page (`fingerprints.mjs`, `whole: true`).

## The parts

| Part | Files | What it does |
|---|---|---|
| The page kit | `src/pages/html.ts`, `texts.ts`, `assets.ts`, `headers.ts`, `utc-time.ts`, `error-page.ts` | Tagged templates of `hono/html` that escape every value, and the few helpers that write what a template must not build by hand (`attrs`, `jsonData`, `num`, `localUrl`, `tHtml`); the texts of the visitor's language (`t`, `tn`); the `?v=` of each file in `wwwroot`; the cache and token headers; dates; the error page in the frame |
| The context | `src/pages/context.ts` | What the front knows of a request (names, account and token of the sign-in, the service worker's address, the time zone, the client's address, scheme and host, the request id, the typed path, the footer's year), sent as `X-Internal-Shell` with every request to a page route. A page without it answers 500, never with an empty one |
| The frame | `src/pages/layout/` | `layout(ctx, { title, active, body, scripts })` |
| The route table | `src/routes/table.ts` | Every route with its roles; `page: true` sends the context and answers HEAD; `aliases` such as `/Inventory/Index`; `handlers` names the values of `?handler=`; `upload` lets one handler take a large body, for the roles it names; `module` switches the route off with its module |

## A new page

1. **The template:** the body takes a `PageContext` and is framed with `layout()`. Inline scripts stay out: values go into a
   `jsonData` block, code into a file `x.ts` in `browser`, or in `src/modules/<key>/js` when only that module uses it. Either
   way its address is `/js/x.js`, no two files have one name, and it is added to `ASSETS` in `src/pages/assets.ts` and to the
   lists of its pages in `browser/pages.json`. What it gives to other scripts is declared in `browser/types/x.d.ts`. What a
   module shows in the view of an item and the edit window is its own script `item-<key>.js`, which adds itself to `itemParts`
   (`browser/inventory-detail.ts`) and is linked by `src/pages/layout/tail.ts` only while the module is on. A page of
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

## The user guide

`/UserGuide` (`src/modules/guide/page.ts`) is one page with every chapter. A pull request that changes what the guide describes
changes the guide too, in both languages.

- **The text** of a chapter is two files: `src/modules/guide/text/en/<chapter>.ts` and `text/de/<chapter>.ts`. Write the English
  section first, then the German one from it. It is not in `texts/de.json`.
- **What a text is made of** is in `parts.ts`: `g.steps`, `g.table`, `g.note`, `g.code` and so on, beside plain `<p>` and `<ul>`.
  The name of a button, field, page or state is always `g.w('Check Out')`, the way to a page `g.path('Settings', 'Users')`. Both come
  from the text catalog in the language of the guide, so the guide and the buttons cannot differ. Take the key from the page that shows
  it: "Restock" is an entry of the activity log, the button is "Refill". A word that stands in a file, such as a heading of a CSV
  file, is `g.file('Name')` and is never translated. A link to another section is `g.see('kits')`.
- **A picture** is `g.picture('overview', '<what it shows>')`. `tests/e2e/guide-pictures.sh` makes all of them, in both languages and themes. Whoever
  changes how a page in a picture looks runs it again.
- **A new section** is one line in `sections.ts` (its address, icon and, if it needs them, modules) and its text in both files. Without
  one of the two it does not compile. An address stays as it is: mails and labels hold it.
- **The German text** is neutral, without "Du" and "Sie", and has at most 25 words in a sentence. The same thing has the same word in every
  chapter, for example Schaltfläche, Reiter, Scan-Fenster, Handy, fester Platz, am Terminal.
- **The checks:** `test/guide-text.test.ts` compares both languages (headings, tables, steps, commands, notes, links, names of buttons) and
  finds a button the app no longer has. `test/guide-page.test.ts` checks the page. `tests/e2e/t-guide.mjs` opens it in a browser. A changed
  text changes no record of the contract test, which leaves the text out.

## No catch-all

The parameters of a pattern are `{name}` or `{name:int}`. The app has no catch-all, and `test/routes-table.test.ts` refuses one: it
takes paths nobody listed, so it would need a fixed list to look its value up in, as the front has for the files of the API page
(`src/front/api-docs.ts`). A page with a free part in its address takes a `{name}` parameter and checks the value itself.

## What is measured and checked by hand

- **Containers** ([docs/linux-tests.md](../../docs/linux-tests.md)): every page per role over an update, the setup page, the sign-in
  brake behind a proxy, and that no page loads from another host.
- **Benchmarks** (`tests/bench/run.sh`, on a quiet machine): `pages.mjs` measures the frame, `dashboard.mjs` the dashboard on 20,000
  items, `reports.mjs` the reports and their files on a large site, each against another build.
