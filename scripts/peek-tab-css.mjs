import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/index.html', 'utf8');
const keys = ['.nav-tabs', '.nav-link', '.nav-item', '.nav-fill', '#myTab'];
for (const key of keys) {
  let from = 0;
  let n = 0;
  while (n < 2) {
    const i = html.indexOf(key, from);
    if (i < 0) break;
    const slice = html.slice(i, i + 220).replace(/\s+/g, ' ');
    if (slice.includes('{') || slice.includes('width') || slice.includes('flex')) {
      console.log('\n', key, i, slice);
      n += 1;
    }
    from = i + key.length;
  }
}
console.log('has mobile style', html.includes('id=home-news-mobile'));
