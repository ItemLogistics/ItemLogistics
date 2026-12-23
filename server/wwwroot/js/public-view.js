// The public stock page: pages through the item rows. Loaded by server/src/modules/public-view/view.ts after site.js.
// Embedded in another site, the browser does not keep the language cookie, so the link would do nothing.
if (window.self !== window.top) document.querySelectorAll('a[hreflang]').forEach(function (a) { a.remove(); });
(function(){
  var _rows = Array.from(document.querySelectorAll('.item-row'));
  var _page = 1, _size = 50;
  if (!_rows.length) {
    var bar = document.getElementById('pub-pager-bar');
    if (bar) bar.style.display = 'none';
    return;
  }
  function draw() {
    var total = _rows.length;
    var pages = Math.max(1, Math.ceil(total / _size));
    _page = Math.min(Math.max(1, _page), pages);
    var s = (_page - 1) * _size, e = Math.min(s + _size, total);
    _rows.forEach(function(r,i){ r.style.display = (i >= s && i < e) ? '' : 'none'; });
    // Hide category cards that have no visible items
    document.querySelectorAll('.section-card').forEach(function(card){
      var any = Array.from(card.querySelectorAll('.item-row')).some(function(r){ return r.style.display !== 'none'; });
      card.style.display = any ? '' : 'none';
    });
    document.getElementById('pub-range').textContent = t('Showing {0}–{1} of {2}', s + 1, e, total);
    document.getElementById('pub-lbl').textContent = pages > 1 ? (_page + ' / ' + pages) : '';
    document.getElementById('pub-prev').disabled = _page <= 1;
    document.getElementById('pub-next').disabled = _page >= pages;
  }
  window.pubPgSz = function(v){ _size = parseInt(v)||10; _page = 1; draw(); };
  window.pubPgGo = function(d){ _page += d; draw(); };
  draw();
}());
