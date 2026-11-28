(function () {
  function notify() {
    if (window.parent === window || !document.body) return;
    var bottom = 0;
    var nodes = document.querySelectorAll('body *');
    for (var i = 0; i < nodes.length; i += 1) {
      var rect = nodes[i].getBoundingClientRect();
      if (rect.bottom > bottom) bottom = rect.bottom;
    }
    parent.postMessage({
      type: 'spo-chrome-height',
      which: document.body.dataset.chrome,
      height: Math.ceil(Math.max(bottom, document.documentElement.scrollHeight))
    }, '*');
  }
  function closeMenus() {
    document.querySelectorAll('.gnb-toggle-wrap.is-open, .allMenuWrap.is-open').forEach(function (el) {
      el.classList.remove('is-open');
    });
    document.querySelectorAll('.gnb-main-trigger.active').forEach(function (el) {
      el.classList.remove('active');
      el.setAttribute('aria-expanded', 'false');
    });
  }
  function onClick(event) {
    var trigger = event.target.closest && event.target.closest('.gnb-main-trigger');
    if (trigger) {
      event.preventDefault();
      event.stopPropagation();
      var panel = trigger.nextElementSibling;
      var willOpen = panel && !panel.classList.contains('is-open');
      closeMenus();
      if (willOpen) {
        panel.classList.add('is-open');
        trigger.classList.add('active');
        trigger.setAttribute('aria-expanded', 'true');
      }
      notify();
      return;
    }
    var all = event.target.closest && event.target.closest('.btn.allmenu a');
    if (all) {
      event.preventDefault();
      event.stopPropagation();
      var wrap = document.querySelector('.allMenuWrap');
      var willOpen = wrap && !wrap.classList.contains('is-open');
      closeMenus();
      if (willOpen) wrap.classList.add('is-open');
      notify();
      return;
    }
    if (event.target.closest && (event.target.closest('.gnb-toggle-wrap') || event.target.closest('.allMenuWrap'))) return;
    closeMenus();
    notify();
  }
  document.addEventListener('click', onClick, true);
  var zoom = 100;
  document.addEventListener('click', function (event) {
    var bigger = event.target.closest && event.target.closest('.zoomIn');
    var smaller = event.target.closest && event.target.closest('.zoomOut');
    if (!bigger && !smaller) return;
    event.preventDefault();
    event.stopPropagation();
    if (bigger) zoom = Math.min(150, zoom + 10);
    if (smaller) zoom = Math.max(80, zoom - 10);
    document.body.style.zoom = zoom + '%';
  }, true);
})();
