import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-query.html', 'utf8');
const start = html.indexOf('<header');
console.log(html.slice(start, start + 900).replace(/\s+/g, ' '));
console.log('---before form---');
const h2 = html.indexOf('<h2 class=title>案件公文');
console.log(html.slice(h2 - 400, h2 + 40).replace(/\s+/g, ' '));
