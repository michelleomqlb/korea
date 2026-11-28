import fs from 'fs';
const root = 'C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services';
for (const name of ['case-search.html', 'case-query.html', 'applications.html', 'index.html']) {
  const html = fs.readFileSync(`${root}/${name}`, 'utf8');
  const title = html.match(/<title>[^<]*<\/title>/);
  console.log('\n', name, html.length, title?.[0]);
  console.log('cib header', html.includes('id=top') || html.includes('id="top"'), 'judicial', html.includes('ey-topbar'), 'form', html.includes('caseQueryForm'));
}
