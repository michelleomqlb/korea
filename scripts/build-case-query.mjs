import fs from 'fs';

const shellPath = 'C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-search.html';
const outPath = 'C:/Users/Administrator/Desktop/miba/new-main-deploy/public-services/case-query.html';
let html = fs.readFileSync(shellPath, 'utf8');

html = html.replace('<title>案件查詢</title>', '<title>案件公文</title>');
html = html.replace('og:title content=案件查詢-', 'og:title content=案件公文-');
html = html.replaceAll('aria-current=page>案件查詢</li>', 'aria-current=page>案件公文</li>');
html = html.replace('<meta name=DC.Subject content=案件查詢>', '<meta name=DC.Subject content=案件公文>');
html = html.replace('<meta name=DC.Description content=案件查詢>', '<meta name=DC.Description content=案件公文>');

const start = html.indexOf('<h2 class=p_title>');
const end = html.indexOf('<div class="info Update">', start);
if (start < 0 || end < 0) throw new Error('content slot missing');

const slot = `<h2 class=p_title> <p>案件公文</p> </h2>
<style>
.case-query-help{margin:0 0 16px;color:#555}
.case-query-status{margin:12px 0;color:#555}
.case-query-status.error{color:#b00020}
.case-query-table{width:100%;border-collapse:collapse;margin-top:12px;background:#fff}
.case-query-table th,.case-query-table td{border:1px solid #ddd;padding:10px;text-align:left;vertical-align:top}
.case-query-table th{background:#f5f5f5}
.case-query-empty{padding:18px;border:1px solid #ddd;background:#fff;color:#555}
#caseQuerySubmit[aria-disabled="true"]{pointer-events:none;opacity:.65}
</style>
<div class=ap>
 <div class="detail form_box">
  <div class=d_sub>
   <div class=sub_list>
    <form name=dataForm id=caseQueryForm method=post action=/api/citizen/query novalidate>
     <p id=caseQueryHelp class=case-query-help>請輸入姓名與證號；兩者完全相符後可查看該證號底下所有案件公文。</p>
     <ul id=caseSearchFields>
      <li>
       <div class=title><label class=form-check-label for=caseQueryName><span class=star>*</span>姓名</label></div>
       <div class="con w-100"><input type=text class=form-control id=caseQueryName name=citizenName placeholder=請輸入姓名 maxlength=40 autocomplete=name required></div>
      </li>
      <li>
       <div class=title><label class=form-check-label for=caseQueryCertificateNumber><span class=star>*</span>證號</label></div>
       <div class="con w-100"><input type=text class=form-control id=caseQueryCertificateNumber name=certificateNumber placeholder=請輸入證號 maxlength=20 autocomplete=off autocapitalize=characters spellcheck=false required></div>
      </li>
     </ul>
     <div id=caseQueryStatus class=case-query-status role=status aria-live=polite></div>
     <div id=caseQueryResults class=case-query-results aria-live=polite></div>
    </form>
   </div>
  </div>
 </div>
</div>
<div class=page>
 <div class=button>
  <ul>
   <li class=first title=確定送出><a href=# title=確定送出 id=caseQuerySubmit><i class="zi zi_check"></i> 確定送出</a></li>
   <li class=pre title=清除重填><a href=# title=清除重填 id=caseQueryReset><i class="zi zi_times"></i> 清除重填</a></li>
  </ul>
 </div>
</div>
`;

html = html.slice(0, start) + slot + html.slice(end);

const script = `<script>
(function(){
  var form = document.getElementById('caseQueryForm');
  var status = document.getElementById('caseQueryStatus');
  var results = document.getElementById('caseQueryResults');
  var button = document.getElementById('caseQuerySubmit');
  var reset = document.getElementById('caseQueryReset');
  if (!form || !status || !results || !button) return;
  function escapeHtml(value){return String(value == null ? '' : value).replace(/[&<>"']/g,function(char){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char];});}
  function caseNumber(item){
    if (item && item.caseNumber) return String(item.caseNumber);
    var date = new Date(item && item.createdAt);
    var year = isNaN(date.getTime()) ? new Date().getFullYear() : date.getFullYear();
    var hash = 0;
    var id = String(item && item.id || '');
    for (var i = 0; i < id.length; i += 1) hash = ((hash * 31) + id.charCodeAt(i)) >>> 0;
    var serial = String((hash % 900000) + 100000).padStart(6, '0');
    return (year - 1911) + '年度受理字' + serial + '號';
  }
  function statusText(value){return ({pending:'待處理',open:'已開通',closed:'已結案'})[value] || value || '未定';}
  function formatTime(value){
    var date = new Date(value);
    return isNaN(date.getTime()) ? '-' : date.toLocaleString('zh-TW',{hour12:false});
  }
  function displayField(value){return String(value || '').trim() || '未提供';}
  function fileLinks(files){
    if (!Array.isArray(files) || !files.length) return '尚無附件';
    return files.map(function(file){
      var name = escapeHtml(file.originalName || '附件');
      var url = String(file.url || '');
      return url ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + name + '</a>' : name;
    }).join('<br>');
  }
  function requestJson(url){
    return fetch(url).then(function(response){
      return response.json().then(function(data){ if (!response.ok) throw new Error(data.error || '案件公文查詢失敗'); return data; });
    });
  }
  function setBusy(busy){
    button.setAttribute('aria-disabled', busy ? 'true' : 'false');
  }
  function runQuery(){
    status.className = 'case-query-status';
    status.textContent = '查詢中...';
    results.innerHTML = '';
    setBusy(true);
    var params = new URLSearchParams({
      citizenName: form.elements.citizenName.value.trim(),
      certificateNumber: form.elements.certificateNumber.value.trim().toUpperCase()
    });
    requestJson('/api/citizen/query?' + params.toString()).then(function(data){
      var cases = Array.isArray(data.cases) ? data.cases : [];
      var filesByCaseId = data.filesByCaseId || {};
      status.textContent = cases.length ? '查詢完成' : '';
      if (!cases.length) { results.innerHTML = '<p class="case-query-empty">查無資料</p>'; return; }
      results.innerHTML = '<table class="case-query-table"><thead><tr><th>案號</th><th>狀態</th><th>案件</th><th>公文</th><th>內容</th><th>附件</th></tr></thead><tbody>' + cases.map(function(item){
        return '<tr><td>' + escapeHtml(caseNumber(item)) + '</td><td>' + escapeHtml(statusText(item.status)) + '</td><td>' + escapeHtml(displayField(item.documentCase || item.caseTitle)) + '</td><td>' + escapeHtml(displayField(item.documentOfficial)) + '</td><td>' + escapeHtml(displayField(item.documentContent || item.caseSummary)) + '</td><td>' + fileLinks(filesByCaseId[item.id]) + '</td></tr>';
      }).join('') + '</tbody></table>';
    }).catch(function(error){
      status.className = 'case-query-status error';
      status.textContent = error.message || '案件公文查詢失敗';
    }).finally(function(){ setBusy(false); });
  }
  form.addEventListener('submit', function(event){ event.preventDefault(); runQuery(); });
  button.addEventListener('click', function(event){ event.preventDefault(); if (form.reportValidity()) runQuery(); });
  if (reset) reset.addEventListener('click', function(event){
    event.preventDefault();
    form.reset();
    status.textContent = '';
    results.innerHTML = '';
  });
})();
</script>
`;

const marker = '<script src="/public/site-content.js"';
if (!html.includes(marker)) throw new Error('site script missing');
if (!html.includes('id=caseQueryForm')) throw new Error('form missing');
html = html.replace(marker, script + marker);
fs.writeFileSync(outPath, html);
console.log('wrote', html.length);
