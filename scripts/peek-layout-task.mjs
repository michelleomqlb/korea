import fs from 'fs';

const index = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/index.html', 'utf8');
const tab = index.indexOf('id=nav-tab01');
console.log('TAB', index.slice(tab - 200, tab + 500).replace(/\s+/g, ' ').slice(0, 700));
const styles = [...index.matchAll(/@media[^{]*max-width:\s*767px[^{]*\{/g)].slice(0, 5);
console.log('media767', styles.map((m) => m.index));
const newsCss = index.indexOf('.news.list_A');
console.log('newsCss', newsCss);
if (newsCss > 0) console.log(index.slice(newsCss, newsCss + 400).replace(/\s+/g, ' '));

const page = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-query.html', 'utf8');
console.log('\nCASE start', page.slice(0, 2500).replace(/\s+/g, ' ').slice(0, 1800));
console.log('\nCASE len', page.length, 'has header id top', page.includes('id="top"') || page.includes('id=top'));
