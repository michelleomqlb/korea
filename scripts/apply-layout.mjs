import fs from 'fs';

const root = 'C:/Users/Administrator/Desktop/miba/new-main-deploy';
const indexPath = `${root}/index.html`;
const casePath = `${root}/public-services/case-query.html`;

const newsStyle = `<style id=home-news-mobile>
@media (max-width:767px){
#myTab .nav-tabs{display:flex!important;flex-wrap:nowrap!important;border:0!important;overflow-x:auto;background:#fff}
#myTab .nav-item{flex:1 0 auto;float:none!important;margin:0!important}
#myTab .nav-link{display:block!important;border:0!important;border-radius:0!important;background:transparent!important;color:#555!important;font-size:14px!important;line-height:1.3!important;padding:10px 6px!important;text-align:center!important;white-space:nowrap}
#myTab .nav-link.active{background:#2458a6!important;color:#fff!important}
.news.list_A ul{list-style:none!important;margin:0!important;padding:12px 14px 0!important}
.news.list_A li{border:0!important;margin:0 0 18px!important;padding:0!important;background:transparent!important}
.news.list_A a{display:block!important;text-decoration:none!important}
.news.list_A .color01,.news.list_A .color02{display:inline!important;color:#e67a22!important;font-size:15px!important;line-height:1.4!important;margin:0!important}
.news.list_A .color01{margin-right:6px!important}
.news.list_A .item{display:block!important;color:#2458a6!important;font-size:18px!important;line-height:1.45!important;font-weight:500!important;margin:2px 0 0!important}
}
</style>`;

let index = fs.readFileSync(indexPath, 'utf8');
if (!index.includes('id=home-news-mobile')) {
  const marker = '<script src="/public/site-content.js"';
  if (!index.includes(marker)) throw new Error('homepage script missing');
  index = index.replace(marker, `${newsStyle}${marker}`);
  fs.writeFileSync(indexPath, index);
  console.log('index styled');
}

const header = `<!-- cib-site-header -->
<style>
.ey-topbar{display:none!important}
.cib-site-head{background:#fff;color:#333;font-family:"Noto Sans TC","Microsoft JhengHei",sans-serif;border-bottom:1px solid #e6e6e6}
.cib-site-head a{color:#333;text-decoration:none}
.cib-site-tools{display:flex;justify-content:flex-end;gap:8px;align-items:center;background:#2f66b0;color:#fff;padding:6px 16px;font-size:14px}
.cib-site-tools a{color:#fff}
.cib-site-main{display:flex;align-items:center;justify-content:space-between;gap:16px;max-width:1100px;margin:0 auto;padding:10px 16px}
.cib-site-main img{height:58px;width:auto;display:block}
.cib-search{display:flex;align-items:center;gap:8px;margin-left:auto}
.cib-search input{width:220px;height:36px;border:1px solid #d0d0d0;background:#f3f3f3;padding:0 10px}
.cib-search button,.cib-icon{width:36px;height:36px;border:0;background:#2458a6;color:#fff;font-size:18px}
.cib-search .advanced{display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 12px;background:#2458a6;color:#fff!important}
.cib-font{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;background:#1aa39a;color:#fff!important;font-weight:700}
.cib-nav{display:flex;justify-content:center;gap:28px;padding:8px 12px 12px;font-size:16px}
.cib-nav a:hover{color:#2458a6}
@media (max-width:767px){
.cib-site-main{flex-wrap:wrap}
.cib-search{width:100%}
.cib-search input{flex:1;width:auto}
.cib-nav{gap:12px;overflow-x:auto;justify-content:flex-start;font-size:15px}
}
</style>
<header class="cib-site-head">
  <div class="cib-site-tools"><a href="/">回首頁</a><span>|</span><a href="/sitemap/">網站導覽</a><span>|</span><a href="/announcements/faq.html">常見問答</a></div>
  <div class="cib-site-main">
    <a href="/"><img src="/public/images/cib-header.png" alt="內政部警政署刑事警察局"></a>
    <form class="cib-search" action="https://www.google.com/search" method="get" target="_blank">
      <input name="q" placeholder="經 Google 技術強化" aria-label="搜尋">
      <button type="submit" aria-label="搜尋">⌕</button>
      <a class="advanced" href="/">進階搜尋</a>
      <a class="cib-font" href="#aC" title="字級">A</a>
      <a class="cib-icon" href="#aC" title="分享">↗</a>
    </form>
  </div>
  <nav class="cib-nav" aria-label="主選單">
    <a href="/agency/">機關簡介</a>
    <a href="/announcements/">公告訊息</a>
    <a href="/wanted/">通緝專區</a>
    <a href="/forensics/">刑事鑑定</a>
    <a href="/public-info/">資訊公開</a>
    <a href="/public-services/">便民服務</a>
    <a href="/related-links/">相關連結</a>
  </nav>
</header>
`;

let page = fs.readFileSync(casePath, 'utf8');
if (!page.includes('cib-site-head')) {
  const body = page.match(/<body\b[^>]*>/i);
  if (!body) throw new Error('case-query body missing');
  page = page.replace(body[0], `${body[0]}${header}`);
  fs.writeFileSync(casePath, page);
  console.log('case header inserted');
}
