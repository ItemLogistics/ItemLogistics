# Contract test: modules switched off

Part of [README.md](README.md): what the run sends while a module is off, and how `modules.json` and the tags stay complete.

Each of the twelve modules (`server/src/modules/registry.ts`: sds, cost, forecast, webhooks, api, kits, jobs, numbers, maintenance,
email, lookup, reports) is switched off once, after the cases ran with every module on. While it is off, the run sends the
cases tagged with it (`module: 'cost'` in `cases/*.mjs`, as every identity and language they name) and the pages listed
for it in `modules.json` (`"pages"`, cases of other areas whose menu, tabs or sections change), then switches it back
on. The answers are in `expected/modules-off-<module>.json`, keyed `<area>/<case>|identity|lang|off:<module>`, compared
and recorded like the others (`lib/modules.mjs`). A case with `offOnly: true` is sent only with its module off, as it
would write with the module on: a kit made through `/api/inventory/create` is refused only while kits is off.
The module part takes about 5 of the run's seconds.

The switch is the row `module.<key>.enabled` of `AppSettings`. The app reads it from the database on every request (no
cache in `SettingsService` or `AppSettingRepository`), so the harness writes the row directly through `node:sqlite`
while the server runs: `"false"` turns any module off, whatever its default. Afterwards the row gets back its value,
or is removed if there was none (the seed writes all twelve), so `CHECK_WRITES=1` needs no exception. The Settings page's
`ToggleModule` is not used: it writes a new `UpdatedAt`, and for a module that is off by default it stores no value
instead of `"false"`. A rebuilt server that keeps the switches somewhere else, or caches them, needs the same direct
way in for its test run.

Which cases are tagged is decided by reading the code, as the checks sit inside the handlers, pages and views. The gate
`modules.test.mjs` keeps this honest without a server:

- `lib/module-checks.mjs` finds every module check in `src/` (`IsEnabledAsync("x")`, `IsModuleEnabled("x")`, a value
  of `GetEnabledMapAsync()`, the numbers module's own `IsOnAsync()`) and names its owner: the minimal API route of the
  nearest `Map...` call before it, else the method it is in, or `view` for a `.cshtml` file. `"checks"` in
  `modules.json` must list exactly these, so a new check fails the gate until it is listed.
- `lib/node-module-checks.mjs` does the same for Node: the files under `server/src` that check a module (`moduleOn`,
  `isOn`, `moduleRefused`, a value of `enabledMap`, `module` in the route table). `"node"` in `modules.json` must list
  exactly these files. In a file that registers routes the scan also ties each check to its routes, through the helpers
  of that file (`moduleOff`, `whileOn`), and fails until such a route is in `"routes"`, which demands a case. A check
  that asks for a module by a variable, or gives the map another name than `modules`, fails too, unless it is one of the
  known places in `HELPERS`. The header of the file lists the ways to rename the map that the scan sees; a function that
  takes the map as a parameter with another name and another type than the ones there is not noticed. This half stays when
  the last C# goes.
- The route of an owner (a minimal API route, or a page handler such as `OnPostImportCsvAsync` of the inventory page,
  which is `POST /Inventory?handler=ImportCsv`), and every route in `"routes"`, must have a case tagged with the module
  or a page in `"pages"` on that route. Of the C# checks `"routes"` has only those the scan cannot tie to a route: helper
  methods (the number template handlers). Of Node it has every route: the ones the scan asks for, and by hand those whose
  check is in another file than their registration (a view such as the Terminal, the key check of the Public API and its
  documents, a handler of the Reports page). The scan does not tell when such a check is new in a file that is already
  listed under `"node"` for the module: look at the routes that use the file. Listed so far: the webhook Test button and endpoints (step 6), the vendors,
  costs and forecast (step 7e), the lookups (7f), the safety data sheets (7g), the API keys and the Public API
  (7h, its two stock POSTs since 10a), the forgot page (8i), the Reports page and its files (step 9), the mail settings (#12), the reads of
  kits, jobs and number templates (10b), the Clients page and the Terminal (10f), the Inventory page (10h), a new kit (10i). Views (the layout) have no route of
  their own; the pages that show them are listed where the digest sees a difference. Some checks sit in helpers and
  services that write routes reach, and their effect only shows on an allowed write. Phase B records two of them: the
  quick create of a client in Node (`/api/clients/quick-create` with the numbers module on and off) and the fan-out of
  Node's sender (a consume with the webhooks module on and off). The page writes record the others:
  SetCategoryTemplateAsync (AddCategory with the numbers module on and off, EditCategory with it on) and
  NumberTemplateService.TakeManyAsync (the item import with it on), and of Node's takeMany a new item and the client
  import with it on and off, and an edited item with it on.
- `expected/modules-off-*.json` must hold exactly the keys of the run, one file per module, under 500 lines.

Cases may be tagged on routes that do not check their module, to record that they answer the same while it is off;
`node --test --test-reporter=spec tests/contract/modules.test.mjs` lists them (none today: every kit route and the
vendors API, which belongs to maintenance, check their module, #85). Kit check-in asks only to decide the
reconciliation flag and answers as with the module on, so that a kit that is still out can come back. There are no
dependencies between modules: no module needs another one on, and `ToggleModule` checks none. The only nested switch is `module.kits.reconcile`, which
counts only while kits is on.

Some module checks change only what scripts get (`window.modules`, the Terminal's `jobs`, `kits` and `maintenance` flags) or
parts the digest leaves out, so the inventory page with sds or kits off and the sign-in page with email off record the
same as with the module on. They stay listed because their route has a check. Email is never set up in a contract run,
so `/Auth/ForgotPassword` redirects to the sign-in page with the module on or off.
