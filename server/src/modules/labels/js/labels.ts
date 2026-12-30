// Barcode Sheet: draws the codes and prints them as a list, as labels on A4 or on a label printer.
// All sizes are in millimetres.
const LABEL_MIN = 15, LABEL_MAX = 200;
const A4 = { width: 210, height: 297, margin: 8 };
const MIN_BAR = 0.25, MIN_SQUARE = 0.4;
const BAR_QUIET = 10, QR_QUIET = 4;
// The list has four columns on A4. Its codes get this much room.
const LIST = { width: 40, qr: 28, minBar: 0.2 };
// One dot of a label printer, by its resolution (8 dots per mm are sold as 203 dpi)
const DOTS: Readonly<Record<LabelDpi, number>> = { 203: 0.125, 300: 25.4 / 300 };

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

// The bars as a row of 0 and 1, or null when a barcode cannot hold the text.
function barcodeBars(text: string): string | null {
    if (!/^[\x20-\x7e]+$/.test(text)) return null;
    const result: JsBarcodeBars = {};
    JsBarcode(result, text, { format: 'CODE128' });
    return result.encodings!.map(part => part.data).join('');
}

function qrSquares(text: string): QrCodeSquares | null {
    try {
        const { size, data } = QRCode!.create(text, { errorCorrectionLevel: 'M' }).modules;
        return { size, data };
    } catch { return null; } // longer than a QR code can hold
}

// The widest bar or square that fits. Whole dots of the label printer stay sharp.
function moduleSize(room: number, count: number, smallest: number, largest: number, dpi: LabelDpi = 203): number {
    const size = Math.min(largest, room / count);
    if (size < smallest) return 0;
    const dots = Math.floor(size / DOTS[dpi] + 1e-6) * DOTS[dpi];
    return dots >= smallest ? dots : size;
}

// Where everything goes on one label. Without module the code does not fit and only the text is printed.
// The code is more important than the text, so a small label goes without the place, then without the name.
// The smallest ones hold nothing but a QR code.
function labelLayout(item: LabelItem, size: LabelSize, code: LabelCode, dpi?: LabelDpi): LabelLayout {
    const drawing = code === 'qr' ? qrSquares(item.code) : barcodeBars(item.code);
    const places = item.place && size.height >= 22 ? [true, false] : [false];
    const layouts = [...places.map(place => ({ name: true, place, letters: true })), { name: false, place: false, letters: true },
        ...(code === 'qr' ? [{ name: false, place: false, letters: false }] : [])]
        .map(texts => arrangeLabel(drawing, size, code, texts, dpi));
    return layouts.find(layout => layout.module > 0) || layouts[0]!;
}

function arrangeLabel(drawing: QrCodeSquares | string | null, size: LabelSize, code: LabelCode, texts: LabelTexts, dpi?: LabelDpi): LabelLayout {
    const pad  = texts.letters ? clamp(size.height * 0.06, 1, 3) : 0;
    const font = clamp(size.height * 0.12, 2, 4.5);
    const line = font * 1.2;
    const textHeight = (Number(texts.letters) + Number(texts.name) + Number(texts.place)) * line;
    const layout: LabelLayout = { ...texts, pad, font, beside: false, module: 0, nameLines: 1 };

    if (code === 'qr') {
        layout.squares = drawing as QrCodeSquares | null;
        layout.beside = size.width >= size.height * 1.5;
        const room = layout.beside ? Math.min(size.height, size.width * 0.6) : Math.min(size.width, size.height - textHeight - 2 * pad);
        if (drawing) layout.module = moduleSize(room, (drawing as QrCodeSquares).size + 2 * QR_QUIET, MIN_SQUARE, 2, dpi);
        const used = layout.beside || !drawing ? 0 : ((drawing as QrCodeSquares).size + 2 * QR_QUIET) * layout.module;
        layout.nameLines = clamp(1 + Math.floor((size.height - 2 * pad - textHeight - used) / line), 1, 4);
    } else {
        layout.bars = drawing as string | null;
        layout.barHeight = Math.min(30, size.height - textHeight - 2 * pad - 1);
        if (drawing && layout.barHeight >= 5) layout.module = moduleSize(size.width, (drawing as string).length + 2 * BAR_QUIET, MIN_BAR, 0.5, dpi);
    }
    return layout;
}

// How many labels fit on one A4 page
function a4Grid(size: LabelSize): { columns: number; rows: number } {
    const fit = (paper: number, label: number) => Math.floor((paper - 2 * A4.margin - 0.5) / label);
    return { columns: fit(A4.width, size.width), rows: fit(A4.height, size.height) };
}

function sizeLimit(paper: string): LabelSize {
    return { width: paper === 'a4' ? A4.width - 2 * A4.margin - 1 : LABEL_MAX, height: LABEL_MAX };
}

// Only numbers go in here
function svgElement(attributes: string, content: string): SVGSVGElement {
    const box = document.createElement('div');
    box.innerHTML = `<svg ${attributes} aria-hidden="true">${content}</svg>`;
    return box.firstChild as SVGSVGElement;
}

function codeSvg(columns: number, rows: number, path: string, width: number, height: number): SVGSVGElement {
    const svg = svgElement(`viewBox="0 0 ${columns} ${rows}" preserveAspectRatio="none" shape-rendering="crispEdges"`, `<path d="${path}"/>`);
    svg.style.width = width + 'mm';
    svg.style.height = height + 'mm';
    return svg;
}

function barsSvg(bars: string, module: number, height: number): SVGSVGElement {
    let path = '';
    for (const bar of bars.matchAll(/1+/g)) path += `M${bar.index} 0h${bar[0].length}v1h-${bar[0].length}z`;
    return codeSvg(bars.length, 1, path, bars.length * module, height);
}

function qrSvg({ size, data }: QrCodeSquares, module: number): SVGSVGElement {
    let path = '';
    for (let row = 0; row < size; row++)
        for (let column = 0; column < size; column++)
            if (data[row * size + column]) path += `M${column + QR_QUIET} ${row + QR_QUIET}h1v1h-1z`;
    const all = size + 2 * QR_QUIET;
    return codeSvg(all, all, path, all * module, all * module);
}

// The width of a text in em. Measured, as capitals need much more room than small letters.
const widths = new Map<string, number>();
let pen: CanvasRenderingContext2D | null = null;
function textWidth(text: string, weight: 400 | 700): number {
    const key = weight + text;
    let width = widths.get(key);
    if (width === undefined) {
        pen ??= document.createElement('canvas').getContext('2d')!;
        pen.font = `${weight} 100px ${getComputedStyle(document.documentElement).getPropertyValue('--bs-font-sans-serif')}`;
        widths.set(key, width = pen.measureText(text).width / 100);
    }
    return width;
}

// How many lines of this width (in em) a text takes at most. A word longer than a line is broken anywhere.
function lineCount(text: string, room: number, weight: 400 | 700, width: TextWidth): number {
    let lines = 0, left = 0;
    for (const word of text.trim().split(/[ \t\r\n]+/)) {
        const wide = width(word, weight), space = width(' ', weight);
        if (lines > 0 && space + wide <= left) { left -= space + wide; continue; }
        const own = wide <= room ? 1 : Math.ceil(wide / Math.max(1, room - 1));
        lines += own;
        left = own === 1 ? room - wide : 0;
    }
    return lines;
}

// The texts of a seal label (#460). The serial number, which alone tells equal cases apart, stands first, and it and the note are whole: both
// get smaller, and below READABLE the bars get lower before the texts get smaller still. The name of the item has what is left.
// serial: one word, "S/N" included; height: the room of the lines; spare: what the bars can give; saved: what they do give
const READABLE = 2, SMALLEST = 1.6, LOWEST_BARS = 5;
function sealTexts(serial: string, note: string, { room, height, spare, font }: { room: number; height: number; spare: number; font: number }, width: TextWidth = textWidth): SealTexts {
    // 3 % less, as paper and screen do not round alike; the dots are those of a name cut off behind the number
    const at = (size: number) => ({ serial: lineCount(`${serial}…`, room * 0.97 / size, 700, width), note: note ? lineCount(note, room * 0.97 / size, 400, width) : 0 });
    const texts = (size: number, needs: { serial: number; note: number }, most: number): SealTexts => {
        const line = size * 1.2, saved = Math.max(0, (needs.serial + needs.note) * line - height);
        return { font: size, noteLines: needs.note, nameLines: clamp(Math.floor((Math.min(height + saved, most) - needs.note * line) / line + 1e-6), needs.serial, Math.max(4, needs.serial)), saved };
    };
    const readable = Math.min(READABLE, font);
    for (const [from, to, most] of [[font, readable, height], [readable, SMALLEST, height + spare]] as const)
        for (let size = from; size >= to - 1e-6; size -= 0.1) {
            const needs = at(size);
            if ((needs.serial + needs.note) * size * 1.2 <= most + 1e-6) return texts(size, needs, most);
        }
    // Too much for this label: the number first, then the beginning of the note
    const needs = at(SMALLEST), lines = Math.max(1, Math.floor((height + spare) / (SMALLEST * 1.2)));
    const own = clamp(needs.serial, 1, Math.max(1, lines - Math.min(1, needs.note)));
    return texts(SMALLEST, { serial: own, note: Math.min(needs.note, lines - own) }, height + spare);
}

// The room that a label has for the lines of the name and the note, and what its bars can give of theirs
function sealRoom(layout: LabelLayout, size: LabelSize): { height: number; spare: number } {
    const line = layout.font * 1.2;
    if (layout.barHeight === undefined) return { height: (layout.nameLines + Number(layout.place)) * line, spare: 0 };
    return { height: size.height - 2 * layout.pad - 1 - line - layout.barHeight, spare: layout.module ? Math.max(0, layout.barHeight - LOWEST_BARS) : layout.barHeight };
}

function buildLabel(item: LabelItem, size: LabelSize, code: LabelCode, dpi: LabelDpi): { label: HTMLElement; fits: boolean } {
    const layout = labelLayout(item, size, code, dpi);
    const part = (className: string, text: string, font?: number, tag = 'div') => {
        const element = document.createElement(tag);
        element.className = className;
        element.textContent = text;
        if (font) element.style.fontSize = font + 'mm';
        return element;
    };
    const label = part('print-label' + (layout.beside ? ' beside' : ''), '');
    label.style.cssText = `width:${size.width}mm;height:${size.height}mm;padding:${layout.pad}mm;font-size:${layout.font}mm`;

    // The code in letters is never cut off, so a long one gets smaller
    const qrWidth = layout.beside && layout.module ? (layout.squares!.size + 2 * QR_QUIET) * layout.module : 0;
    const room = size.width - 2 * layout.pad - qrWidth;
    const letters = part('print-label-code', item.code, clamp(room / (item.code.length * 0.62), 1.6, layout.font));
    const serial = item.serial === undefined || !layout.name ? null : part('', `S/N ${item.serial}`.replace(/\s/g, '\u00a0'), undefined, 'span');
    const seal = serial && sealTexts(serial.textContent!, layout.place ? item.place : '', { room, font: layout.font, ...sealRoom(layout, size) });
    const name = part('print-label-name', seal ? ` · ${item.name}` : item.name, seal?.font), place = part('print-label-place', item.place, seal?.font);
    name.style.webkitLineClamp = String(seal?.nameLines ?? layout.nameLines);
    if (serial && seal) {
        serial.style.wordBreak = 'break-all'; // when it is longer than a line, so that each line is full
        name.prepend(serial);
        place.style.cssText += `;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${seal.noteLines};white-space:normal;overflow-wrap:anywhere`;
        if (layout.barHeight) layout.barHeight -= seal.saved;
    }
    const texts = [...(layout.name ? [name] : []), ...(layout.place ? [place] : [])];
    const below = layout.letters ? [letters] : [];

    let drawing: SVGSVGElement[] = [];
    if (layout.module) drawing = [code === 'qr' ? qrSvg(layout.squares!, layout.module) : barsSvg(layout.bars!, layout.module, layout.barHeight!)];

    if (layout.beside) {
        const column = part('print-label-text', '');
        column.append(...texts, ...below);
        label.append(...drawing, column);
    } else {
        label.append(...texts, ...drawing, ...below);
    }
    return { label, fits: layout.module > 0 };
}

// The picture on a card of the list, or null when the code does not fit
function listPicture(text: string, code: string): SVGSVGElement | null {
    if (code === 'qr') {
        const squares = qrSquares(text);
        const module = squares && moduleSize(LIST.qr, squares.size + 2 * QR_QUIET, MIN_SQUARE, 1);
        return module ? qrSvg(squares, module) : null;
    }
    const bars = barcodeBars(text);
    if (!bars || LIST.width / (bars.length + 9) < LIST.minBar) return null;
    const svg = svgElement('', '');
    JsBarcode(svg, text, { format: 'CODE128', displayValue: false, width: 1.8, height: 50, margin: 4, marginLeft: 8, marginRight: 8 });
    return svg;
}

// How many of the labels (the cards the search shows) belong to each size, in the order of the sizes; the rest have none.
function labelGroups(names: string[], labels: { size?: string }[]): { groups: LabelGroup[]; rest: number } {
    const groups = names.map(name => ({ name, count: labels.filter(label => label.size === name).length })).filter(group => group.count);
    return { groups, rest: labels.length - groups.reduce((sum, group) => sum + group.count, 0) };
}

// The sheet itself: its settings, the cards with their codes, and what is printed
function startLabelSheet(): void {
    const grid = document.getElementById('barcode-grid')!;
    if (!grid) return;

    const $ = <Field extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as Field;
    const paper = $<HTMLSelectElement>('label-paper'), code = $<HTMLSelectElement>('label-code'), width = $<HTMLInputElement>('label-width'), height = $<HTMLInputElement>('label-height');
    // The shared sizes and the line with the number of labels of each; both missing while none is saved
    const format = $<HTMLSelectElement>('label-format') as HTMLSelectElement | null, groupsBox = $('label-groups') as HTMLElement | null;
    // The resolution, only for a label printer
    const dpiBox = document.createElement('div');
    const dpiLabel = dpiBox.appendChild(document.createElement('label')), dpi = dpiBox.appendChild(document.createElement('select'));
    dpiLabel.htmlFor = dpi.id = 'label-dpi';
    dpiLabel.textContent = t('Printer resolution');
    dpi.className = 'form-select';
    dpi.autocomplete = 'off';
    for (const value of Object.keys(DOTS)) dpi.add(new Option(value + ' dpi', value));
    height.parentElement!.after(dpiBox);
    const cards = Array.from(grid.querySelectorAll<HTMLElement>('.barcode-card'));
    const item  = (card: HTMLElement): LabelItem => ({ name: card.dataset.item ?? card.dataset.name!, place: card.dataset.location!, code: card.dataset.skuVal!, serial: card.dataset.serial });
    const ticked = () => cards.filter(card => card.classList.contains('ticked'));
    // Ticked items are printed even when the search hides them. Nothing ticked prints what the search shows.
    const shown  = () => cards.filter(card => card.style.display !== 'none');
    const chosen = () => ticked().length ? ticked() : shown();
    const storeKey = 'label-print';

    const pageStyle = document.head.appendChild(document.createElement('style'));
    const printArea = document.body.appendChild(document.createElement('div'));
    printArea.id = 'label-print';
    let size: LabelSize = { width: 62, height: 29 }, sizeFits = true, remembered = '';

    try {
        const saved = JSON.parse(localStorage.getItem(storeKey)!) as LabelChoices | null || {};
        if (['list', 'a4', 'printer'].includes(saved.paper!)) paper.value = saved.paper!;
        if (['barcode', 'qr'].includes(saved.code!)) code.value = saved.code!;
        if (Object.keys(DOTS).includes(saved.dpi!)) dpi.value = saved.dpi!;
        if (typeof saved.format === 'string') remembered = saved.format;
        if (saved.width && saved.height) size = { width: +saved.width, height: +saved.height };
    } catch { /* nothing saved or not allowed */ }
    width.value = String(size.width);
    height.value = String(size.height);

    // A shared size fills both fields. "Own size" leaves them as they are.
    function takeFormat() {
        const { width: wide, height: high } = format!.selectedOptions[0]!.dataset;
        if (format!.value) [width.value, height.value] = [wide!, high!];
    }
    if (format && Array.from(format.options).some(option => option.value === remembered)) {
        format.value = remembered;
        takeFormat();
    }

    // One button per shared size, made once, so that a click keeps the keyboard focus
    const groupButtons = !format || !groupsBox ? [] : Array.from(format.options).filter(option => option.value).map(option => {
        const button = groupsBox.appendChild(document.createElement('button'));
        button.type = 'button';
        button.className = 'il-chip';
        button.addEventListener('click', () => {
            const visible = new Set(shown());
            cards.forEach(card => tick(card, visible.has(card) && card.dataset.size === option.value));
            format.value = option.value;
            takeFormat();
            apply();
            showTicked();
        });
        return { name: option.value, text: option.text, button };
    });
    const groupRest = groupsBox?.appendChild(document.createElement('span'));
    if (groupRest) groupRest.className = 'text-muted small';

    // The numbers count what the search shows, ticked or not. A size is marked while exactly its labels are ticked.
    function showGroups() {
        if (!groupButtons.length) return;
        const visible = shown(), picked = ticked();
        const { groups, rest } = labelGroups(groupButtons.map(group => group.name), visible.map(card => card.dataset));
        for (const { name, text, button } of groupButtons) {
            const count = groups.find(group => group.name === name)?.count ?? 0;
            const active = sizeFits && count > 0 && format!.value === name && picked.length === count
                && picked.every(card => card.dataset.size === name && card.style.display !== 'none');
            button.textContent = text + ': ' + count;
            button.classList.toggle('d-none', count === 0);
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
        }
        groupRest!.textContent = rest > 0 ? t('Without a size: {0}', rest) : '';
        groupsBox!.classList.toggle('d-none', paper.value === 'list' || groups.length === 0);
    }

    function readSize() {
        const limit = sizeLimit(paper.value);
        const valid = (input: HTMLInputElement, high: number) => {
            const ok = input.value !== '' && +input.value >= LABEL_MIN && +input.value <= high;
            input.classList.toggle('is-invalid', !ok);
            return ok;
        };
        const ok = [valid(width, limit.width), valid(height, limit.height)].every(Boolean);
        $('label-size-error').classList.toggle('d-none', ok);
        $('label-size-error').textContent = ok ? ''
            : t('The width must be {0} to {1} mm and the height {0} to {2} mm.', LABEL_MIN, limit.width, limit.height);
        if (ok) size = { width: +width.value, height: +height.value };
        return ok;
    }

    // Draws the cards again. False when the size is wrong, then nothing can be printed.
    function draw() {
        const labels = paper.value !== 'list';
        document.querySelectorAll('.label-size').forEach(box => box.classList.toggle('d-none', !labels));
        dpiBox.classList.toggle('d-none', paper.value !== 'printer');
        const valid = sizeFits = !labels || readSize();
        showGroups();
        $<HTMLButtonElement>('print-report').disabled = !valid;
        if (!valid) return false;
        if (!labels) $('label-size-error').classList.add('d-none');

        grid.classList.toggle('as-labels', labels);
        document.body.classList.toggle('print-labels', labels);
        pageStyle.textContent = !labels ? ''
            : paper.value === 'a4' ? `@page { size: A4; margin: ${A4.margin}mm; }`
            : `@page { size: ${size.width}mm ${size.height}mm; margin: 0; }`;

        for (const card of cards) {
            const picture = card.querySelector('.barcode-picture')!;
            let fits;
            if (labels) {
                const built = buildLabel(item(card), size, code.value as LabelCode, paper.value === 'printer' ? +dpi.value as LabelDpi : 203);
                picture.replaceChildren(built.label);
                fits = built.fits;
            } else {
                const svg = listPicture(card.dataset.skuVal!, code.value);
                svg?.classList.add('barcode-svg');
                picture.replaceChildren(...(svg ? [svg] : []));
                fits = Boolean(svg);
            }
            card.querySelector('.barcode-missing')!.classList.toggle('d-none', fits);
        }
        showMissing();
        return true;
    }

    function showMissing() {
        const missing = chosen().filter(card => !card.querySelector('.barcode-missing')!.classList.contains('d-none')).length;
        $('label-missing').classList.toggle('d-none', missing === 0);
        $('label-missing-text').textContent = code.value === 'qr'
            ? tn(missing, '{0} code is too long for this size and is printed as text only.', '{0} codes are too long for this size and are printed as text only.')
            : tn(missing, '{0} code does not fit as a barcode and is printed as text only.', '{0} codes do not fit as a barcode and are printed as text only.');
        $('label-use-qr').classList.toggle('d-none', code.value === 'qr');
    }

    let wait = 0;
    function apply() {
        clearTimeout(wait);
        wait = 0;
        // Only what could be drawn is remembered, or the next visit would start with an error
        if (!draw()) return;
        try { localStorage.setItem(storeKey, JSON.stringify({ paper: paper.value, code: code.value, dpi: dpi.value, format: format?.value, ...size })); } catch { /* private window */ }
    }

    function showTicked() {
        const count = ticked().length;
        grid.classList.toggle('has-ticked', count > 0);
        $('label-ticked').classList.toggle('d-none', count === 0);
        $('label-ticked-text').textContent = t('{0} selected', count);
        showMissing();
        showGroups();
    }

    function tick(card: HTMLElement, on: boolean): void {
        card.classList.toggle('ticked', on);
        card.querySelector<HTMLInputElement>('.barcode-tick')!.checked = on;
    }

    [paper, code, dpi].forEach(select => select.addEventListener('change', apply));
    format?.addEventListener('change', () => { takeFormat(); apply(); });
    [width, height].forEach(input => input.addEventListener('input', () => {
        if (format) format.value = '';
        clearTimeout(wait);
        wait = setTimeout(apply, 300);
    }));
    $('label-use-qr').addEventListener('click', () => { code.value = 'qr'; apply(); });
    $('label-clear').addEventListener('click', () => { cards.forEach(card => tick(card, false)); showTicked(); });
    grid.addEventListener('click', event => {
        const card = (event.target as Element).closest<HTMLElement>('.barcode-card');
        if (!card) return;
        tick(card, (event.target as Element).matches('.barcode-tick') ? (event.target as HTMLInputElement).checked : !card.classList.contains('ticked'));
        showTicked();
    });

    grid.addEventListener('filtered', () => { showMissing(); showGroups(); });

    window.addEventListener('beforeprint', () => {
        printArea.replaceChildren();
        if (wait) apply(); // a size typed a moment ago
        if (paper.value === 'list') return;
        if ($<HTMLButtonElement>('print-report').disabled) {
            // Printed with the keyboard: the reason instead of labels in a wrong size
            document.body.classList.add('print-labels');
            printArea.textContent = $('label-size-error').textContent;
            return;
        }
        const items = chosen();
        const a4 = paper.value === 'a4';
        const { columns, rows } = a4 ? a4Grid(size) : { columns: 1, rows: 1 };
        for (let first = 0; first < items.length; first += columns * rows) {
            const page = printArea.appendChild(document.createElement('div'));
            page.className = 'label-page' + (a4 ? ' cut' : '');
            page.style.gridTemplateColumns = `repeat(${columns}, ${size.width}mm)`;
            for (const card of items.slice(first, first + columns * rows)) page.append(card.querySelector('.print-label')!.cloneNode(true));
        }
    });
    window.addEventListener('afterprint', () => printArea.replaceChildren());

    cards.filter(card => card.dataset.pick).forEach(card => tick(card, true));
    showTicked();
    draw();
}
// The other scripts of the page come after this one
document.addEventListener('DOMContentLoaded', startLabelSheet);
