(function () {
  if (window.__spoChrome) return;
  window.__spoChrome = true;

  function frame(which, title) {
    var iframe = document.createElement('iframe');
    iframe.src = '/public/spo-' + which + '-frame.html?v=5';
    iframe.title = title;
    iframe.setAttribute('scrolling', 'no');
    iframe.style.cssText = 'display:block;width:100%;border:0;background:#fff;';
    iframe.style.height = which === 'header' ? '240px' : '420px';
    if (which === 'header') {
      iframe.style.position = 'sticky';
      iframe.style.top = '0';
      iframe.style.zIndex = '10000';
    }
    return iframe;
  }

  var headerOnly = document.body && document.body.getAttribute('data-spo-header-only') === 'true';
  var header = document.querySelector('iframe[data-spo-chrome="header"]') || frame('header', '공소청');
  var footer = headerOnly ? null : (document.querySelector('iframe[data-spo-chrome="footer"]') || frame('footer', '공소청 바닥글'));
  header.dataset.spoChrome = 'header';
  if (footer) footer.dataset.spoChrome = 'footer';
  if (!header.parentNode) document.body.prepend(header);

  function placeFooter() {
    if (footer && !footer.parentNode) document.body.appendChild(footer);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', placeFooter);
  else placeFooter();

  window.addEventListener('message', function (event) {
    var data = event.data || {};
    if (data.type !== 'spo-chrome-height') return;
    var target = data.which === 'header' ? header : footer;
    if (!target || event.source !== target.contentWindow) return;
    var height = Number(data.height);
    if (!height) return;
    target.style.height = Math.ceil(height) + 'px';
  });
})();
