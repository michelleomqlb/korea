import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-query.html', 'utf8');
const start = html.indexOf('<header class="ey-topbar">');
const end = html.indexOf('class="main innerpage"');
const chunk = html.slice(start, end);
const tags = [...chunk.matchAll(/<(header|nav|div|ul|a)\b[^>]{0,80}/g)].slice(0, 40);
console.log(tags.map((m) => m[0].replace(/\s+/g, ' ')).join('\n'));
console.log('chunk len', chunk.length);
