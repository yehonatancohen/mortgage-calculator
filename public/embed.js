/* תכל'ס משכנתא: sizes embedded calculator iframes to their content (no inner scrollbar).
 * Optional: without it the iframe keeps the height set in the snippet. Snippets: https://tachles-mashkanta.co.il/embed/ */
(function () {
  if (window.__tachlesEmbed) return;
  window.__tachlesEmbed = true;
  var ORIGIN = 'https://tachles-mashkanta.co.il';
  window.addEventListener('message', function (e) {
    if (e.origin !== ORIGIN || !e.data || e.data.type !== 'tachles-embed-height') return;
    var h = Number(e.data.height);
    if (!(h > 100 && h < 5000)) return;
    var frames = document.querySelectorAll('iframe[src^="' + ORIGIN + '/embed/"]');
    for (var i = 0; i < frames.length; i++) {
      if (frames[i].contentWindow === e.source) frames[i].style.height = h + 'px';
    }
  });
})();
