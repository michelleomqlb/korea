import fs from 'fs';
import path from 'path';

const root = path.resolve(import.meta.dirname, '..');
const lines = fs.readFileSync(path.join(root, 'index.html'), 'utf8').split('\n');

function styleInner(line) {
  return line.replace(/^<style[^>]*>/, '').replace(/<\/style>$/, '');
}

const css = [24, 25, 27, 28].map((lineNumber) => styleInner(lines[lineNumber - 1])).join('\n');
fs.writeFileSync(path.join(root, 'public', 'spo-chrome.css'), css);

const headerHtml = lines.slice(37, 190).join('\n').replace(
  'href=https://www.spo.go.kr/site/spo/main.do',
  'href=/'
);
const footerHtml = lines.slice(931, 1052).join('\n');

function frame(which, body) {
  return `<!DOCTYPE html>
<html lang="ko" class="ui-w">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <base target="_top">
  <link rel="stylesheet" href="/public/spo-chrome.css?v=2">
  <style>
    html, body { margin: 0; background: #fff; }
    .sf-hidden { display: none !important; }
    .krds-main-menu .gnb-menu .gnb-main-trigger::after {
      width: 8px;
      height: 8px;
      margin-left: 6px;
      background: none;
      border-right: 2px solid #464c53;
      border-bottom: 2px solid #464c53;
      -webkit-mask-image: none;
      mask-image: none;
      transform: rotate(45deg) translateY(-2px);
    }
  </style>
</head>
<body data-chrome="${which}">
${body}
<script>
(function () {
  var which = document.body.dataset.chrome;
  function measure() {
    var bottom = 0;
    var nodes = document.querySelectorAll('body *');
    for (var i = 0; i < nodes.length; i += 1) {
      var rect = nodes[i].getBoundingClientRect();
      if (rect.bottom > bottom) bottom = rect.bottom;
    }
    return Math.ceil(Math.max(bottom, document.documentElement.scrollHeight, document.body.scrollHeight));
  }
  function send() {
    parent.postMessage({ type: 'spo-chrome-height', which: which, height: measure() }, '*');
  }
  send();
  addEventListener('load', send);
  setTimeout(send, 300);
  setTimeout(send, 1000);
  if (window.ResizeObserver) new ResizeObserver(send).observe(document.documentElement);
})();
</script>
</body>
</html>
`;
}

fs.writeFileSync(path.join(root, 'public', 'spo-header-frame.html'), frame('header', headerHtml));
fs.writeFileSync(path.join(root, 'public', 'spo-footer-frame.html'), frame('footer', footerHtml));

const pages = [
  'public/service.html',
  'public-services/case-query.html',
  'public-services/case-search.html',
  'wanted/criminal-wanted-platform.html',
  'admin.html',
  'content.html'
];
const hideStyle = `<style id=spo-chrome-hide>header.app-header,footer.service-footer,header.top,header.ey-topbar,footer.ey-bottom,header#top,div.menu,footer.wow,.fatfoot,#bg1,.into,.backtop,.fast.left,.fast.right{display:none!important}.innerpage:before{content:none!important;display:none!important;height:0!important;background:none!important}body.home,body.home #bg1{background-image:none!important;background-color:#fff!important}</style>`;
const inline = `<script>${fs.readFileSync(path.join(root, 'public', 'spo-chrome.js'), 'utf8')}</script>`;
const existing = /<script>\(function \(\) \{\s*if \(window\.__spoChrome\)[\s\S]*?\}\)\(\);\s*<\/script>/;

for (const relative of pages) {
  const file = path.join(root, relative);
  let html = fs.readFileSync(file, 'utf8');
  if (!html.includes('id=spo-chrome-hide')) {
    html = html.replace(/<html\b[^>]*>/, (tag) => `${tag}${hideStyle}`);
  }
  if (existing.test(html)) html = html.replace(existing, inline);
  else {
    const match = html.match(/<body\b[^>]*>/);
    if (!match) throw new Error('No body in ' + relative);
    html = html.replace(match[0], `${match[0]}${inline}`);
  }
  fs.writeFileSync(file, html);
  console.log('updated', relative);
}

fs.copyFileSync(path.join(root, 'public', 'service.html'), path.join(root, 'service.html'));
console.log('copied public/service.html to service.html');
