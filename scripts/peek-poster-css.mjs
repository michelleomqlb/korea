import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/index.html', 'utf8');
const i = html.indexOf('.home-poster');
console.log(html.slice(i, i + 900));
