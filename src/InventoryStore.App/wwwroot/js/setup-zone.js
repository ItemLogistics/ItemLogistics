// The first-run setup: loaded right after the form (setupBody, server/src/signin/pages/views.ts).
// Pre-select the browser's detected time zone for convenience (only if it's offered).
(function () {
    try {
        var tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        var sel = document.getElementById('setup-timezone');
        if (tz && sel && [].some.call(sel.options, function (o) { return o.value === tz; })) {
            sel.value = tz;
        }
    } catch (e) { /* leave default */ }
}());
