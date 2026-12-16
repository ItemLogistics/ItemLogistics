# Browser tests

End-to-end tests in real browsers (Playwright, Chromium and Firefox) against a running Inventory Store with demo data.
Linux only. Needs the .NET SDK in `~/.dotnet`, Node 24, Python 3, and the Playwright browsers in `~/.cache/ms-playwright`
(chromium-1228, firefox-1532; `npx playwright-core@1.61.0 install chromium firefox` fetches them).

```bash
cd tests/e2e
npm install                                   # playwright-core, pinned to the version of chromium-1228
./suite.sh ../.. 6901 t-client t-hist t-num t-num:en-US t-local
```

`suite.sh <worktree> <port> <tests...>` builds the worktree, starts it on a fresh database with demo data for every test,
runs `node <test>.mjs <port> [arg]` (or `bash <test>.sh <port> [arg]` for a shell test) and prints one line per test with
its exit code and the `ok`/`FAIL` counts. It exits with 1 if any test failed, and stops the app in any case. The whole
output of a test is in `.data/out-<port>/<test>.out`, for `test:arg` in `.data/out-<port>/<test>-<arg>.out`, next to the
screenshots and files the test writes (`out(port)` in `lib.mjs`). Suites on different ports can run side by side, also
with the same tests and on the same worktree: the app's data and the outputs are per port, a worktree is built by one
suite at a time (a lock in `app.sh`), and `ticketforge` is built under a lock as well. A test that needs a port of its
own (the ntfy stub of `t-n7`, the proxy of `t-pwab-noanswer`) takes a free one from the system.

Every test prints `ok` or `FAIL` per check (some older ones `PASS`), indented lines are information, and the exit code
is 1 on any `FAIL` or error. Checks named `#61 (known issue)` fail on master on purpose, until issue #61 is fixed: one in
`t-restore` (the admin who restores is signed out by a late answer to another tab), three in `t-stale` (a rejected
cookie is deleted), one per kind of cookie in `t-stale-refresh` (the same, at every age) and all of `t-restore-aged` (the
restore with the other tab's cookie aged up to past half its lifetime). `t-stale-refresh` also checks that a fix does
not let the built-in sliding renewal set a rejected cookie again once half of its time is over.

- `app.sh start <worktree> <port> [fresh]` / `app.sh stop <port>`: build and run one copy of the app. Its data is in
  `.data/<port>`, its log and pid in `.data/log-<port>` and `.data/pid-<port>`. It cannot reach out: `ssh` and
  `cloudflared` are the stubs in `bin/`, HTTP goes to a dead proxy (`127.0.0.1:9`, where nothing listens). The build
  gets the dead proxy too, without NuGet's audit and without MSBuild nodes that stay behind; it needs the packages in
  `~/.nuget/packages` and downloads nothing.
- No browser reaches out either: `open()`, `launch()` and `launchPersistent()` in `lib.mjs` start Chromium and Firefox
  with the same dead proxy, which only loopback and the made-up names the tests map to `127.0.0.1` (`*.test`,
  `*.example`) bypass. So Chromium's own background requests (check-in, time, sign-in state) go nowhere, and Firefox
  does not fall back to a direct connection. Start every browser through them. Not covered: the WebKit of `t-pwab-ios`
  (in Docker with the host network) and the emulator's Chrome of `t-a17` and `t-pwab-android`, which uses the
  emulator's own network.
- `demo.sh <worktree> <port>`: fresh start, the test admin (`testadmin`, `Local-Test-Only-42!`, a local throwaway
  account), then `seed.py` (50 items, loans, kits, jobs, clients, locations).
- `lib.mjs`: `open(port, options)` gives a browser page signed in as the test admin; `launch()` a browser without a
  sign-in; `ok()`, `summary()`, `addUsers()`, `signIn()` (the sign-in form without a browser), `out(port)`, and
  `ticketforge()`, a small tool that reads the sign-in cookie and moves its time back.
- `t-n7.mjs` runs the parts in `n7/` one after the other on one database.
- Shell tests: `t-setup.sh` (no second admin through the setup page), `t-local.sh` (the tray's local API; it resets the
  admin password on the way and puts the test password back), `t-mail.sh` (password reset links only for this
  computer's own address; it turns mail on with a dummy account; `t-mail-page.mjs` checks the page for it). Each takes
  the port and runs under `suite.sh`.
- `probes/`: probes, not tests. They print what the app does where the right behaviour is still open, and check
  nothing. Run them by hand: `node probes/<name>.mjs <port>` on a running demo (`demo.sh`). `late-release.mjs` holds
  the open questions of #51 from `t-late2` (a client let go while a scan is on its way; a quantity typed fast).

Some tests need more than `suite.sh` gives them; the first lines of each file say how to run it:

- `NOPROXY=1 ./suite.sh ../.. 5051 t-privacy` runs the app outside proxy mode, in a network namespace of its own (it
  listens on 5051 then).
- `t-a17.mjs` and `t-pwab-android.mjs` drive an Android emulator (helpers in `android/`, adb forwards on 7109 and 6740).
- `run-pwab-ios.sh` runs `t-pwab-ios.mjs` in the local Playwright Docker image (it never pulls one).
- `run-pwab-update.sh` runs `t-pwab-update.mjs` across two versions, `t-restore9.mjs` restores a backup of the .NET 9
  version, `rv-regression-upd.mjs` checks a sign-in across the update of #56.
