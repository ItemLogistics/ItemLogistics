// The stock bar of a reusable item (#199): where its pieces are, in the order of the numbers below it, which carry the same patterns
// (item.css). A consumable has no total a bar could be full of, and a kit borrows its pieces: neither has one.
(function () {
    var BOXES = 12;    // up to so many pieces each has a box of its own

    // { all, least, parts: [[pattern, pieces], ...] } from the numbers of the status answer, which the page never adds up on its own:
    // null when they do not make up the quantity. The rest up to the minimum is what is missing.
    window.levelParts = function (s) {
        var inCheck = s.inCheck || 0, prepared = s.prepared || 0, installed = s.installed || 0;
        var parts: [string, number][] = [['on', s.availableQuantity], ['out', s.checkedOutCount - inCheck - prepared - installed], ['check', inCheck], ['aside', prepared], ['inst', installed], ['maint', s.outForMaintenanceCount], ['lost', s.lostCount]];
        var sum = parts.reduce(function (n, part) { return n + part[1]; }, 0);
        if (sum !== s.quantity || parts.some(function (part) { return !(part[1] >= 0); })) return null;
        var least = Math.max(s.minimumQuantity, 0), all = Math.max(s.quantity, least, 1);
        parts.push(['none', all - s.quantity]);
        return { all: all, least: least, parts: parts.filter(function (part) { return part[1] > 0; }) };
    };

    // The bar as markup, '' without one. The numbers below say the same, so it is hidden from a screen reader.
    window.levelHtml = function (s) {
        var level = window.levelParts(s)!;
        if (!level) return '';
        var boxes = level.parts.map(function (part) {
            var box = '<i class="il-level-' + part[0] + '"';
            return level.all <= BOXES ? (box + '></i>').repeat(part[1]) : box + ' style="flex-grow:' + part[1] + '"></i>';
        }).join('');
        // The upright line is the minimum; at the end of the bar it stays inside
        var line = level.least ? '<span class="il-level-least" style="left:min(calc(' + +(level.least / level.all * 100).toFixed(3) + '% - 1px),calc(100% - 2px))"></span>' : '';
        return '<div class="il-level" aria-hidden="true">' + boxes + line + '</div>';
    };
}());
