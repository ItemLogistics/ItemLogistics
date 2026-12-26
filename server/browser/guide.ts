// The user guide (server/src/modules/guide/page.ts). Without this file everything can be read and every address works; here: the section
// in view is marked in the contents and in the select of a phone, the select goes to a section, the other language opens at the
// same place, and the buttons to copy commands and to print.
(function () {
    var text = document.getElementById('guide-text')!, list = document.querySelector<HTMLElement>('#guide-contents .guide-list')!;
    var select = document.getElementById('guide-select') as HTMLSelectElement, language = document.getElementById('guide-language') as HTMLAnchorElement;
    var sections = Array.from(text.querySelectorAll('section'));
    var seen = new Set<Element>();    // what can be seen below the desk and the select
    var atEnd = false;       // the end of the text is in view: there a short section never gets to the top
    var asked: Element | null = null;        // the section an address or a choice led to last
    var marked: Element | null = null;

    function placeOf(id: string) { return id ? document.getElementById(id) : null; }
    function hashPlace() { return placeOf(location.hash.slice(1)); }
    function ask(id: string) { var place = placeOf(id); asked = place && place.closest('#guide-text section'); choose(); }

    function choose() {
        var now = atEnd ? (seen.has(asked!) ? asked : sections[sections.length - 1]) : sections.find(function (section) { return seen.has(section); });
        if (now) mark(now);
    }
    function mark(section: Element) {
        // The other language opens at the part the address names while it is in view. At the top too, as its link is only there:
        // whoever scrolls up to it wants the same part, and the top only when the address names none
        var first = section === sections[0], place = hashPlace(), within = place && place.closest('#guide-text section');
        language.hash = within && (first || within === section) ? place!.id : first ? '' : section.id;
        if (section === marked) return;
        marked = section;
        select.value = section.id;
        list.querySelectorAll('a').forEach(function (link) {
            var open = link.hash === '#' + section.id;
            link.classList.toggle('active', open);
            if (!open) { link.removeAttribute('aria-current'); return; }
            link.setAttribute('aria-current', 'location');
            // Only the list scrolls, never the page
            var top = link.offsetTop - list.offsetTop;
            if (top < list.scrollTop + 60 || top + link.offsetHeight > list.scrollTop + list.clientHeight - 60) list.scrollTop = top - list.clientHeight / 3;
        });
    }

    // Against the window, as a phone on its side scrolls another box than all others (frame.css). The first 150 px are the desk, the select
    // and the space above a section that was jumped to (guide.css)
    var watch = new IntersectionObserver(function (changes) {
        changes.forEach(function (change) { if (change.isIntersecting) seen.add(change.target); else seen.delete(change.target); });
        choose();
    }, { rootMargin: '-150px 0px 0px 0px' });
    sections.forEach(function (section) { watch.observe(section); });
    var end = text.appendChild(document.createElement('div'));
    end.className = 'guide-end';
    new IntersectionObserver(function (changes) { atEnd = changes[changes.length - 1]!.isIntersecting; choose(); }).observe(end);

    ask(location.hash.slice(1));
    window.addEventListener('hashchange', function () { ask(location.hash.slice(1)); });
    select.addEventListener('change', function () {
        var id = select.value;
        // With the cursor in it a scan would be typed into the list (desk-scan.js)
        select.blur();
        // The address may still name it from before the text was scrolled: setting it again would not go there
        if (location.hash === '#' + id) placeOf(id)!.scrollIntoView(); else location.hash = id;
        ask(id);
    });

    text.addEventListener('click', function (e) {
        var button = (e.target as Element).closest('button');
        if (!button) return;
        if (button.classList.contains('guide-copy')) copy(button);
        else if (button.id === 'guide-print') window.print();
        else if (button.classList.contains('guide-print')) printOne(button.closest('section')!);
    });

    // Plain http has no clipboard: there the text is selected and copied from there, or with the keyboard
    function copy(button: HTMLButtonElement) {
        var code = button.parentNode!.querySelector('code')!, before = button.textContent;
        if (before === button.dataset.copied) return;
        function done() {
            button.textContent = button.dataset.copied!;
            setTimeout(function () { button.textContent = before; }, 2000);
        }
        function byHand() {
            window.getSelection()!.selectAllChildren(code);
            if (document.execCommand('copy')) done();
        }
        if (navigator.clipboard) navigator.clipboard.writeText(code.textContent).then(done, byHand);
        else byHand();
    }

    // guide.css leaves out every other section on paper
    function printOne(section: Element) {
        document.body.classList.add('guide-one');
        section.classList.add('guide-this');
        window.addEventListener('afterprint', function () {
            document.body.classList.remove('guide-one');
            section.classList.remove('guide-this');
        }, { once: true });
        window.print();
    }
}());
