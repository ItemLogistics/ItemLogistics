// The devices of an entry in its window on the page Software (#459): what it is on, with the way to the item. Admin, Manager and Staff also take it off
// there, put it on devices and give them another version.
//
// "Put on a device" takes one scan after the other, words somebody typed, and the camera. Each is looked up at once and booked in the order it came, with
// a request number of its own, so none is lost or booked twice; a sound and a line below the field say what became of it. What needs an answer has a line
// of its own and stays until it is answered or closed: which of several devices was meant, and a request the server did not answer, which is sent again
// with the same number. What was scanned is in no address and no message. software.js takes the keys of a scanner in this window.
(function () {
    const FIRST = 50, GROUP = 500;    // rows shown at once; devices one request gives another version (device-software.ts of the server)
    const part = (id: string) => document.getElementById(id)!;
    const el = part('softwareViewModal'), section = part('software-on'), list = part('software-on-list');
    const { say, hush, failed, read, show, changed, late } = softwareWindow;
    const input = document.getElementById('software-scan') as HTMLInputElement | null;    // only for who may put it on a device
    let entry: SoftwareFull | null = null, isAll = false;

    const nameOf = ({ item, serialNumber }: SoftwareDevice) => `${item}, S/N ${serialNumber}`;
    const placeOf = ({ place, holder }: SoftwareDevice) => holder ?? place ?? t('no location yet');
    /** The name and the version, as the server puts them together */
    const labelOf = ({ name, version }: SoftwareFull) => (version === null ? name : `${name} ${version}`);

    // ── What it is on ────────────────────────────────────────────────────
    const rowHtml = (device: SoftwareDevice) => `<div class="il-ord-row" data-unit="${device.unitId}"><span><button type="button" class="btn btn-link" data-item="${device.itemId}">${escHtml(nameOf(device))}</button>` +
        `<small>${escHtml(placeOf(device))}</small></span>${input ? `<button type="button" class="btn il-btn" data-take title="${escHtml(t('Take off'))}" aria-label="${escHtml(`${t('Take off')}: ${nameOf(device)}`)}"><i class="bi bi-x-lg" aria-hidden="true"></i><span>${escHtml(t('Take off'))}</span></button>` : ''}</div>`;
    function draw({ devices, kind }: SoftwareFull) {
        const shown = isAll ? devices : devices.slice(0, FIRST);
        list.innerHTML = (shown.map(rowHtml).join('') || `<p class="text-muted mb-0">${escHtml(t('On no device'))}</p>`) +
            (shown.length < devices.length ? `<button type="button" class="btn btn-link px-0" data-all>${escHtml(t('Show all {0}', devices.length))}</button>` : '');
        document.getElementById('software-version-open')?.classList.toggle('d-none', kind !== 'software' || !devices.length);
    }
    list.addEventListener('click', (e) => {
        const pressed = (e.target as Element).closest('button'), unit = Number(pressed?.closest<HTMLElement>('[data-unit]')?.dataset.unit);
        if (!pressed || !entry) return;
        if (pressed.dataset.all !== undefined) { isAll = true; draw(entry); list.querySelectorAll<HTMLElement>('[data-item]')[FIRST]?.focus(); }
        else if (pressed.dataset.item) {
            const { serialNumber } = entry.devices.find(({ unitId }) => unitId === unit)!;
            bootstrap.Modal.getOrCreateInstance(el).hide();
            void openItemModal(Number(pressed.dataset.item), { unit: { id: unit, serialNumber } });
        }
        else void takeOff(entry.id, unit, pressed);
    });
    const isHere = (id: number) => entry?.id === id && el.classList.contains('show');
    async function takeOff(softwareId: number, unitId: number, button: HTMLButtonElement) {
        button.disabled = true;
        hush('software-alert');
        try {
            await apiSend('/api/software/take', { unitId, softwareId });
            // A request for it without an answer was booked before this: sent again it would put nothing on it any more
            if (isHere(softwareId)) document.querySelectorAll(`#software-asked [data-again="${unitId}"]`).forEach((line) => { line.remove(); });
            await changed(softwareId);
        } catch (message) {
            button.disabled = false;
            if (isHere(softwareId)) say('software-alert', failed(message)); else late(failed(message));
        }
    }

    window.softwareDevices = {
        show(now) {
            if (now?.id !== entry?.id || !now) { isAll = false; clear(); }
            entry = now;
            section.classList.toggle('d-none', !now);
            if (now) draw(now);
        },
        scan(code) {
            if (!input || !entry) return false;
            input.value = '';    // its first keys may have come into it
            scanned(code, false);
            return true;
        },
        async settled() { for (let now: Promise<void> | null = null; now !== turn;) { now = turn; await now; } }
    };
    let turn: Promise<void> = Promise.resolve();
    let clear: () => void = () => { list.replaceChildren(); };
    let scanned: (code: string, isTyped: boolean) => void = () => {};
    if (!input) return;

    // ── One after the other ──────────────────────────────────────────────
    const said = part('software-said'), asked = part('software-asked');
    let waiting = 0;
    function next(work: () => Promise<void>) {
        waiting++;
        turn = turn.then(work).catch((why: unknown) => { bad(why); }).finally(() => { waiting--; });
    }
    function bad(message: unknown) {
        const box = document.createElement('div');
        scanFeedback?.play('bad');
        fillAlert(box, typeof message === 'string' ? message : noAnswer());
        box.className = 'il-err';
        said.replaceChildren(box);
    }

    // ── A line that needs an answer ──────────────────────────────────────
    function ask({ text, choices, rest = 0 }: SoftwareAsked): HTMLElement {
        const line = document.createElement('div'), why = document.createElement('div');
        scanFeedback?.play('bad');
        said.replaceChildren();
        line.className = 'il-note il-ord-ask';
        line.setAttribute('role', 'group');
        line.innerHTML = `<div class="il-ord-asks"><b>${escHtml(text)}</b><div class="il-picks">` +
            choices.map((choice, i) => `<button type="button" class="btn il-btn" data-choice="${i}">${escHtml(choice.text)}${choice.more ? ` <span class="il-pick-say">${escHtml(choice.more)}</span>` : ''}</button>`).join('') +
            `</div>${rest > 0 ? `<div class="il-soft-hint">${escHtml(t('… and {0} more', rest))}</div>` : ''}</div><button type="button" class="btn-close" aria-label="${escHtml(t('Close'))}"></button>`;
        why.className = 'il-err';
        line.querySelector('.btn-close')!.addEventListener('click', () => { line.remove(); });
        const buttons = line.querySelectorAll('button');
        for (const button of line.querySelectorAll<HTMLElement>('[data-choice]')) button.addEventListener('click', () => {
            for (const b of buttons) b.disabled = true;
            why.remove();
            next(async () => {
                // Why it was not booked stays with the question
                const message = await choices[Number(button.dataset.choice)]!.take();
                if (message === null) { line.remove(); return; }
                scanFeedback?.play('bad');
                fillAlert(why, message);
                line.firstElementChild!.append(why);
                for (const b of buttons) b.disabled = false;
            });
        });
        asked.append(line);
        line.scrollIntoView({ block: 'nearest' });
        return line;
    }

    // ── Put on ───────────────────────────────────────────────────────────
    /** null: it is on the device, or a line offers to send the request again; else why it is not */
    async function put(id: number, device: SoftwareDevice): Promise<string | null> {
        const body = { requestId: scanListCore!.newId(), unitId: device.unitId, softwareId: id };
        const send = async (): Promise<string | null> => {
            try { await apiSend('/api/software/put', body); } catch (message) { return failed(message); }
            if (isHere(id)) {
                scanFeedback?.play('ok');
                said.innerHTML = `<b>${escHtml(nameOf(device))}</b><span class="il-st il-st-ok"><i class="bi bi-check-circle" aria-hidden="true"></i>${escHtml(t('Saved.'))}</span>`;
            }
            await changed(id);
            return null;
        };
        const message = await send();
        if (message === null || !isHere(id) || message !== noAnswer() && message !== noConnection()) return message;
        ask({ text: `${nameOf(device)}: ${message}`, choices: [{ text: t('Try again'), take: send }] }).dataset.again = String(device.unitId);
        return null;
    }
    const choose = (id: number, { devices, more }: SoftwareFound) => ask({
        text: t('Which one?'), rest: more, choices: devices.map((device) => ({ text: nameOf(device), more: placeOf(device), take: () => put(id, device) }))
    });
    async function find(id: number, text: string, isTyped: boolean): Promise<SoftwareFound> {
        try { return await (await apiSend('/api/software/find', { softwareId: id, text, isTyped })).json() as SoftwareFound; }
        // Nothing was entered, so there is nothing to check
        catch (message) { throw message === noAnswer() ? noServer() : message; }
    }
    /** then: what the camera has to know about it: the device it was put on, or the question about it; false: nothing is asked about these */
    function look(code: string, isTyped: boolean, then?: { mayAsk(found: SoftwareFound): boolean; done(device: SoftwareDevice): void; asks(line: HTMLElement, found: SoftwareFound): void }) {
        const id = entry!.id, finding = find(id, code, isTyped);
        hush('software-alert');
        finding.catch(() => {});    // said when it is its turn
        next(async () => {
            let found: SoftwareFound;
            try { found = await finding; } catch (message) { if (isHere(id)) bad(message); else late(t('Not taken. Scan it again.')); return; }
            if (!isHere(id)) { late(t('Not taken. Scan it again.')); return; }
            if (then && !found.isExact && !then.mayAsk(found)) return;
            const [device] = found.devices;
            if (!device) { bad(found.why); return; }
            if (!found.isExact) { const line = choose(id, found); then?.asks(line, found); return; }
            const message = await put(id, device);
            if (message === null) then?.done(device); else if (isHere(id)) bad(`${nameOf(device)}: ${message}`); else late(`${nameOf(device)}: ${message}`);
        });
    }
    scanned = look;

    // ── The field ────────────────────────────────────────────────────────
    function enter() {
        const text = input!.value.trim();
        input!.value = '';
        if (text && entry) look(text, true);
    }
    input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        enter();
    });
    part('software-scan-go').addEventListener('click', () => { enter(); input.focus(); });
    // The keys of a scanner put the cursor here, without the keyboard of a phone; a tap into the field opens that
    input.addEventListener('pointerdown', () => { input.inputMode = 'text'; });
    input.addEventListener('blur', () => { input.inputMode = 'none'; });
    sendScansTo(input, () => !!entry && el.classList.contains('show') && document.querySelectorAll('.modal.show').length === 1);

    // ── The camera ───────────────────────────────────────────────────────
    const video = part('software-video') as HTMLVideoElement, photo = part('software-photo') as HTMLInputElement, toggle = part('software-camera');
    let reading: BarcodeReading | null = null;
    // A box can have the label of its item beside the sticker with its serial number: that number says which one is meant, so nothing is asked about the label
    let seen = new Map<string, SoftwareDevice>(), questions: SoftwareSeen[] = [];
    function seenCode(code: string, picture: string[] = [], near: string[] = []) {
        const beside = [...picture, ...near].filter((other) => other !== code);
        look(code, false, {
            mayAsk: ({ devices }) => !beside.some((other) => { const its = seen.get(other); return !!its && (!devices.length || devices.every(({ itemId }) => itemId === its.itemId)); }),
            done(device) {
                seen.set(code, device);
                for (const { line, units } of questions) if (units.includes(device.unitId)) line.remove();
            },
            asks(line, { devices }) { questions.push({ line, units: devices.map(({ unitId }) => unitId) }); }
        });
    }
    function cameraOn() {
        part('software-picture').classList.remove('d-none');
        toggle.setAttribute('aria-pressed', 'true');
        for (const name of ['title', 'aria-label']) toggle.setAttribute(name, t('Stop camera'));
        reading = BarcodeScanner.scanFromVideo(video, {
            continuous: true, onResult: seenCode,
            onError: (error) => { cameraOff(); bad(t('Camera unavailable: {0}', (error as Error).message || error)); }
        });
    }
    function cameraOff() {
        reading?.stop();
        reading = null;
        for (const track of (video.srcObject as MediaStream | null)?.getTracks() ?? []) track.stop();
        video.srcObject = null;
        seen = new Map();
        questions = [];
        part('software-picture').classList.add('d-none');
        toggle.setAttribute('aria-pressed', 'false');
        for (const name of ['title', 'aria-label']) toggle.setAttribute(name, window.isSecureContext ? t('Start Camera') : t('Open Camera'));
    }
    cameraOff();
    // On a phone the picture would stay below what can be seen; it has its height only now
    video.addEventListener('playing', () => { if (reading) part('software-scan').scrollIntoView({ block: 'start' }); });
    toggle.addEventListener('click', () => {
        scanFeedback?.wake();
        if (!window.isSecureContext) { photo.value = ''; photo.click(); }    // over HTTP a browser gives no camera, only a photo
        else if (reading) cameraOff(); else if (entry) cameraOn();
    });
    photo.addEventListener('change', async () => {
        const picture = photo.files![0], id = entry?.id;
        photo.value = '';
        if (!picture) return;
        said.innerHTML = `<span class="text-muted">${escHtml(t('Reading barcode…'))}</span>`;
        const code = await BarcodeScanner.scanFromImageFile(picture).catch(() => null);
        if (id === undefined || !isHere(id)) return;
        said.replaceChildren();
        if (code === null) bad(t('Could not read barcode - try again with the barcode clearly in frame.')); else look(code, false);
    });
    clear = () => {
        cameraOff();
        list.replaceChildren();
        said.replaceChildren();
        asked.replaceChildren();
        input.value = '';
    };
    el.addEventListener('hide.bs.modal', () => { cameraOff(); });
    window.addEventListener('beforeunload', (e) => {
        if (!waiting && !isMoving) return;
        e.preventDefault();
        e.returnValue = '';
    });

    // ── Another version ──────────────────────────────────────────────────
    const moveEl = part('softwareVersionModal'), version = part('software-new-version') as HTMLInputElement, units = part('software-version-units'), done = part('software-version-done');
    const go = part('software-version-go') as HTMLButtonElement;
    let moved: SoftwareFull | null = null, isMoving = false;
    // A request without an answer may have been carried out: the same one is sent again before anything else
    let unanswered: SoftwareMove | null = null, wanted: number[] = [], total = 0;
    const ticks = () => [...units.querySelectorAll<HTMLInputElement>('[data-tick]')];
    const chosen = () => ticks().filter((tick) => tick.checked).map((tick) => Number(tick.dataset.tick));
    function drawGo() {
        const count = chosen().length, all = units.querySelector<HTMLInputElement>('#software-tick-all');
        go.textContent = unanswered ? t('Try again') : tn(count, 'Apply to {0} device', 'Apply to {0} devices');
        go.disabled = isMoving || count === 0 && !unanswered;
        for (const it of [version, ...units.querySelectorAll('input')]) it.disabled = isMoving || !!unanswered;
        if (all) { all.checked = count === ticks().length; all.indeterminate = count > 0 && !all.checked; }
    }
    /** without: those that are not ticked */
    function drawUnits({ devices }: SoftwareFull, without: ReadonlySet<number> = new Set()) {
        const row = (id: string, is: string, text: string, more: string) => `<label class="il-ord-row" for="${id}"><span><b>${escHtml(text)}</b>${more && `<small>${escHtml(more)}</small>`}</span><span class="il-ord-end"><input type="checkbox" class="form-check-input" id="${id}"${is}></span></label>`;
        units.innerHTML = (devices.length > 1 ? row('software-tick-all', '', t('All'), '') : '') +
            devices.map((device) => row(`software-tick-${device.unitId}`, ` data-tick="${device.unitId}"${without.has(device.unitId) ? '' : ' checked'}`, nameOf(device), placeOf(device))).join('');
        drawGo();
    }
    units.addEventListener('change', (e) => {
        const tick = e.target as HTMLInputElement;
        if (tick.id === 'software-tick-all') for (const one of ticks()) one.checked = tick.checked;
        drawGo();
    });
    part('software-version-open').addEventListener('click', () => {
        if (!entry) return;
        moved = entry;
        unanswered = null;
        hasTaken = false;
        part('software-version-title').textContent = t('{0}: {1}', t('Change version'), labelOf(entry));
        version.value = done.textContent = '';
        version.placeholder = entry.version ?? '';
        hush('software-version-alert');
        drawUnits(entry);
        bootstrap.Modal.getOrCreateInstance(el).hide();
        bootstrap.Modal.getOrCreateInstance(moveEl).show();
    });
    moveEl.addEventListener('shown.bs.modal', () => { version.focus(); });
    moveEl.addEventListener('hide.bs.modal', (e) => { if (isMoving) e.preventDefault(); });

    /** Sends the devices in groups, each with a request number of its own, and gives the entry they have then. */
    async function move(from: SoftwareFull): Promise<SoftwareMoved> {
        let answer: SoftwareMoved | null = null;
        while (unanswered || wanted.length) {
            unanswered ??= { requestId: scanListCore!.newId(), softwareId: from.id, from: labelOf(from), version: version.value.trim(), units: wanted.slice(0, GROUP).map((unitId) => ({ unitId })) };
            try { answer = await (await apiSend('/api/software/version', unanswered)).json() as SoftwareMoved; } catch (message) {
                if (message !== noAnswer() && message !== noConnection()) unanswered = null;
                throw message;
            }
            const sent = new Set(unanswered.units.map(({ unitId }) => unitId));
            unanswered = null;
            wanted = wanted.filter((unit) => !sent.has(unit));
            hasTaken ||= answer.tookCheck;
            if (total > GROUP) done.textContent = t('{0} of {1} devices done', total - wanted.length, total);
        }
        return answer!;
    }
    let hasTaken = false;    // the first group brought the check to the new version, the others find it there
    async function apply() {
        if (isMoving || !moved) return;
        const from = moved;
        hush('software-version-alert');
        if (!version.value.trim()) { say('software-version-alert', t('Enter the new version.'), version); return; }
        if (!unanswered) { wanted = chosen(); total = wanted.length; done.textContent = ''; }
        isMoving = true;
        drawGo();
        try {
            const { id } = await move(from);
            isMoving = false;
            void changed(from.id);
            moved = null;
            bootstrap.Modal.getOrCreateInstance(moveEl).hide();
            await show(id);
            if (hasTaken) say('software-alert', t('The repeated check was taken over.'), undefined, 'success');
        } catch (message) {
            isMoving = false;
            if (wanted.length < total) void changed(from.id);
            say('software-version-alert', failed(message));
            // Refused: somebody changed the entry or its devices meanwhile, so it is read again and shows what is left
            if (!unanswered) await readAgain(from);
            drawGo();
            if (document.activeElement === document.body) go.focus();    // lost while it was off; Escape closes the window again
        }
    }
    async function readAgain(from: SoftwareFull) {
        try {
            const now = await read(from.id), left = new Set(wanted);
            if (moved !== from) return;
            moved = now;
            part('software-version-title').textContent = t('{0}: {1}', t('Change version'), labelOf(now));
            drawUnits(now, new Set(now.devices.map(({ unitId }) => unitId).filter((unit) => !left.has(unit))));
        } catch { /* the message says why it was refused */ }
    }
    go.addEventListener('click', () => { void apply(); });
    version.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing || go.disabled) return;
        e.preventDefault();
        void apply();
    });
}());
