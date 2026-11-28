import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/index.html', 'utf8');
const re = /home-posters\/[a-z0-9.-]+/gi;
const found = [...html.matchAll(re)].map((m) => m[0]);
console.log([...new Set(found)]);
const i = html.indexOf('home-posters/');
console.log(html.slice(i - 200, i + 500).replace(/\s+/g, ' '));
