// The first setup, right below its form (setupBody in server/src/signin/pages/views.ts): the time zone of this browser is
// chosen already, if the list has it. Otherwise the choice of the page stays.
(function () {
    const list = document.getElementById('setup-timezone') as HTMLSelectElement | null;
    const own = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (list && own && Array.from(list.options, (option) => option.value).includes(own)) list.value = own;
}());
