import fs from 'fs';
const file = 'C:/Users/Administrator/Desktop/miba/new-main-deploy/index.html';
let html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('<style id=home-news-mobile>');
const end = html.indexOf('</style>', start);
if (start < 0 || end < 0) throw new Error('style missing');
const style = `<style id=home-news-mobile>
@media (max-width:767px){
#myTab .nav-tabs{display:flex!important;flex-wrap:nowrap!important;border:0!important;overflow:hidden;background:#fff;width:100%}
#myTab .nav-item{flex:1 1 0!important;max-width:none!important;width:auto!important;float:none!important;margin:0!important;min-width:0!important}
#myTab .nav-link{display:flex!important;align-items:center;justify-content:center;min-height:42px;border:0!important;border-radius:0!important;background:transparent!important;color:#555!important;font-size:13px!important;line-height:1.25!important;padding:8px 4px!important;text-align:center!important;white-space:normal!important}
#myTab .nav-link.active{background:#2458a6!important;color:#fff!important}
.news.list_A ul{list-style:none!important;margin:0!important;padding:12px 14px 0!important}
.news.list_A li{border:0!important;margin:0 0 18px!important;padding:0!important;background:transparent!important}
.news.list_A a{display:block!important;text-decoration:none!important}
.news.list_A .color01,.news.list_A .color02{display:inline!important;color:#e67a22!important;font-size:15px!important;line-height:1.4!important;margin:0!important}
.news.list_A .color01{margin-right:6px!important}
.news.list_A .item{display:block!important;color:#2458a6!important;font-size:18px!important;line-height:1.45!important;font-weight:500!important;margin:2px 0 0!important}
}
</style>`;
html = html.slice(0, start) + style + html.slice(end + '</style>'.length);
fs.writeFileSync(file, html);
console.log('patched');
