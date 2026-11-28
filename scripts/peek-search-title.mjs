import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-search.html', 'utf8');
let from = 0;
let n = 0;
while (n < 8) {
  const i = html.indexOf('案件查詢', from);
  if (i < 0) break;
  console.log(n, html.slice(i - 70, i + 20).replace(/\s+/g, ' '));
  from = i + 4;
  n += 1;
}
