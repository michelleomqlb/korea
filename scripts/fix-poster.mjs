import fs from 'fs';
const file = 'C:/Users/Administrator/Desktop/miba/new-main-deploy/index.html';
let html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('<div class="banner home-poster"');
const end = html.indexOf('</script>', start);
if (start < 0 || end < 0) throw new Error('poster block missing');
const replacement = `<div class="banner home-poster" aria-label="首頁橫幅">
<img class="is-active" src="/public/home-posters/hero.jpg" alt="We Do Better Than Great">
</div>
`;
html = html.slice(0, start) + replacement + html.slice(end + '</script>'.length);
if (html.includes('stalking.jpg')) throw new Error('stalking reference remains');
fs.writeFileSync(file, html);
console.log('updated');
