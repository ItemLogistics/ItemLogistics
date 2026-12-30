# Browser tests

End-to-end tests in real browsers (Playwright, Chromium and Firefox) against a running ItemLogistics with demo data.
Linux only. Needs Node 26 (CI uses the pinned 26.15.0), Python 3, and the Playwright browsers in `~/.cache/ms-playwright`
(chromium-1228, firefox-1532; `npx playwright-core@1.61.0 install chromium firefox` fetches them). Elsewhere,
the browsers are looked for where `PLAYWRIGHT_BROWSERS_PATH` points, as Playwright does.

```bash
cd tests/e2e
npm install                                   # playwright-core, pinned to the version of chromium-1228
(cd ../../server && npm ci && npm run build)   # the server, which every test starts
./suite.sh ../.. 6901 t-client t-hist t-num t-num:en-US t-local
```

`suite.sh <worktree> <port> <tests...>` starts the worktree on a fresh database with demo data for every test,
runs `node <test>.mjs <port> [arg]` (or `bash <test>.sh <port> [arg]` for a shell test) and prints one line per test with
its exit code and the `ok`/`FAIL` counts. It exits with 1 if any test failed, and stops the app in any case. The whole
output of a test is in `.data/out-<port>/<test>.out`, for `test:arg` in `.data/out-<port>/<test>-<arg>.out`, next to the
screenshots and files the test writes (`out(port)` in `lib.mjs`). Suites on different ports can run side by side, also
with the same tests and on the same worktree: the app's data and the outputs are per port. A test that needs a port of its
own (the ntfy stub of `t-n7`, the proxy of `t-pwab-noanswer`) takes a free one from the system.

`ci.sh` runs the tests that need no phone, VM or old build (only Chromium; the list is in the script) with `WORKERS`
workers side by side (default 5), each on a port of its own from `BASE_PORT` (default 7150) on. Each takes the next test
of the list as soon as its last one is done, the long ones first. It prints the lines of each test (also in
`.data/ci-<test>.txt`, for `test:arg` in `.data/ci-<test>-<arg>.txt`) and exits with 1 if any test failed or did not run. Left out: `rv-regression-upd`,
which needs an older version (see below).

```bash
BASE_PORT=7150 ./ci.sh
```

With `DB=postgres` the same tests run against apps whose data is in PostgreSQL (#50): each app has a database of its own in the one that
`tests/postgres/run.sh` starts for the run (from the repository root).

```bash
DB=postgres BASE_PORT=7170 tests/postgres/run.sh tests/e2e/ci.sh
DB=postgres tests/postgres/run.sh tests/e2e/suite.sh . 6901 t-serial
```

- The lines of each test are in `.data/pg-ci-<test>.txt`, so a run with each database can go on side by side, on other ports.
- `demo.sh` fills a SQLite file as always, and the next start reads it into the database (`app.sh`).
- A test opens the database of the app with `openDb` of `db.mjs`, never by itself, and writes SQL that both databases know
  ([docs/development.md](../../docs/development.md#sql-for-both-databases)). A shell test calls `node db.mjs <port> <sql>`. Rows come in no
  certain order without an `order by`.
- `sqlite-only.txt` names the tests of `ci.sh` that are left out, each with its reason. `t-postgres` runs only then: what the pages show
  instead of the backup and the restore.
- A test that is red only there shows a fault of the server until the opposite is proven.
- CI does so on `master`, on a pull request that changes a file with statements, and by hand (`e2e-postgres.yml`). A browser test alone
  does not start it: run a test with new SQL on PostgreSQL before the merge.

CI keeps `.data` in memory (`e2e.yml`, step "Data in memory": a link to `/e2e-data`), so that no booking waits
for the disk. `t-restore` needs 1 GB of room there. The same helps here when many suites run at once; `.data` must not exist yet:
`mkdir /dev/shm/e2e-data && ln -s /dev/shm/e2e-data .data`.

A test must not fail because the machine is slow. After a click it waits for the result, never for a fixed time:
`settled(page)` for the answers to the page's own calls, `until(f)` for a row, a push or a dialog, a locator's `waitFor()`
for something shown by a timer or an animation. To have a scan or a click arrive while a booking is on its way, hold the
request back in the browser (`hold` in `n7/common.mjs`) and let it go afterwards, not after some seconds. A fixed wait is
right only where the test proves that something does not happen, and only after the action before it has finished.

Every test prints `ok` or `FAIL` per check (some older ones `PASS`), indented lines are information, and the exit code
is 1 on any `FAIL` or error. The checks named `#61` cover restoring a backup while other tabs are busy: in `t-restore`,
`t-stale` (a rejected cookie is not deleted), `t-stale-refresh` (nor set again, nor its sign-in renewed, at any age) and
`t-restore-aged` (the other tab's sign-in aged up to past half its lifetime), and `t-renew-late` (renewals checked
before the restore and answered after it, in another tab and on another device). `t-restore-upload` tests the script of
Node's restore form (a large file on a slow line, and on a disk that is too small, for which `t-restore-upload.sh` starts the app
again). The checks named `#63` cover a
sign-out that ends every copy of the sign-in: `t-renew-late` (20 requests of another tab around the sign-out), `t-stale`
and `t-copied-cookie`.

The sign-in is the cookie `inv_session` and a row of the table `Sessions` behind it: a
renewal moves the row's expiry and never writes the cookie ("stay": a cookie of 400 days, 30 days on the server;
otherwise a browser-session cookie, 8 hours on the server). Every changing request of a signed-in browser carries the
token of its sign-in (the form field, or the `RequestVerificationToken` header the `fetch` of `site.js` adds), so a page
rendered before a new sign-in, or before the update, must be reloaded before it changes anything.
`t-errs` checks the token path of real clicks: as Admin, Manager, Viewer and Staff, on a desktop and on a phone (the
Playwright profile Pixel 7 in Chromium), it signs in, opens every page and settings tab the role can reach, the item
window and the scan window, then a sample of the changing actions the role may do: the language switch, a check-out
and check-in in the item window, a booking in the Terminal's list (checked in again afterwards), saving the time zone,
a new tag, a password change with a wrong current password, and signing out. It fails on any script error and on any
answer 400 of the app from the sign-in form on, which is what a changing request without the token of its sign-in (or
the anonymous token of the sign-in page), or with a wrong one, gets; each 400 is listed with its method, address, role
and step. The names it books and tags under carry the time of the run, so it can run again on the same data. As Admin on
the desktop it also checks that the item labels and the location labels on the Reports page each remember their own search.
`t-shell` checks the frame every page shares (the layout): as Admin, Manager, Viewer and Staff every page
the role reaches opens without a script or console error, the page values the scripts read (APP_TZ, canManage, modules,
costCurrency) match the role and the stored settings on `/Inventory` and only APP_TZ is set on `/Public`, the language
switch comes back to the same address (from a page and from the user guide), the
theme is kept over a reload, the install window, the scan window and the item window open, `/?scan=1` opens the scan
window by itself, and there is no update link; `/UserGuide#phone-app` shows that section at the top, with no request to
another host nor to `/guide/`; Admin and Manager add and delete a client, and for
every role a sign-out with a wrong token gets 400 while the frame's token signs out. Signed out: the sign-in,
reset-password, public and offline pages open without errors, the forgot-password address leads to the sign-in page
while email is off, the sign-in and public pages set only APP_TZ, and at an address without a page the browser shows its
own error page. Last it switches the Reports module off on the Settings page: no page links to the reports,
and their page and files answer a script with an empty 404. Opened in the browser (#170), an address without a page shows
the page "not found" with the menu, in German and after the language switch in English, also through the service worker;
the Reports page says that its module is off and links to the modules. All of it is back when the module is on again. It
puts back the settings and items it changes.
`t-currency` checks that the valuation on the Reports page and on the Settings page shows the currency text exactly as
entered, in front of the amount in English and behind it in German; and the unit cost in the edit window, typed with a comma and with a point in a
browser set to English, and refused where it could mean two numbers (1.234, 1,234).
`t-settings` checks the scripts of the Settings page (`/js/settings-*.js`): every tab and module section
opens without a script error and loads only its own file; then the windows and questions whose values come in data
attributes (edit and suspend a user, categories and tags with their items, a number template), the windows of the locations
(add, rename, put two together after the warning, their items, delete), the switch of the public view, vendors,
webhook endpoints, and the tables of the safety data sheets, the valuation and the forecast. The screens of the modules:
the forms of the kits and of the forecast are saved, and 0 days are refused with the name of the field and
nothing saved; the way from the list of the modules over the screens of the number templates and of maintenance to their
tabs; at 390 px every tab and every module's screen without sideways scrolling, with buttons of 44 px that all show a text or an
icon, and the list of the tabs as a select (#199); the line of a module that is off; and in both languages the addresses of the project
under App Info, which nothing asks before a click, and the line at the foot of the pages (#392).
`t-settings-lists` checks what these scripts send and say when it does not work (#336): the window with the items of a category, a tag
and a location, a late answer in it, the pages of the lists, the colours, categories and tags added, renamed
and deleted, the public view and its code, the push test and its token, and the restart.
`t-settings-modules` does the same for Vendors, Public API, Webhooks, the safety data sheets, the valuation and the forecast (#336): each list
with rows, empty, not loaded and with rows again on the same page, what the requests to add, change, delete, rotate and test carry,
every refusal, that a window keeps nothing of the vendor before, also when the answer for that one comes late, and that a vendor cannot be saved while
its values are not in the form.
`t-update` installs updates from files in Settings > App Info (#103): who sees the form, files that are not taken, a package cut in the
middle and sent again, a second admin, a request or its answer that gets lost, a second tab, a computer that slept, the server away, and
every way it can end, in German on a phone too. `t-update.sh` builds the server with a throwaway key and puts it into a folder like
`/opt/itemlogistics` (`.data/update-<port>/root`); the part of root is played by the test, and nothing is installed. The real one is the
scenario `web-upload` ([docs/linux-tests.md](../../docs/linux-tests.md)).
`t-check` covers the check place (#9): a location becomes one in Settings, pieces go into check from the card and from the
list of the Terminal, every page says so, and they come back into stock by the button or by the scan of a shelf; a viewer may
do none of it.
`t-boxes` puts a location into another one in Settings (#23): what the window offers, the item in the box with its new shelf and
unchanged itself, the refusals of a circle, the question before a shelf with boxes is deleted, and the list and the window on a phone.
`t-box-scan` puts a box on a shelf with two scans and one tap (#23), in the scan window and on the Terminal, as Staff on a
phone: what is offered and when nothing is, the refusal of a card that is out of date, a double tap, a box in a box, labels
faster than the answers, the hint of "Scan several", a Viewer; and that the list and Take Inventory find what is in a box by its shelf.
`t-add-fields` checks the two fields of the windows "Add item" and "Edit item" with a script of their own (#336): the tags
(suggestions, keys, comma, pasted text, names with markup, what is saved) and the camera beside the SKU (on, off, a code read, a
camera that is refused, a photo).
`t-add-window` checks the rest of the window "Add item" on one page from one item to the next (#336): the fields of each kind, a
new category with its colour, the safety data looked up for it, what is refused, what is sent, the lists that cannot be loaded, and that
nothing of one item is left for the next, also not without the lists or by an answer that comes late.
`t-products` checks the products of the barcode lookup (#336): the choice from several, in the window "Add item" and for the short form
of the scan window, what is said without one, and the window "Product Metadata" with refresh, the question before a delete and its errors.
`t-inventory` checks the list of the Inventory page (#199): each chip leads to as many items as its number says, chips, orders and
the search in the desk field are an address that the back button and a reload keep, the arrow keys that show the item beside the list, Enter and the cursor after a window, a
search without a hit that offers a new item of that name, the columns that fit beside the item from 1920 down to 360 px, buttons of 44 px on a
phone, paper with every row and all ten columns, and a viewer without a button that changes something.
`t-guide` checks the user guide (#200): `/UserGuide#phone-app` shows that section at the top in both languages, the other language keeps the
section, also after the way up to its link, and leaves the app as it is, the contents mark what is in view, on a phone on its side too, the select of a phone, a scan while nothing has
the cursor, the buttons to copy and to print, the guide and one section as PDF, no sideways scrolling at 390, 820 and 1360 px, no word of a table broken
and a sign on a wide table that it scrolls, and the pictures: loaded, in the colours of the theme, light on paper. The PDFs
and a picture of each size are in `.data/out-<port>/`.
`t-today` checks the overview (#199, #197): a return with and without a note, a double click that books once, a row somebody else has
booked, a lost connection, the release from check, "Refill" and "Send Out" into the item's window, the arrow keys, a kit with two members
that is one row and comes back as a whole, 101 overdue rows of which 100 are listed and the link shows the rest, an item away for
maintenance that is not listed, the figures, a phone, and a Viewer without a button. A return and a release are undone by the row, by the
message and by the keyboard: once for a double click, with the note from before, also when the answer gets lost, and not after ten
minutes, which the row says; refused without an answer, both buttons work again.
`t-scan-card` checks the scan window for one item at a time (#336): the numbers, warnings, signs and picture on the card, the choice
from several, a new item for an unknown code, what each booking sends and what a refusal says, the camera, the photo over HTTP, and
the reload after the window is closed. A search without an answer is told, and closing the window by Esc turns the camera off.
`t-scan-window` checks "Scan several" in the scan window with a barcode scanner and a replaced barcode detector (#68): scans
typed into "Where to" while a customer number is still being looked up, scans whose first keys come slowly, names typed by
hand just before a scan, a sticker the detector reports in turns with the label, a carton's code, and the colours of the message.
`t-typed` checks what is typed and cannot be meant (#392): an empty, unreadable, zero or decimal quantity books nothing at any place that books by
a script, half a date keeps the one on file in the four windows that save one, and each number field has a name for a screen reader.
`t-terminal` goes through the Terminal itself (#336): matches while typing, a code with Enter, the card of each kind, handing out, bringing
back, using and adding stock, also when the server refuses, a kit with missing parts, the count when it comes back, the camera, "Next item",
and light and dark. What is booked is read from the database.
`t-role-buttons` presses, as Staff and as a Viewer, every button of the scan window, the Terminal, the view of an item, the clients,
the overview and the field at the top, and looks at every link there: none may lead to a route that refuses the role
(`tests/contract/routes.json`). What a button would book is held back. A button that is gone when it is its turn fails, and so does
a place where the buttons the test names were not reached. The same walk as an admin has to find in each place what Staff may not do. Then what both roles read in these places, the form of the own password, and the way of Staff to the Terminal, on a computer and on a phone.
`t-own-password` changes the password of a Staff account under "My Account" on a phone: the refusals, a form with no token or another
account's, the other device that is signed out, and the sign-in with the new password.
`t-look` checks what the look of the pages (#199) promises beyond the colours, in the light and in the dark theme: the ring
around the entries of the user menu, the row of a suspended user, the stock number that shows a booking also while the stock
is low, the stock bar, the states and the size of the buttons of the Terminal, the public page in a frame of another site, and no movement with `prefers-reduced-motion`. `t-frame` checks the frame (#199): for every role each link and entry on
the desk and on a phone, signing out from both, no sideways scrolling at 360 px in German and English, the skip link, Escape, a window that gets
narrow or wide while a menu is open, the menu at 899 and at 900 px, the end of a page and a message above the phone bar, a phone on its side
(also the side navigation, the notice of a new version, and the desk field between the rounded sides of a large phone), and paper.
`t-desk` checks the desk field (#199) with a barcode scanner, the keyboard, a mouse and a finger: who gets the keys (the field, an open
window, one that is closing, another field, a menu, a button), that an item opens in its window and the next scan changes it there, what a piece of one, a client, a location and an unknown code do, two items
with one code, a scanner that sends Enter twice, scans and searches whose first answer comes late (their order to the millisecond is in
`tests/scripts/desk-scan.test.mjs`), the hits by keyboard, what a Viewer sees, and that a phone does not
open its keyboard by itself.
`t-accent` checks the accent colour of an account: a choice shows at once and is kept only when saved, on every page with the icon of the
tab, on a second device, in the dark theme and at the Terminal; paper, other accounts and the sign-in page stay petrol.
`t-search` checks the full-text search (#237): several words in the desk field, on the Inventory page (its filter too), in the scan window and on the Terminal, a scanned code there, similar
words, the groups of closed checkouts and of the activity log, an entry of the log in the language of the page and found by its words in both, and that with the module off the search is the one of before.
`t-printrep-gh` prints the reports: a title and no navigation, and on
A4 upright no table wider than the sheet and no icon of the screen; and that the list of the reports gives way to a select
below 900 px, with every report as wide as a phone.
`t-audit` checks the audit history of the reports (#236): there from the start, not while its module is off and never for a Manager; "Check now"
in the settings with no fault, while a check is running and with a changed entry; a booking, a sign-in
with a wrong password and an export are in it; with 30,000 older entries each filter, the row for a change of many items, folded
lines, older and newer pages, the print with all the filter finds and the CSV file, both with the check value of the last entry at
their end, the tab "History" of an item with both values of a change and fifty entries at a time, which Staff and Viewer do not have,
and nothing wider than the page or an A4 sheet, in English and German, in the light and the dark theme.
`t-network` checks Settings > Network of an app as installed, without a reverse proxy in front: `t-network.sh` stops the
app that `suite.sh` started and starts it again on the same data with `NOPROXY=1`, in a network namespace of its own (see
below; where none can be made, as in the CI's container, on port 5051 of the machine, and it fails when something listens
there). With the automatic certificate on, the form for a certificate of one's own has no tick and saves nothing without a
file. It uploads and removes a certificate, and restarts the service (`SUPERVISED=1` of `app.sh`: the app believes that systemd
started it, and the test starts it again).
`t-certificates` checks Settings > Certificates in the same way (#103), with a certificate authority made by the test: "HTTPS is off."
at first; then the QR code, read from its picture, leads to `/ca.crt` on port 80, and what comes from there without a sign-in is
the certificate whose fingerprint the page shows; both files are saved from the page; the tab "Network" says what goes with
this certificate before it is replaced or removed; in English and German, in the light and the dark theme, and on a phone.
`t-cert-names` changes the names of the certificate there (#103), started in the same way on a server like that of `t-update`
(`update-root.sh` makes it for both): the choice, one more name, every reason of root for a refusal, a request or its answer that gets
lost, a root that does not begin; the certificate of an authority that waits, read from its code and fetched over plain HTTP; the notice on the
overview, for Admins only; the names without the one the page was opened with, where the browser really refuses the server
afterwards: the links are there before, the page asks no more, and the tab at the new address has the result; in English and German, in the light
and the dark theme, and on a phone. The certificates are real ones; the part of root is played by the test.
`t-brake` checks the sign-in brake on two accounts of its own: 5 wrong passwords, then the wait text
with its minutes (in English and German) and the right password refused too; another account from the same address and
a browser that signed in to the account before still sign in; the app log names the wait once, without the account.
With mail set up for a moment, after 5 reset requests for the account the next gets the forgot page's wait text in
both languages, while the browser that signed in before still gets the confirmation.
`t-label-sizes` checks the shared label sizes of the Barcode Sheet (#14): an Admin makes sizes and says which labels use
which, a Manager changes one while the Admin's window is open, a Viewer only chooses; the buttons with their numbers,
the search, the remembered choice, the labels of locations, a sign-in that ended while the window was open, and the
module Labels switched off meanwhile. Then the labels of serial numbers (#10): their button only while there is one, the search
and the filter by location, the link in the edit window of an item that ticks all its pieces, a number of 100 characters and
one with umlauts, each QR code read by the app's own scanner, and no link while Labels or Reports is off.
`t-modules-off` switches every module off (#49): the dashboard, the scan window with its form for a new item, the
inventory with the add, item and edit windows, the clients with the view, edit and add windows, the Terminal and every
tab of the settings open without a script error, each window shows its content and no message, no script asks for an
address of a module, no control of a module is there, and the Reports page is not there. With labels alone off, the
Barcode Sheet and the links to it are gone and the other reports stay. Controls are found by the function in their
`onclick`, `onchange` or `oninput`; one that a script binds with `addEventListener` is not seen. At the end the edit
window saves a kit without a change to what is in it, and a kit that is out comes back in the item window. The same tour
with every module on comes first and has to meet an address of each module but reports and labels, whose scripts are on
the Reports page only, and the audit history and the additional number, which are asked only with a click; a control that is there then and gone with the modules off must be one the test knows as a
module's. It puts back the switches.
`t-serial` enters serial numbers in the edit window (#10): ten with Enter only, with and without the question about the quantity; the
number of a product, answered by no scan; refused numbers, a corrected one, both ways to remove one, one that comes back; which of them
somebody has; saving over a question, over a number not entered yet and over a quantity somebody else changed. Then it takes the numbers
the whole way: lent, returned, moved, checked, lost and found at the desk, on the Terminal and on a phone in German, as Manager, Staff
and Viewer. Last it deletes a shelf where only single pieces are.
`t-serial-list` covers pieces with a serial number in "Scan several" (#10): the label of the item and serial numbers in one
list, out, back, into check and onto a shelf; a box with both labels counts once; a piece that may have been out before it
got its number asks where it was; a booking without an answer still knows its piece after a reload and "Discard". A number
that two items share is chosen on the Terminal, and there and in the scan window a camera with a replaced barcode detector
reads a box without a number and then one with both labels: two pieces.
`t-serial-card` covers one such piece (#10) on its card in the scan window and on the Terminal, and in the view of its item:
where it is, who has it and who had it; the one from Anna back with one scan and one tap, and undone, so that it can be somebody
else's; into check and out of it with the labels of the places; lost, found, and which piece was lost; handed out from the list of
the item, also while that list cannot be read; the label of an item whose pieces all have a number asks for it, also
from a camera with a replaced barcode detector, which goes on past the label it has read; a serial number in the mode "Name";
the label of a shelf with only single pieces; Staff, a Viewer, German, and a phone, where no keyboard opens.
`t-asset-number` covers the additional number of such a piece (#457): nothing of it while its module is off; switched on and named in
the settings; entered, refused, changed and cleared in the edit window, also with the window's own Save; scanned in the scan window, at
the desk, on the Terminal and in "Scan several", where a code can also be a SKU and a serial number: then all three are there to choose
from. Staff see it and cannot change it, it is there in German on a phone, and off and on again it is kept. The report "Serial numbers"
lists the pieces, filtered, printed and exported, and what was lost and written off has the number on the page and in the file.
`t-condition` covers the condition of such a piece (#455): nothing of it while the list in the settings is empty; set, changed and cleared on
the card, in the view and in the edit window, and by Staff on the Terminal, also when the piece is out; a scan while the choice is open
presses nothing in it. "Scan several", a location, the inventory's filter, the report "Serial numbers" and the lost list show it, a Viewer sees
it only, and renaming and deleting a condition changes nothing else about its pieces. Once in German on a phone, with the longest name.
`t-condition-place` covers the standard location of a condition (#455), from the settings to the report: the button on the card of the scan window and
of the Terminal and in the view of an item puts the piece there, from a shelf, from a person and out of check, pressed twice only once; another label
still works, what is not certain is asked in the list, a piece that was handed out since is refused, and a Viewer has no button. The overview has one line for what is in check where it belongs, with the way to
the report. The location is renamed, put together with another one and deleted. Once in German on a phone.
`t-write-off-direct` covers writing off what was never lost (#455): a free piece and one in check on their cards, some of the pieces in check in the view of
the item and on the Terminal, the question which piece it is, a double press, two devices at once, and a card that is old by then; what somebody has must
come back first. The report and its file say where it was and name nobody, the file of the checkouts has the check place, and Staff and Viewers have no
button. Once in German on a phone. What was lost is written off in `t-writeoff`.
`t-prepared` covers what is set aside in a prepared order (#454) wherever stock is shown; it writes the orders into the database. The
chip of the Inventory page, the view of an item and its edit window, the cards of the scan window and of the Terminal, "Scan several", the label of a location and the reports
say in which order it is and link to it, and nothing there books it; the other pieces of the item work as ever. Once in German on a phone.
`t-orders` covers the page of the prepared orders and its window (#454), used with a hand scanner: an order is made, for a client whose customer number is scanned too, filled by scans, with the question where a piece was,
handed over in part to a client who was typed and not saved, and finished; another one is cancelled. Two people at one order, a location made or renamed after the page was loaded, a booking whose answer is lost,
the day of the review where it is another day than in UTC, a Viewer, the module switched off while an order is open, the camera with two labels one
after the other, and once in German on a phone.
`t-orders-today` covers the prepared orders on the overview and in the window of a client (#454): nothing new with the module off, the group of the overdue ones with
the way to each, the chips that show one kind of what there is to do, chosen by the address and kept by a return, by one that fails and by one without an answer, the
line "Set aside", the orders of a client, a Viewer, and in German on a phone, light and dark.
`t-services` covers the contracts of the clients (#461), called what an admin chose for them: nothing with the module off, the menu alone while there is none, one added with a scanned
customer number and its days, changed by two people at once, one whose answer is lost, "Save" while a scanned number is looked up, one deleted and one that a checkout names, the
window of a client and the question before it is deleted, the list with its search and filter, a Manager, a Viewer and Staff, a name of 40 characters in the menu at 900 px, also
beside a kept client, and in German on a phone, upright and sideways.
`t-service-checkout` covers what a checkout belongs to of what is agreed with its client (#461): the choice in the item window, at a kit, in the scan window, "Scan several", on the Terminal
and at the hand over of a prepared order; it is gone with another client, stays for the one that is kept until that one is released by hand or after 10 minutes, and swallows no scan; a
list that goes out again after its entry has ended; "Assign entry", "Assign checkouts" and "Out under it"; Viewer, Staff and Manager; and in German on a phone, upright and sideways.
`t-service-report` covers what belongs to an entry (#461) in the report: no filter without an entry, the link "Show in the report" in the window of an entry (none without a checkout,
none for Staff, and one that ended 60 days ago is in the list), the filter chosen by hand, on paper, in the file and for the parts in a machine, and in German on a phone with the longest names.
`t-software` covers the software and the licences (#459): nothing leads there with the module off, software and a licence added, with a key of several lines that is shown, copied and changed and is
in no address, page or message, a scan that no field of the form but that of the key takes and that is looked up as a device in the window of an entry, two windows at once, a save whose answer is lost, the list with its search and filters, Manager, Staff and Viewer, and in
German on a phone, upright and sideways.
`t-software-lost` covers the licence keys (#459) while `licence.key` in the data folder is missing, another one or none: what "Show key", the form and Settings > Database say, another key that is entered, and the
right line back in the file; also in German on a phone. `openLicenceKey` and `sealLicenceKey` in `db.mjs` read and write a key as the app stores it.
`t-software-devices` covers what is on a device (#459): the tick of a category, without which nothing of it shows; the window of an entry, where a device is scanned, typed or chosen among several
and taken off, one with 501 devices and one that was changed meanwhile; another version for some devices or all; the same at a piece in the scan window and in the item window, also when the answer
is lost; the Terminal and a Viewer, who only read; and in German on a phone, with the camera.
`t-software-due` covers what is done about an end or a check (#459): the group on the overview with its chip, and "Due" on the page; a check that is reported there or in the window, once, also when
somebody else was faster or the answer is lost; a new end with a key that is scanned, refused while somebody else gave it another one, and once after a lost answer; no more reminder, for this end alone; a form
that was open meanwhile and takes none of it back; Staff and a Viewer; and in German on a phone.
`t-software-notify` covers the messages about software and licences and their report (#459), with an ntfy server, a webhook receiver and a mail server of its own: nothing of either while the module is off; the
switches at ntfy, at the mails, at a webhook and in My Account; one push, one mail and an event for each row on the next morning, which is made in the database, and none again on those after; the report with its
filter, pages, print and file; no key anywhere; a Viewer, Staff, and German on a phone.
`t-parts` covers parts in machines (#11), put in through the route while the module is off otherwise, so what is inside stays seen: the view of the part names its machine and that of the machine
its parts, also the part in a part; Staff take some out in the view, the scan window and the Terminal, each row its own record; a
piece in a machine is not handed out; the number of a client's machine opens its card, from the desk field too; a part and then a shelf
takes it out onto that shelf; the edit window; nothing of it before something is installed; a Viewer, German, and a phone in light and dark.
`t-parts-list` covers these parts in "Scan several" (#11), in the scan window and on the Terminal: a part comes out of its machine, one that
stays with a client only when chosen, with the pieces on the shelf as a choice beside it; the number of a client's machine is no row,
also when it is chosen among two. A booking into a machine that is kept on the device is sent again, discarded and scanned on; and a phone
and a computer in German, in light and dark.
`t-parts-install` covers "Install parts" (#11), in the scan window and on the Terminal in German on a phone: the button on the card of a
machine, on its row in the list and in the list of pieces of its item, and a number typed or scanned into "Where to"; three parts with
one confirmation, a client's machine, a machine in a machine and the circle that is refused, a machine on loan; no button for a Viewer,
on a lost piece and while a booking waits; and the module switched off with parts inside.
`t-parts-new` covers a machine without an entry (#11), as Staff in German on a phone, in the scan window and on the Terminal: the missing
number of a machine on the shelf, of one on loan and one that is the number of the product, with each question answered in the page; an
unknown number in "Where to" that becomes a client's machine, also of a new client, and is found by its next scan; one number at an own
piece and at a client; "Add machine" in the window of a client; and nothing of it for a Viewer and with the module off.
`t-scan-views` covers the scan views (#462), as Staff in the scan window and on the Terminal: nothing of them while their module is off;
the tiles, the bar and which view each way opens; Check Out with rows before the client, another client and each answer about them, what is
not in the list, the card over the list, a booking without an answer, also after the module went off, ten minutes without a scan; what holds a
view and what does not go along into the next one; and a phone in German with a camera, whose barcode detector is replaced.
`t-scan-views-more` covers them beside other ways to work, with Installed Parts and Contracts on: a client chosen by hand, what no longer fits
when it is scanned again, a full list, typing in the search field of the Terminal, "Install parts" and a contract before a change of view, the
scan window closed and opened again, also during a booking, each answer after ten minutes, and the keyboard of a phone.
`t-scan-views-in` covers Check In, in both places: its setting; no, one, several and many check places, also when they change or cannot be
read while the page is open; what a row gets and its own switch; a machine that comes back with its parts; what is on the shelf; a box with
two labels; what changed between the scan and the booking; a list without an answer; the keyboard alone; and a phone in German with a camera.
`t-scan-views-review` covers Review, in both places: what is in check by check place, one entry decided as good, partly good or not good, with a
machine and its parts; two people at once, a place that was deleted, a lost answer and a second press; what a scan does; a worklist that cannot be
read or is longer than what is shown; and a phone in German, light and dark, with a camera or taking photos.
`t-scan-views-parts` covers Parts, in both places: the device before and after its parts, "This is the device" and the question after a booking,
a box with two labels, a loop the server refuses, a client's machine, the question whether parts come back, the 10 minutes, "Install parts" on a
card; Take Out by a scan and from the list of a device, with a part of a part, a lost one, one that is gone meanwhile and an item that is
elsewhere as well; and a list without an answer.
`t-scan-views-sides` covers what that view offers with Installed Parts or Software off, with and without something still installed; the software on a
device, also when an answer is lost; how often a scan asks the server; and a phone in German with a camera. Both use `scan-parts-data.mjs`.
All six use `scan-view-pages.mjs`.
`t-seals` covers the seals on cases (#460), as Staff in the scan window and on the Terminal: nothing of them while their module is off; sealing,
"Check seal", "Open seal", "Wrong number" and "Seal is intact after all"; the question at a return with one, two and five check places and each
answer to it; a case that was opened while it was away; the label of a check place and of a shelf; and "Open seal" beside each refusal. The same in
the view of an item, and the question on the overview.
`t-seals-more` covers the rest: scans of a seal number, a hand scanner and a camera while the question is open, a double click, somebody who was
faster, a page opened before the module was on, also with "Scan several", a Viewer, the line in a Kit, the keyboard alone, and phones in German, light and dark.
`t-seals-ways` covers the other ways a case comes back: the button to the place of its condition, the label of a shelf and a list for a case that
was opened while it was away; "Open seal" beside the refusal of a part taken out by a label or by its number, and of "Mark Lost"; where a free case was;
the badges and the hint about an old number where pieces are chosen and in lists; the time after which an answer counts; and a return that somebody
else booked, or whose answer got lost.
`t-seals-labels` covers printed seals: "Next number" and "Print seal label", and the labels on the Barcode Sheet with their note, without a printer.
`t-seals-lists` covers the lists: intact or broken in each row of "Scan several", Check In, Take Out and Install, to each kind of target; the check
place for the broken ones; what was opened while it was away, a colleague who was faster; "Return, into check" and "Open seal" at a row; a list kept on
the device; the steps in Review with "Check seal"; the keyboard; and phones in German with a camera, light and dark. All five use `seal-pages.mjs`.
`t-parts-client` covers the machines in the window of a client (#11): the client's own and the filled ones on loan with their parts, one
changed, given to another client and deleted by a Manager, two forms at once, a machine that somebody else changed meanwhile, each
refusal with its reason, also that of deleting the client, a late
answer, a Viewer and Staff who only read, and the section in German on a phone and a computer, light and dark.
`t-parts-back` covers "Stays there" or "Comes back" (#11): an admin switches the question on in the settings of the module; Staff in German on
a phone, in the scan window and on the Terminal, are asked once for a whole list, only for a machine with a client, also when it was lent
while the list was open; "Expected back" on the card of a part, in its machine, in the report and in the window of the client; two groups
of one item in one machine told apart wherever a piece is chosen or gets its number; and the question switched off again.
`t-item-parts` opens a tool, a consumable and a kit in the item view (beside the list and as the window over another page) and the edit window with every module on, with every
module off, and with each of kits, sds, cost, maintenance, jobs and audit alone (#49): only the scripts and the tabs of the
modules that are on are there, no script fails, and nothing asks for a module that is off. Alone, each module does its
work in the windows once (a vendor that is only typed is asked for, and nothing is booked before); in every state an item and a kit are saved, and a kit that is out comes back. A Viewer sees the
three beside the list without a control.
`t-item-modules` does in them what `t-item-parts` and `t-kits` leave out: a kit with a part that is short, the count of what came back of it, a safety sheet found under a
name that PubChem suggests (the test plays PubChem), a vendor out of the list, and the next service while the schedule is typed.
`t-reports` counts kits that came back uncounted on the page of the reports, with a late answer and a refusal, and checks the sums of the valuation, the forecast
and the line that names the filters on paper.
`t-item-windows` checks the windows of an item: a file dropped into the import, the categories the add window offers, the delete
window from one item to the next, and that after
a booking and an edit the row in the list shows the new numbers without a reload.
`t-item-form` checks the fields of an item (#336): the edit window shows every value with the fields of its kind and sends each back, the
small form for a new category (colours, Cancel, Enter sends it once), the conversion that asks first, also while the answer for
another item is on its way, and says what stands in its way; in the view the tabs, the numbers of each kind, who has the item, the date
until which it is good, the messages, and the job number, which goes with its booking and never to the next item.
`t-client-windows` checks the windows of the Clients page one after the other on the same page (#336): a client with everything, its
details, links and checkouts by state, then one with nothing but a name, where nothing of the first may stay; the form filled and empty,
what it sends and what it says for every way the server can refuse; a refused delete and the question for the next client.
`t-available` does it for the list "Available to Checkout" of the overview: its pages, the filter, an item that is gone, an answer that
does not come or comes too late, the list read again, and with it the pages of the two other lists and `/?scan=1`.
`t-item-panel` checks the item beside the list of the inventory (#199, U6): a click and the arrow keys show it, a late answer of an item
passed on the way changes nothing, the address (also of an item on another page of the list) and the back button, "Show wide", an item
that is gone, the row after a booking and an edit without a reload (also when the edit window was closed before the answer), the list
after a delete, the question before typed text is lost, scans (an item, a client into the open form, a label, an unknown code, one into
a field of the panel, one while another item waits for "Discard"), what a client takes of a consumable, the widths from 1440 down to 360 px in
German with one scroll area on a phone, paper from a wide window, and a Viewer.
`t-item-view` is the item window over the other pages (#199): the late answer of an item opened before changes nothing in the window of
the next one, nor do the late costs, safety data and maintenance; its booking says so in a toast with its name while what
is typed for the open item stays; a double click books once, also when the answer is there before its second click (10 and
80 ms, the click 120 ms after the first, by the times the events carry), as does Enter pressed twice in the form of a kit, and the next booking waits only for the answer to
the one before; one pressed while another is on its way is not sent, which the window says, and what was typed for it stays;
a return is undone by its message, by keyboard too, also after the window was closed or another item was opened;
a whole checkout by keyboard; an Enter held back says so, in the count of a kit as well; the Enter of a scanner chooses a client and never books, in a field or on a button, also with a
slow scanner or a short code; the bar and its numbers; the full screen on a phone; what Staff may book and may not see.
`t-keys` checks the keys of the overview and of the inventory and the client who is kept (#199, U7): a whole booking without the mouse, with
the label of the next item right after it, F4 on a piece in check, a kit and a consumable, F2 and F4 on a row of the overview, F8 with a code and
with a name, a key held down, the keys that stay with the browser; the client over several items, a kit and the next page, set in the desk and
let go of in the scan window, a name typed by hand, 10 minutes without a scan, another account and signing out; the bar at the foot of the page, and
what Staff and a Viewer get. The rules of the client one by one are in `tests/scripts/kept-client.test.mjs`.

- `app.sh start <worktree> <port> [fresh]` / `app.sh stop <port>`: run one copy of the server (`server.mjs start`). Its
  data is in `.data/<port>`, its log and pid in `.data/log-<port>` and `.data/pid-<port>`, and `.data/wt-<port>` holds the
  worktree while it runs. It cannot reach out: HTTP goes to a dead proxy
  (`127.0.0.1:9`, where nothing listens). `stop` waits until the server and every process it started are gone. It builds
  nothing: it runs `ITEMLOGISTICS_NODE_EXE` (default `node` from `PATH`) with `ITEMLOGISTICS_NODE_SERVER` (default the bundle
  `server/dist/server.mjs`, else `server/src/main.ts`; relative paths count from the worktree). So before the first run:
  `cd server && npm ci && npm run build`, and `npm run build` again after a change in `server/`, as the bundle is
  preferred. The notification sender runs ten times as fast as in production (`ITEMLOGISTICS_NODE_NOTIFY_MS`,
  default 100 here, 1000 in production: a tick every 0.1 s, retries after 6 and 30 s), so that a test of a push or a
  webhook waits seconds; set it to 1000 to see the real times. How long one send may take is set apart from it
  (`ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS`, default 30000 here), as a computer that stands still for a second would
  otherwise have it sent twice.
- With `DB=postgres` (#50) the app of `app.sh` has a PostgreSQL database of its own for each port instead of the file, in the
  PostgreSQL that `tests/postgres/run.sh <command>` started for the run. `fresh` makes a new, empty one. A file `inventory-dev.db`
  in the data folder is read into it at the next start and is called `inventory-dev.db.loaded` from then on, so a seed can stay a
  SQLite file. A test looks into the database with `openDb` of `db.mjs`, whichever it is.
  `app.sh command <worktree> <port> audit check` runs a command of the server on it, and `copy`, `move` and `remove` take the
  database along with the folder.
- No browser reaches out either: `open()`, `launch()` and `launchPersistent()` in `lib.mjs` start Chromium and Firefox
  with the same dead proxy, which only loopback and the made-up names the tests map to `127.0.0.1` (`*.test`,
  `*.example`) bypass. So Chromium's own background requests (check-in, time, sign-in state) go nowhere, and Firefox
  does not fall back to a direct connection. Start every browser through them. Not covered: the WebKit of `t-pwab-ios`
  (in Docker with the host network) and the emulator's Chrome of `t-a17` and `t-pwab-android`, which uses the
  emulator's own network.
- `demo.sh <worktree> <port>`: fresh start, the test admin (`testadmin`, `Local-Test-Only-42!`, a local throwaway
  account), then `seed.py` (50 items, loans, kits, jobs, clients, locations).
- `lib.mjs`: `open(port, options)` gives a browser page signed in as the test admin; `launch()` a browser without a
  sign-in; `ok()`, `summary()`, `addUsers()`, `signIn()` (the sign-in form without a browser: the `inv_session` token),
  `out(port)`, `session(dbFile(port), token)` (the sign-in's row), `ageSession(dbFile(port), token, ms)` (moves its last
  renewal and expiry back, as if it had been made that long ago), `openMenu(page)` (the user menu, or the menu
  of the phone bar up to 899 px), `apiPost(page, url, data)` (`page.request.post` with
  the page's token), `settled(page, { except, text })` (waits until every `fetch` of the page is answered and dealt with, and
  returns what the element `text` shows then; the pages are watched with `open(port, { onContext: watchCalls })`), `until(f)`
  (asks until `f()` is true, at most `WAIT_MS`, a minute).
- `guide-pictures.sh <worktree> <port>` is no test: it makes the pictures of the user guide (`server/wwwroot/img/guide`: English and
  German, light and dark) and of the README (`docs/images`), and writes the versions of the first into
  `tests/contract/expected/assets.json`. It needs `pngquant` and `oxipng`. The pages and clicks are in `guide-pictures.mjs`, the German names of
  the demo data in `guide-names.mjs`. The app and the browser have the same day in every run (`guide-clock.mjs`), so a page
  that did not change gives the same file. A new picture: its steps there, its size in `PICTURE_SIZES` (`server/src/pages/assets.ts`) and
  `g.picture()` in both languages of the guide.
- `t-n7.mjs` runs the parts in `n7/` one after the other on one database.
- `t-apikeys.mjs` makes a Public API key under Settings and uses it on `/api/v1` after each step: shown once, rotated
  with 1 hour of grace (both keys work, and the stored grace ends an hour after the rotation), disabled (403), enabled,
  deleted (401). Its screenshots are taken after a reload, so they never show a key.
- `t-lookup.mjs` covers the barcode lookup, the product data list and the lookup switches through Node (the
  switches on the screens of their modules, the overview that links there, and Clear with either module off),
  and the safety data sheet in the item's Edit view: attached from the fake PubChem, a PubChem that hangs given
  up within the budget, a lookup that finds nothing, which leaves the sheet on the screen, then the saved sheet attached while offline.
  The product chosen in the add window is linked to the new item, and its details are there without a picture too. Of three lookups in a row whose first answers and
  second fails last, the product modal keeps the third's answer (the browser holds the first two calls).
  It stops the app and starts it again with `APP_HTTPS_PROXY` and `APP_CA_FILE` pointing at the fake upstream of the
  contract's phase L (`tests/contract/lib/upstream.mjs`, on `127.0.0.1`, answers from fixture files, a barcode source
  and PubChem made to hang), and closes that upstream near its end to check the offline answers (the product modal,
  the refresh and the safety data lookup). The hang checks take
  the budget's time where the upstream sees Node close the connection (10.5 s at most); the browser's time adds the
  write, which the other workers can stretch on a small runner, so it only has to stay below 12 s. Both upper limits
  leave out the time the computer stood still (`tests/contract/lib/steady-clock.mjs`); that the budget is not cut short
  is checked on the wall clock. The app is left pointing at a closed proxy; `suite.sh` starts a new one for the next
  test. It also turns the `sds` module on for a while, and at the end greps
  the server's output and log file for the barcodes and chemical names it looked up.
- `t-clients.mjs` covers the Clients page in Node: a client added, changed and deleted (its checkout keeps
  the name), the CSV import with commas or semicolons, German column names and one nobody knows, and its messages shown once, a name full of markup, the quick client
  of the Terminal, and what a Viewer and Staff see. Also the list by keyboard (#199), where the cursor goes when a window closes, a
  refused delete, a late answer for another client, a save that is slow or refused, the widths from 1440 to 360 px and paper. `t-client.mjs` covers customer numbers and the bookings for a client at the Terminal.
- `t-notify.mjs` covers pushes and webhooks through Node's queue with a receiver of its own on
  `127.0.0.1`: a checkout and a list of 20 give one push each, a consume below the minimum the low-stock push and two
  webhooks, two answers 500 a third attempt with the same `X-ItemLogistics-Delivery` key, a receiver that is down a
  target that is down and later the rows in order, `node server.mjs notify pause|resume`, Node killed during a send
  while a later change waits for its fan-out (written into the queue directly, as the kill has to come while the send
  is in flight; both sent once it runs again, as the test starts it with `app.sh`, the first with the same key), a restore
  that drops the backup's open delivery (`restore`) and sends nothing of it, the Test buttons of ntfy and webhooks on the Settings page, and pushes in German once the
  notifications are saved on a German page.
- `t-labels.mjs`, `t-labels2.mjs` and `t-labels-firefox.mjs` print the Barcode Sheet to PDF and read the codes back, the
  last one in Firefox and at 203 and 300 dpi (#14). They need `zbarimg`, `pdfinfo` and `pdftoppm`, and CI installs only
  Chromium, so they run by hand, before a change of `labels.js` or its print styles is merged. Playwright cannot print
  in Firefox, so `firefox-print.mjs` starts the same Firefox and drives it over Marionette, Firefox's own remote
  protocol: `openFirefox(port, token)` gives `go(path)`, `run(script)`, `pdf(file, page)` and `close()`.
- Shell tests: `t-setup.sh` (no second admin through the setup page), `t-local.sh` (the local API and
  `linux/system/reset-admin-password.sh`; it resets the admin password on the way and puts the test password back with the
  script), `t-mail.sh` (the reset page with each kind of host name; it turns mail on with a
  server nobody runs; `t-mail-page.mjs` checks the page for it, and the card "Email Delivery" with a mail server of its
  own, `relay.mjs`; `t-mail-notify.mjs` the card "Email notifications", its mails and My Account, about 80 seconds).
  Each takes the port and runs under `suite.sh`.
- `probes/`: probes, not tests. They print what the app does where the right behaviour is still open, and check
  nothing. Run them by hand: `node probes/<name>.mjs <port>` on a running demo (`demo.sh`). `late-release.mjs` holds
  the open question of #51 from `t-late2` (a quantity typed fast); a client let go of while a scan is on its way is
  decided and checked in `t-late2` (cases 8t, 8w, 8hw, 8lt, 8lw).

Some tests need more than `suite.sh` gives them; the first lines of each file say how to run it:

- `NOPROXY=1 ./suite.sh ../.. 5051 t-privacy` runs the app outside proxy mode, in a network namespace of its own (it
  listens on 5051 then).
- `t-a17.mjs` and `t-pwab-android.mjs` drive an Android emulator (helpers in `android/`, adb forwards on 7109 and 6740).
- `run-pwab-ios.sh` runs `t-pwab-ios.mjs` in the local Playwright Docker image (it never pulls one).
- `run-pwab-update.sh <worktree> <old source> <port>` runs `t-pwab-update.mjs` from the previous release across two versions of this
  change; the old source is a checkout of that release with `npm run build` done in its `server/`.
  `rv-regression-upd.mjs` checks a sign-in across the update of #56.
