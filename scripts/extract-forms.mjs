import fs from 'fs';
const shell = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-search.html', 'utf8');
const start = shell.indexOf('<h2 class=p_title>');
const end = shell.indexOf('<div class="info Update">', start);
fs.writeFileSync('C:/Users/Administrator/Desktop/miba/new-main/scripts/case-search-slot.html', shell.slice(start, end));
console.log('slot', end - start);

const query = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-query.html', 'utf8');
const form = query.indexOf('<section class="np case-query-section">');
const formEnd = query.indexOf('<footer', form);
const script = query.indexOf('<script>', formEnd);
const scriptEnd = query.lastIndexOf('<script src="/public/site-content.js"');
fs.writeFileSync('C:/Users/Administrator/Desktop/miba/new-main/scripts/case-query-form.html', query.slice(form, formEnd));
fs.writeFileSync('C:/Users/Administrator/Desktop/miba/new-main/scripts/case-query-script.html', query.slice(script, scriptEnd));
const styleStart = query.lastIndexOf('<style>', form);
console.log('form', formEnd - form, 'script', scriptEnd - script, 'styleBefore', styleStart);
if (styleStart > 0 && styleStart < form) {
  fs.writeFileSync('C:/Users/Administrator/Desktop/miba/new-main/scripts/case-query-style.html', query.slice(styleStart, query.indexOf('</style>', styleStart) + 8));
  console.log('style len', query.indexOf('</style>', styleStart) - styleStart);
}
