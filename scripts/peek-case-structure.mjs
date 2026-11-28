import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-query.html', 'utf8');
for (const word of ['司法院', '<header', 'id=header', 'caseQueryHelp', '案件公文查詢', '<footer', 'logo']) {
  console.log(word, html.indexOf(word));
}
const i = html.indexOf('caseQueryHelp');
console.log(html.slice(i - 600, i + 200).replace(/\s+/g, ' '));
console.log('logo file', fs.existsSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public/images/cib-header.png'));
