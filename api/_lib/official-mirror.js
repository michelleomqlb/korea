const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DESKTOP_MIRROR = 'C:\\Users\\Administrator\\Desktop\\korea-souse\\mirror';
const HOSTS = new Set(['www.spo.go.kr', 'spo.go.kr']);
const ASSET_PREFIXES = ['/css/', '/js/', '/images/', '/upload/', '/fonts/', '/krds-uiux'];
const SKIP_BITS = ['/itgtsearch/', '/egovlogin', '/login', '/logout', '/filedown', '/fileconvert', '/ckeditor/', '/spoclub/', 'pwd.do', 'password.do'];

const FEATURES = [
  { title: '온라인 조서', href: '/service', keys: ['온라인 조서', '온라인조서', '조서'] },
  { title: '사건 조회', href: '/public-services/real-name-query.html', keys: ['사건 조회', '사건조회'] },
  { title: '공문', href: '/public-services/case-query.html', keys: ['공문'] },
  { title: '수배', href: '/wanted/criminal-wanted-platform.html', keys: ['수배'] }
];

let pages = null;
let warming = null;

function officialDir() {
  if (process.env.OFFICIAL_DIR && fs.existsSync(process.env.OFFICIAL_DIR)) return process.env.OFFICIAL_DIR;
  const bundled = path.join(ROOT, 'official');
  if (fs.existsSync(bundled)) return bundled;
  if (fs.existsSync(DESKTOP_MIRROR)) return DESKTOP_MIRROR;
  return bundled;
}

function compact(value) {
  return String(value || '').replace(/[\s\u3000]+/g, '').toLowerCase();
}

function featureResults(query) {
  const needle = compact(query);
  if (needle.length < 2) return [];
  return FEATURES.filter((item) => item.keys.some((key) => {
    const name = compact(key);
    return name.includes(needle) || needle.includes(name);
  })).map((item) => ({
    kind: 'feature',
    title: item.title,
    href: item.href,
    snippet: ''
  }));
}

function officialPublicPath(input) {
  let url;
  try {
    url = new URL(String(input || ''), 'https://www.spo.go.kr');
  } catch (error) {
    return null;
  }
  if (!HOSTS.has(url.hostname.toLowerCase())) return null;
  const pathName = url.pathname || '/';
  const low = pathName.toLowerCase();
  if (SKIP_BITS.some((bit) => low.includes(bit))) return null;
  const asset = ASSET_PREFIXES.some((prefix) => low.startsWith(prefix))
    || /\.(css|js|png|jpe?g|gif|webp|svg|ico|bmp|woff2?|ttf|eot|pdf|hwp|hwpx)$/i.test(low);
  if (asset) {
    let stem = decodeURIComponent(pathName).replace(/^\/+/, '');
    if (url.search.length > 1) {
      stem += `__${crypto.createHash('sha1').update(url.search.slice(1)).digest('hex').slice(0, 8)}`;
    }
    stem = stem.replace(/[^A-Za-z0-9._/-]+/g, '_');
    return `/official/${stem}`;
  }
  if (!low.startsWith('/site/') || !(low.endsWith('.do') || low.endsWith('.jsp') || low.endsWith('/'))) return null;
  const office = pathName.split('/').filter(Boolean)[1] || '';
  if (['eng', 'chn', 'jpn'].includes(office.toLowerCase())) return null;
  let stem = pathName.replace(/^\/+|\/+$/g, '');
  if (url.search.length > 1) {
    const bits = [];
    for (const pair of url.search.slice(1).split('&')) {
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const key = eq === -1 ? pair : pair.slice(0, eq);
      const value = eq === -1 ? '' : pair.slice(eq + 1);
      bits.push(`${key}-${value.replace(/[^A-Za-z0-9._-]+/g, '_')}`);
    }
    if (bits.length) stem += `__${bits.join('__')}`;
  }
  return `/official/${stem}.html`;
}

function mapAttribute(value) {
  const raw = String(value || '').replace(/&amp;/g, '&').trim();
  if (!raw || /^(javascript:|mailto:|tel:|#|data:)/i.test(raw)) return raw;
  const hash = raw.includes('#') ? `#${raw.split('#').slice(1).join('#')}` : '';
  const bare = raw.split('#')[0];
  if (/^https?:/i.test(bare)) {
    const local = officialPublicPath(bare);
    return local ? `${local}${hash}` : '#';
  }
  if (bare.startsWith('//')) return '#';
  if (bare.startsWith('/')) {
    if (bare === '/' || /^\/(service|admin|search|news|symbols|public|public-services|wanted|official)(\/|$)/.test(bare)) return raw;
    const local = officialPublicPath(`https://www.spo.go.kr${bare}`);
    return local ? `${local}${hash}` : '#';
  }
  return raw;
}

function rewriteOfficialHtml(html) {
  let output = String(html || '').replace(/<!--\s*source:[\s\S]*?-->/gi, '');
  output = output.replace(/<base\b[^>]*>/gi, '');
  output = output.replace(/\b(href|src|data-src|poster|action)=("|\')([^"\']*)\2/gi, (full, attr, quote, value) => {
    const next = mapAttribute(value);
    return next === value ? full : `${attr}=${quote}${next}${quote}`;
  });
  output = output.replace(/\b(href|src|data-src|poster|action)=([^\s>"']+)/gi, (full, attr, value) => {
    const next = mapAttribute(value);
    if (next === value) return full;
    return `${attr}="${next}"`;
  });
  output = output.replace(/<form\b[^>]*\bintegratedSearchTopForm\b[^>]*>/gi, '<form id="integratedSearchTopForm" method="get" action="/search.html">');
  output = output.replace(/\bname=("|\')schWordFi\1/gi, 'name="q"');
  output = output.replace(/\s+onclick=("|\')return integratedSearchTop\(\);\1/gi, '');
  output = output.replace(/url\(([^)]+)\)/gi, (full, inner) => {
    const ref = inner.trim().replace(/^["']|["']$/g, '');
    if (!ref || ref.startsWith('data:') || ref.startsWith('#')) return full;
    if (!/^https?:/i.test(ref) && !ref.startsWith('/') && !ref.startsWith('//')) return full;
    const next = mapAttribute(ref);
    return next && next !== '#' ? `url(${next})` : 'url()';
  });
  output = retargetSymbols(output);
  output = injectCustomMenus(output);
  output = output.replace(/(<h1\b[^>]*\bclass="logo"[^>]*>\s*<a\b[^>]*\bhref=")[^"]*(")/gi, '$1/$2');
  return output;
}

const CUSTOM_MENU_ITEMS = [
  ['/service', '온라인 조서'],
  ['/public-services/real-name-query.html', '사건 조회'],
  ['/public-services/case-query.html', '공문'],
  ['/wanted/criminal-wanted-platform.html', '수배']
].map(([href, title]) => `<li class="dep2" data-custom-menu="features"><a href="${href}">${title}</a></li>`).join('');

function injectCustomMenus(html) {
  let output = String(html || '');
  const needles = ['>참여민원</button>', '>참여민원</a>'];
  for (const needle of needles) {
    let from = 0;
    while (from < output.length) {
      const at = output.indexOf(needle, from);
      if (at < 0) break;
      const ul = output.indexOf('<ul', at + needle.length);
      if (ul < 0 || ul - at > 5000 || !output.slice(ul, ul + 1800).includes('민원안내')) {
        from = at + needle.length;
        continue;
      }
      const gt = output.indexOf('>', ul);
      if (output.slice(gt, gt + 700).includes('data-custom-menu="features"')) {
        from = gt + 1;
        continue;
      }
      output = `${output.slice(0, gt + 1)}${CUSTOM_MENU_ITEMS}${output.slice(gt + 1)}`;
      from = gt + CUSTOM_MENU_ITEMS.length + 1;
    }
  }
  return output;
}

function retargetSymbols(html) {
  return String(html || '').replace(/<a\b[^>]*>(?:[^<]|<(?!\/a>))*국가상징안내(?:[^<]|<(?!\/a>))*<\/a>/gi, (anchor) => {
    let next = anchor.replace(/\s+on(?:click|keypress)\s*=\s*(["'])[\s\S]*?\1/gi, '');
    if (/\bhref\s*=/i.test(next)) next = next.replace(/\bhref\s*=\s*(["']?)[^"'\s>]+\1/i, 'href="/symbols/index.html"');
    else next = next.replace(/<a\b/i, '<a href="/symbols/index.html"');
    return next.replace(/\s+target\s*=\s*(["'])_blank\1/gi, '');
  });
}

function resolveOfficialFile(urlPath) {
  const root = path.resolve(officialDir());
  let rel = decodeURIComponent(String(urlPath || '').split('?')[0]);
  rel = rel.replace(/^\/official\/?/, '').replace(/^[/\\]+/, '');
  const file = path.resolve(root, rel);
  if (file !== root && !file.startsWith(`${root}${path.sep}`)) return null;
  return file;
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPage(html) {
  const source = String(html || '').replace(/<!--[\s\S]*?-->/g, ' ');
  const titleMatch = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const text = decodeEntities(source
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '));
  return {
    title: decodeEntities(titleMatch ? titleMatch[1] : '') || '공소청',
    text: text.slice(0, 4000)
  };
}

function walkHtml(dir, visit) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkHtml(full, visit);
    else if (entry.isFile() && entry.name.endsWith('.html')) visit(full);
  }
}

function warmOfficialIndex() {
  if (pages) return Promise.resolve(pages);
  if (warming) return warming;
  warming = new Promise((resolve) => {
    setImmediate(() => {
      const started = Date.now();
      const dir = officialDir();
      const list = [];
      walkHtml(dir, (file) => {
        let raw = '';
        try {
          const stat = fs.statSync(file);
          if (stat.size < 40 || stat.size > 2_000_000) return;
          raw = fs.readFileSync(file, 'utf8');
        } catch (error) {
          return;
        }
        const parsed = extractPage(raw);
        if (!parsed.text) return;
        const href = `/official/${path.relative(dir, file).split(path.sep).join('/')}`;
        list.push({ title: parsed.title, text: parsed.text, href });
      });
      pages = list;
      console.log(`official search index ${list.length} pages in ${Date.now() - started}ms`);
      resolve(list);
    });
  });
  return warming;
}

function snippet(text, query) {
  const source = String(text || '');
  const needle = String(query || '').trim();
  const at = source.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return source.slice(0, 120);
  const start = Math.max(0, at - 40);
  const piece = source.slice(start, at + needle.length + 80).trim();
  return `${start > 0 ? '…' : ''}${piece}…`;
}

function loadBundledIndex() {
  if (pages) return true;
  try {
    pages = require('./official-search-index.json');
    return Array.isArray(pages);
  } catch (error) {
    return false;
  }
}

function searchOfficial(query) {
  const q = String(query || '').trim().slice(0, 80);
  const features = featureResults(q);
  if (!pages && !loadBundledIndex()) {
    return { ready: false, query: q, results: features };
  }
  if (compact(q).length < 2) {
    return { ready: true, query: q, results: features };
  }
  const needle = q.toLowerCase();
  const documents = [];
  for (const page of pages) {
    const titleHit = page.title.toLowerCase().includes(needle);
    const bodyHit = page.text.toLowerCase().includes(needle);
    if (!titleHit && !bodyHit) continue;
    documents.push({
      kind: 'page',
      title: page.title,
      href: page.href,
      snippet: snippet(titleHit ? page.title : page.text, q)
    });
    if (documents.length >= 30) break;
  }
  return { ready: true, query: q, results: features.concat(documents) };
}

module.exports = {
  FEATURES,
  officialDir,
  officialPublicPath,
  resolveOfficialFile,
  rewriteOfficialHtml,
  injectCustomMenus,
  retargetSymbols,
  extractPage,
  searchOfficial,
  warmOfficialIndex
};
