import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/index.html', 'utf8');
const i = html.indexOf('進階搜尋');
console.log(html.slice(i - 500, i + 120).replace(/data:[^"'\s]+/g, 'data:...').replace(/\s+/g, ' '));
const body = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-query.html', 'utf8');
console.log('body', body.indexOf('<body'));
