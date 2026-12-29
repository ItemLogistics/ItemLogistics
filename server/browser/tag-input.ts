// Tags: their colour, how one and the condition of a piece look, and the field of the windows "Add item" and "Edit item" in which they are chosen. Needs
// site.js (escHtml).
(() => {
    // A tag has no colour of its own, it comes from its name. The Tags tab of the settings gets it from the server
    // (modules/settings/tags.ts, lib/color.ts), so colours, their order and the sum are the same there (test/tag-field.test.ts).
    const COLOURS = ['#0d6efd', '#198754', '#dc3545', '#ffc107', '#fd7e14', '#6f42c1', '#d63384', '#0dcaf0', '#20c997', '#6c757d', '#212529'];
    const NEEDS_DARK_TEXT = new Set(['#ffc107', '#0dcaf0', '#20c997']);
    // The same for a colour that was chosen for a condition: there it is the text with more contrast
    const NEEDS_DARK_TEXT_CHOSEN = new Set([...NEEDS_DARK_TEXT, '#fd7e14']);
    const MOST_OFFERED = 8;

    // Letter by letter, as the server does it: a whole word would give the last sigma another form, and İ two characters
    const lowered = (letter: string): string => {
        const small = letter.toLowerCase();
        return small.length === letter.length ? small : letter;
    };

    window.tagColor = name => {
        let sum = 0;
        for (const unit of Array.from(name, lowered).join('').split('')) sum = Math.imul(sum, 31) + unit.charCodeAt(0) | 0;
        return COLOURS[Math.abs(sum) % COLOURS.length]!;
    };
    const lookOf = (name: string): { colour: string; dark: boolean } => {
        const colour = tagColor(name);
        return { colour, dark: NEEDS_DARK_TEXT.has(colour) };
    };

    const pillHtml = (name: string, colour: string, dark: boolean): string => `<span class="badge rounded-pill${dark ? ' text-dark' : ''}" style="background:${colour}">${escHtml(name)}</span>`;
    window.tagPillHtml = name => {
        const { colour, dark } = lookOf(name);
        return pillHtml(name, colour, dark);
    };
    // The condition of a piece (#455), as conditionPill() of the server draws it. Without a colour of the palette, as in an answer from before
    // there were any, it is that of its name
    window.conditionPillHtml = ({ name, color }) =>
        color && COLOURS.includes(color) ? pillHtml(name, color, NEEDS_DARK_TEXT_CHOSEN.has(color)) : tagPillHtml(name);

    const nameOf = (tag: string | ItemTag): string => (typeof tag === 'string' ? tag : tag.name);
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, look: string, style = ''): HTMLElementTagNameMap[K] => {
        const element = document.createElement(tag);
        element.className = look;
        element.style.cssText = style;
        return element;
    };

    // The names are only text here: the server makes a tag it does not know when the item is saved.
    window.initTagInput = (rootId, allTagNames, selectedNames) => {
        const root = document.getElementById(rootId);
        if (!root) return null;

        const box = make('div', 'form-control d-flex flex-wrap align-items-center gap-1 tag-input-box', 'min-height:38px;cursor:text');
        const pills = make('span', 'tag-input-pills d-flex flex-wrap gap-1');
        const input = make('input', 'tag-input-text border-0 flex-grow-1 p-0', 'outline:none;background:transparent;min-width:80px');
        const offers = make('div', 'tag-input-suggest position-absolute border rounded bg-body shadow-sm d-none',
            'z-index:1065;top:calc(100% + 2px);left:0;right:0;max-height:180px;overflow-y:auto;font-size:.875rem');
        input.type = 'text';
        input.placeholder = t('Add a tag…');
        input.autocomplete = 'off';
        box.append(pills, input);
        root.style.position = 'relative';
        root.replaceChildren(box, offers);

        const known = allTagNames.map(nameOf);
        // The tags in the field, in their order: the name in small letters, and as it was written
        const taken = new Map<string, string>();

        const pillOf = (key: string, name: string): HTMLElement => {
            const { colour, dark } = lookOf(name);
            const pill = make('span', `badge rounded-pill d-inline-flex align-items-center${dark ? ' text-dark' : ''}`, `background:${colour};font-weight:500`);
            const cross = make('button', `btn-close ${dark ? '' : 'btn-close-white '}ms-1`, 'font-size:.55rem');
            cross.type = 'button';
            cross.setAttribute('aria-label', t('Remove {0}', name));
            cross.addEventListener('click', event => {
                event.stopPropagation();    // a click on the field puts the cursor in it
                drop(key);
            });
            pill.append(name, cross);
            return pill;
        };
        const draw = (): void => pills.replaceChildren(...Array.from(taken, ([key, name]) => pillOf(key, name)));
        const drop = (key: string): void => {
            taken.delete(key);
            draw();
        };
        const take = (...names: string[]): void => {
            for (const name of names.map(each => each.trim())) {
                const key = name.toLowerCase();
                if (key && !taken.has(key)) taken.set(key, name);
            }
            draw();
        };

        const offerOf = (name: string, look: string, style = ''): HTMLElement => {
            const row = make('div', `px-2 py-1 ${look}`, `cursor:pointer;${style}`);
            row.dataset.name = name;
            // Before the field loses the cursor, which would close the list
            row.addEventListener('mousedown', event => {
                event.preventDefault();
                take(name);
                input.value = '';
                close();
                input.focus();
            });
            return row;
        };
        const close = (): void => offers.classList.add('d-none');
        // The tags that have the typed text in their name, and last a new one with that name
        const offer = (): void => {
            const typed = input.value.trim(), part = typed.toLowerCase();
            const rows = known.filter(name => !taken.has(name.toLowerCase()) && name.toLowerCase().includes(part)).slice(0, MOST_OFFERED).map(name => {
                const row = offerOf(name, 'tag-suggest-item');
                row.innerHTML = tagPillHtml(name);
                return row;
            });
            if (part && !taken.has(part) && !known.some(name => name.toLowerCase() === part)) {
                const row = offerOf(typed, 'text-primary tag-suggest-create', 'border-top:1px solid var(--bs-border-color)');
                row.append(make('i', 'bi bi-plus-lg me-1'), t('Create "{0}"', typed));
                rows.push(row);
            }
            offers.replaceChildren(...rows);
            offers.classList.toggle('d-none', rows.length === 0);
        };

        box.addEventListener('click', () => input.focus());
        input.addEventListener('focus', offer);
        input.addEventListener('input', offer);
        input.addEventListener('blur', () => setTimeout(close, 150));
        input.addEventListener('keydown', event => {
            if (event.key === 'Escape') close();
            if (event.key === 'Backspace' && !input.value) {
                const last = [...taken.keys()].pop();
                if (last !== undefined) drop(last);
            }
            if (event.key !== 'Enter' && event.key !== ',') return;
            event.preventDefault();    // Enter would send the form
            if (!input.value.trim()) return;
            take(input.value);
            input.value = '';
            offer();
        });
        take(...selectedNames.map(nameOf));

        return { getTags: () => [...taken.values()] };
    };
})();
