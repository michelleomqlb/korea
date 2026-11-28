import fs from 'fs';
const html = fs.readFileSync('C:/Users/Administrator/Desktop/miba/new-main-deploy/index.html', 'utf8');
const start = html.indexOf('class="banner home-poster"');
const end = html.indexOf('</script>', start);
console.log(html.slice(start - 40, end + 9));
