// The entries of the account (#user-menu) stand once on a page: in the user menu of the desk, and up to 899px in the menu of
// the phone bar (server/src/pages/layout/phone-bar.ts). The same width as in css/frame.css.
(function () {
    var list = document.getElementById('user-menu'), menu = document.getElementById('menuModal');
    if (!list || !menu) return;
    var desk = list.parentNode as HTMLElement, inMenu = document.getElementById('menu-account')!, phone = window.matchMedia('(max-width: 899.98px)');

    function place() {
        // What is open now has no button any more
        var open = phone.matches ? bootstrap.Dropdown.getInstance(desk.querySelector('.dropdown-toggle')) : bootstrap.Modal.getInstance(menu);
        if (open) open.hide();
        // Bootstrap takes the keys of every .dropdown-menu and looks for its button
        list!.classList.toggle('dropdown-menu', !phone.matches);
        (phone.matches ? inMenu : desk).appendChild(list!);
    }
    phone.addEventListener('change', place);
    place();

    // "Install as app" opens a window of its own, not one above the menu
    menu.addEventListener('click', function (e) {
        if ((e.target as Element).closest('#install-app-entry')) bootstrap.Modal.getInstance(menu)!.hide();
    });
}());
