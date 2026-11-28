import fs from 'fs';
const shell = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-search.html', 'utf8');
const h = shell.indexOf('class=p_title');
console.log('p_title', h);
console.log(shell.slice(h, h + 400).replace(/\s+/g, ' '));
const crumb = shell.indexOf('breadcrumb');
console.log('\ncrumb', shell.slice(crumb, crumb + 350).replace(/\s+/g, ' '));

const query = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-query.html', 'utf8');
const form = query.indexOf('id="caseQueryForm"');
console.log('\nform context', query.slice(form - 250, form + 80).replace(/\s+/g, ' '));
const style = query.indexOf('case-query-card');
console.log('style', style, query.slice(Math.max(0, style - 40), style + 60).replace(/\s+/g, ' '));
const script = query.lastIndexOf('<script');
console.log('last script', script, query.slice(script, script + 80));
