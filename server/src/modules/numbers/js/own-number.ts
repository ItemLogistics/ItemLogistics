// Number templates module: offers the next number of a template at a SKU or customer number field.
// Only loaded when the module is on. The form sends the chosen template and never the number shown,
// because the real number is given when saving: an offer that is out of date does no harm.
(function () {
    'use strict';

    function load(kind: string): Promise<NumberTemplate[]> {
        return fetch('/api/number-templates?kind=' + kind, { credentials: 'include' })
            .then(function (r) { return r.ok ? r.json() as Promise<NumberTemplate[]> : []; })
            .catch(function () { return []; });
    }

    function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className?: string, text?: string): HTMLElementTagNameMap[Tag] {
        var el = document.createElement(tag);
        if (className) el.className = className;
        if (text) el.textContent = text;
        return el;
    }

    function icon(name: string) { return element('i', 'bi ' + name); }

    function fill(select: HTMLSelectElement, templates: NumberTemplate[]) {
        select.replaceChildren.apply(select, templates.map(function (x) { return new Option(x.next, x.id as number & string); }));
    }

    function selectedText(select: HTMLSelectElement) {
        var option = select.selectedOptions[0];
        return option && option.value ? option.textContent : '';
    }

    // A typed or scanned number always comes first, so the offer only shows in an empty field.
    function placeholder(input: HTMLInputElement, text: string | null) {
        if (input.dataset.ownPlaceholder === undefined) input.dataset.ownPlaceholder = input.getAttribute('placeholder') || '';
        input.placeholder = text || input.dataset.ownPlaceholder;
    }

    // Listeners are added once per field; each opening of a form replaces what they call.
    function listen<Name extends string>(el: HTMLElement & { [key in Name]?: (() => void) | null }, event: string, name: Name) {
        var mark = 'own' + event + name;
        if (el.dataset[mark]) return;
        el.dataset[mark] = '1';
        el.addEventListener(event, function () { if (el[name]) el[name](); });
    }

    // Items: a button "Own number" under the SKU field, with the template of the category selected first.
    // An item that already has a SKU is never offered one. Returns { templateId() } for saving.
    window.ownItemNumber = function (box, sku: OwnNumberField, category: OwnNumberCategory, hasSku) {
        var state: { on: boolean; templates: NumberTemplate[] } = { on: false, templates: [] };
        var select = element('select', 'form-select');
        var on = element('button', 'btn btn-sm btn-outline-secondary');
        var off = element('button', 'btn btn-outline-secondary');
        var row = element('div', 'input-group input-group-sm d-none');
        var hint = element('div', 'form-text d-none', t('The number is given when saving.'));
        box.replaceChildren();
        box.classList.add('d-none');
        placeholder(sku, '');
        sku._ownTyped = null;
        category._ownCategory = null;
        var form = { templateId: function () { return state.on && !sku.value.trim() ? select.value : ''; } };
        if (hasSku) return form;

        on.type = off.type = 'button';
        on.dataset.own = 'on';
        on.append(icon('bi-123 me-1'), t('Own number'));
        select.setAttribute('aria-label', t('Number template'));
        off.title = t('No own number');
        off.setAttribute('aria-label', off.title);
        off.append(icon('bi-x-lg'));
        var prefix = element('span', 'input-group-text');
        prefix.append(icon('bi-123'));
        row.append(prefix, select, off);
        box.append(on, row, hint);

        function categoryTemplate() {
            var option = category.selectedOptions[0];
            var id = option && option.dataset.numberTemplate;
            return id && state.templates.some(function (x) { return String(x.id) === id; }) ? id : '';
        }

        function show() {
            var typed = sku.value.trim() !== '';
            if (typed) state.on = false;
            box.classList.toggle('d-none', !state.templates.length || typed);
            on.classList.toggle('d-none', state.on);
            row.classList.toggle('d-none', !state.on);
            hint.classList.toggle('d-none', !state.on);
            placeholder(sku, state.on ? selectedText(select) : '');
        }

        on.addEventListener('click', function () {
            state.on = true;
            select.value = categoryTemplate() || state.templates[0]!.id as number & string;
            show();
            select.focus();
        });
        off.addEventListener('click', function () { state.on = false; show(); });
        select.addEventListener('change', show);

        sku._ownTyped = show;
        // Another category offers the number of its own template. A typed number stays as it is.
        category._ownCategory = function () {
            var id = categoryTemplate();
            if (state.on && id) select.value = id;
            show();
        };
        listen(sku, 'input', '_ownTyped');
        listen(category, 'change', '_ownCategory');

        load('Item').then(function (templates) {
            if (sku._ownTyped !== show) return;    // the form was opened again in the meantime
            state.templates = templates;
            fill(select, templates);
            show();
        });
        return form;
    };

    // Clients: a new client gets the next number of the chosen template unless a number is typed.
    // Returns { templateId() } for saving.
    window.ownClientNumber = function (select: OwnNumberSelect, number: OwnNumberField, isNew) {
        select.replaceChildren();
        select.classList.add('d-none');
        select.disabled = false;
        placeholder(number, '');
        number._ownTyped = null;
        select._ownChosen = null;
        var form = { templateId: function () { return !select.classList.contains('d-none') && !number.value.trim() ? select.value : ''; } };
        if (!isNew) return form;

        function show() {
            select.disabled = number.value.trim() !== '';
            placeholder(number, select.disabled ? '' : selectedText(select));
        }

        number._ownTyped = select._ownChosen = show;
        listen(number, 'input', '_ownTyped');
        listen(select, 'change', '_ownChosen');
        load('Client').then(function (templates) {
            if (number._ownTyped !== show || !templates.length) return;
            fill(select, templates);
            select.append(new Option(t('No number'), ''));
            select.classList.remove('d-none');
            show();
        });
        return form;
    };
})();
