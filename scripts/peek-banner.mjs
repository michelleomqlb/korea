import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/index.html', 'utf8');
const i = html.indexOf('class="banner home-poster"');
console.log('poster at', i);
const before = html.slice(Math.max(0, i - 1500), i);
const imgs = [...before.matchAll(/src="([^"]{0,180})"/g)].map((m) => m[1].slice(0, 120));
console.log(imgs.slice(-8));
console.log('better', html.includes('Better'));
