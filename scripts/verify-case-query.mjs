import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-query.html', 'utf8');
console.log('title', html.match(/<title>[^<]+<\/title>/)[0]);
console.log('header', html.includes('<header id=top>'), 'judicial', html.includes('ey-topbar'));
console.log('form', html.includes('id=caseQueryForm'), 'script', html.includes('caseQuerySubmit'), 'site', html.includes('/public/site-content.js'));
console.log('h2', html.includes('<p>案件公文</p>'), 'old h2', html.includes('<p>案件查詢</p>'));
console.log('menu still search', html.includes('title="案件查詢">案件查詢'));
