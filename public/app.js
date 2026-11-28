'use strict';

// REST is the source of truth, including on hosts without Socket.IO. Never fake
// an authenticated session, message, upload or call when the server is offline.
const state = {
  me: null, currentCase: null, cases: [], detailRoot: null, callRoot: null,
  citizenCases: [],
  videoSession: null, mediaError: '', mediaPending: false,
  conversation: null, viewVersion: 0, caseRevision: 0,
  workflow: Promise.resolve(), caseLoad: null,
  casePollTimer: null, messagePollTimer: null,
  ipAlertTimer: null, ipAlertSeen: null, ipAlertAudio: null, ipAlertBusy: false
};
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
// Controller failures also reject public operations. Do not cache those rejects
// as workflow errors: lastError remains the controller's source of truth.
const controllerErrors = new WeakSet();
const TAB_SESSION_KEY = 'cib-service-tab';
const $ = (selector, root = document) => root?.querySelector(selector) || null;
const $$ = (selector, root = document) => [...(root?.querySelectorAll(selector) || [])];
const casePath = (caseId, suffix = '') => `/api/cases/${encodeURIComponent(caseId)}${suffix}`;
const postOptions = (body) => ({ method: 'POST', body: JSON.stringify(body) });

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin', cache: 'no-store', ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers }
    });
  } catch (_) {
    throw new Error('서버에 연결할 수 없습니다. 작업이 아직 완료되지 않았습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.');
  }
  if (!(response.headers.get('content-type') || '').toLowerCase().includes('application/json')) {
    throw new Error('서버가 올바른 응답을 보내지 않았습니다. 작업이 아직 완료되지 않았습니다. 잠시 후 다시 시도해 주세요.');
  }
  let data;
  try { data = await response.json(); } catch (_) { throw new Error('서버 응답 형식이 잘못되었습니다. 잠시 후 다시 시도해 주세요.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('서버 응답 형식이 잘못되었습니다.');
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : '작업에 실패했습니다. 잠시 후 다시 시도해 주세요.');
  return data;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '시간 없음' : date.toLocaleString('ko-KR', { hour12: false });
}

function displayMessage(value) {
  const replacements = {
    '客服訊息紀錄': '사건 메시지 기록',
    '案件訊息紀錄': '사건 메시지 기록',
    '民眾已送出線上客服開通申請，等待管理員審核。': '국민이 온라인 신고 승인 신청을 보냈습니다. 심사를 기다립니다.',
    '民眾已送出線上報案開通申請，等待審核。': '국민이 온라인 신고 승인 신청을 보냈습니다. 심사를 기다립니다.',
    '管理員已開通線上客服服務。': '온라인 신고 시스템이 승인되었습니다.',
    '管理員已開通線上客服系統。': '온라인 신고 시스템이 승인되었습니다.',
    '已開通線上報案系統。': '온라인 신고 시스템이 승인되었습니다.',
    '管理員已預先開通線上客服服務。': '온라인 신고 시스템이 미리 승인되었습니다.',
    '已預先開通線上報案系統。': '온라인 신고 시스템이 미리 승인되었습니다.',
    'Agora 房間': '사건번호',
    '案號/報案編號': '사건번호',
    '進入線上客服': '온라인 조서',
    '我要線上筆錄': '온라인 조서'
  };
  return replacements[value] || String(value ?? '');
}

function displaySenderName(message) {
  const name = String(message?.senderName ?? '');
  return message?.senderType === 'system' || name === '系統' || name === '系統管理員' || name === '警政系統' || name === '검찰 시스템' || name === '관리자' ? '검찰 시스템' : name;
}

function displayCaseNumber(caseItem) {
  const caseNumber = String(caseItem?.caseNumber || '').trim();
  if (caseNumber) return caseNumber;
  const date = new Date(caseItem?.createdAt);
  const year = Number.isNaN(date.getTime()) ? new Date().getFullYear() : date.getFullYear();
  let hash = 0;
  for (const char of String(caseItem?.id || '')) hash = ((hash * 31) + char.charCodeAt(0)) >>> 0;
  const serial = String((hash % 900000) + 100000).padStart(6, '0');
  return `${year - 1911}년도 접수 제${serial}호`;
}

function displayCaseField(value) {
  const text = String(value || '').trim();
  return text || '미입력';
}

function caseSummaryPreview(caseItem) {
  const text = displayCaseField(caseItem?.documentCase || caseItem?.caseSummary);
  return text.length > 30 ? `${text.slice(0, 30)}…` : text;
}

function errorText(error) {
  return error?.message || '작업에 실패했습니다. 잠시 후 다시 시도해 주세요.';
}

function inlineNotice(root, text, slot = 'actionError') {
  if (!root) return;
  let notice = $(`[data-slot="${slot}"]`, root);
  if (!notice) {
    notice = document.createElement('div');
    notice.dataset.slot = slot;
    notice.setAttribute('role', 'status');
    notice.setAttribute('aria-live', 'polite');
    root.appendChild(notice);
  }
  notice.className = 'notice error';
  notice.textContent = text;
  notice.hidden = !text;
}

function showNotice(text, type = 'info') {
  const notice = $('#citizenStatus');
  if (!notice) return;
  notice.textContent = text;
  notice.className = `notice ${type}`;
}

function reportActionError(error, root = state.detailRoot || $('#staffLogin')) {
  if (error?.name !== 'AbortError') inlineNotice(root, errorText(error));
}

// Selection, device operations, status changes and session changes share one
// queue. In-flight token/capture operations finish before their root is replaced.
function enqueueWorkflow(operation) {
  const result = state.workflow.then(operation);
  state.workflow = result.catch(() => {});
  return result;
}

function activatePanel(panelId) {
  $$('.panel').forEach((panel) => panel.classList.toggle('active', panel.id === panelId));
  $$('.tab-button').forEach((button) => button.classList.toggle('active', button.dataset.panel === panelId));
  if (document.body.dataset.entry === 'admin') return;
  const hash = { citizenPanel: 'citizen', staffPanel: 'staff', adminPanel: 'admin' }[panelId];
  if (hash) window.history.replaceState(null, '', `#${hash}`);
}

function caseStatus(caseItem) {
  if (caseItem.status === 'closed') return '종결';
  if (caseItem.status === 'pending') return '심사 대기';
  return caseItem.interviewStatus === 'active' ? '조서 진행 중' : '승인됨';
}

function statusClass(caseItem) {
  return caseItem.status === 'open' && caseItem.interviewStatus === 'active' ? 'active' :
    ['pending', 'open', 'closed'].includes(caseItem.status) ? caseItem.status : 'pending';
}

function filterCaseItems(cases, isAdmin, search = '', filter = 'all') {
  const term = search.trim().toLocaleLowerCase();
  return cases.filter((item) => (isAdmin || item.status === 'open') &&
    (!term || [item.citizenName, item.id, item.caseNumber, item.certificateNumber, item.nationalId, item.agoraChannel, displayCaseNumber(item)]
      .some((value) => String(value || '').toLocaleLowerCase().includes(term))) &&
    (filter === 'all' || (filter === 'active' ? item.status === 'open' && item.interviewStatus === 'active' : item.status === filter)));
}

function renderWantedRecords(panel, records) {
  const list = $('[data-slot="wantedList"]', panel);
  if (!list) return;
  list.innerHTML = records.length ? '' : '<p class="muted">등록된 수배 자료가 없습니다.</p>';
  records.forEach((record) => {
    const item = document.createElement('article');
    item.className = 'wanted-record';
    const photo = record.photoUrl ? `<img src="${escapeHtml(record.photoUrl)}" alt="">` : '<span class="muted">사진 없음</span>';
    item.innerHTML = `${photo}<div><strong>${escapeHtml(record.personName)}</strong><div class="meta">${escapeHtml(record.nationalId || '')}</div><p>${escapeHtml(record.reason)}</p></div><button type="button" class="secondary" data-action="deleteWanted" data-id="${escapeHtml(record.id)}">삭제</button>`;
    list.appendChild(item);
  });
}

async function loadWantedRecords(panel) {
  const data = await api('/api/wanted');
  renderWantedRecords(panel, Array.isArray(data.records) ? data.records : []);
}

function ensureWantedPanel(root) {
  if (!root || $('[data-slot="wantedPanel"]', root)) return;
  const panel = document.createElement('section');
  panel.className = 'surface wanted-panel';
  panel.dataset.slot = 'wantedPanel';
  panel.innerHTML = `<div class="section-heading"><h2>수배 자료</h2></div>
    <form class="stacked-form wanted-form">
      <label>주민등록번호<input name="nationalId" required maxlength="20" autocomplete="off"></label>
      <label>성명<input name="personName" required></label>
      <label>수배 사유<textarea name="reason" required></textarea></label>
      <label>사진<input name="photo" type="file" accept="image/*"></label>
      <button type="submit">수배 자료 등록</button>
    </form>
    <div data-slot="wantedList"></div>`;
  root.insertBefore(panel, root.firstChild);
  $('form', panel).addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      const photo = form.photo.files[0];
      let photoDataUrl = '';
      if (photo) {
        if (!photo.type.startsWith('image/')) throw new Error('사진은 이미지만 받을 수 있습니다');
        if (photo.size > 2 * 1024 * 1024) throw new Error('사진 상한은 2 MB입니다');
        photoDataUrl = await readFileAsDataUrl(photo);
      }
      await api('/api/wanted', postOptions({
        nationalId: form.nationalId.value,
        personName: form.personName.value,
        reason: form.reason.value,
        photoDataUrl
      }));
      form.reset();
      await loadWantedRecords(panel);
      inlineNotice(panel, '');
    } catch (error) {
      inlineNotice(panel, errorText(error));
    }
  });
  panel.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action="deleteWanted"]');
    if (!button) return;
    if (!window.confirm('이 수배 자료를 삭제하시겠습니까?')) return;
    try {
      await api(`/api/wanted/${encodeURIComponent(button.dataset.id)}`, { method: 'DELETE' });
      await loadWantedRecords(panel);
    } catch (error) {
      inlineNotice(panel, errorText(error));
    }
  });
  loadWantedRecords(panel).catch((error) => inlineNotice(panel, errorText(error)));
}

function renderCaseShell(root, cases, isAdmin) {
  if (!root) return;
  ensureWantedPanel(root);
  if (!$('[data-slot="caseList"]', root)) {
    const template = $('#caseWorkspaceTemplate');
    if (!template) throw new Error('사건 서식이 아직 로드되지 않았습니다.');
    root.appendChild(template.content.cloneNode(true));
    $('[data-action="refreshCases"]', root)?.addEventListener('click', () => loadCases().catch((error) => reportActionError(error, root)));
    $('[data-action="searchCases"]', root)?.addEventListener('input', () => renderCaseList(root, state.cases, isAdmin));
    $('[data-action="filterCases"]', root)?.addEventListener('change', () => renderCaseList(root, state.cases, isAdmin));
  }
  renderCaseList(root, cases, isAdmin);
}

function renderCaseList(root, cases, isAdmin) {
  const list = $('[data-slot="caseList"]', root);
  if (!list) return;
  const visible = filterCaseItems(cases, isAdmin, $('[data-action="searchCases"]', root)?.value,
    $('[data-action="filterCases"]', root)?.value || 'all');
  const count = $('[data-slot="caseCount"]', root);
  if (count) count.textContent = String(visible.length);
  const scrollTop = list.scrollTop;
  list.innerHTML = visible.length ? '' : '<p class="muted">조건에 맞는 사건이 없습니다.</p>';
  visible.forEach((caseItem) => {
    const card = document.createElement('article');
    card.className = `case-card ${state.currentCase?.id === caseItem.id ? 'active' : ''}`;
    card.innerHTML = `<button type="button" class="case-card-main" aria-pressed="${state.currentCase?.id === caseItem.id}">
        <span class="case-name-row"><strong>${escapeHtml(caseItem.citizenName)}</strong><span class="case-add-spacer"></span></span>
        <div class="meta"><span class="status ${statusClass(caseItem)}">${caseStatus(caseItem)}</span> · ${escapeHtml(formatTime(caseItem.createdAt))}</div>
        <div class="meta case-number">${escapeHtml(displayCaseNumber(caseItem))}</div>
      </button>
      <button type="button" class="case-add-button" data-action="createRelatedCase">＋사건 추가</button>`;
    $('.case-card-main', card).addEventListener('click', () => selectCase(root, caseItem, isAdmin).catch((error) => reportActionError(error, root)));
    $('[data-action="createRelatedCase"]', card).addEventListener('click', () => renderCreateRelatedCase(root, caseItem, isAdmin));
    list.appendChild(card);
  });
  list.scrollTop = scrollTop;
}

function renderCreateRelatedCase(root, sourceCase, isAdmin = false) {
  const summary = $('[data-slot="caseSummary"]', root);
  const conversation = $('[data-slot="conversation"]', root);
  const media = $('[data-slot="media"]', root);
  if (!summary || !conversation || !media) return;
  clearInterval(state.messagePollTimer);
  for (const node of [conversation, media]) { node.replaceChildren(); node.classList.add('hidden'); }
  summary.classList.remove('hidden', 'empty-state');
  summary.dataset.caseId = '';
  summary.innerHTML = `<div class="section-heading"><h2>사건 추가</h2></div>
    <form class="stacked-form create-related-case-form">
      <label>성명<input name="citizenName" value="${escapeHtml(sourceCase.citizenName || '')}" required></label>
      <label>주민등록번호<input name="certificateNumber" value="${escapeHtml(sourceCase.certificateNumber || '')}" required></label>
      <label>사건번호<input name="caseNumber" placeholder="비워 두면 서버가 자동으로 만듭니다"></label>
      <label>사건 유형<input name="caseType" required></label>
      <label>사건 제목<input name="caseTitle" required></label>
      <label>사건 설명<textarea name="caseSummary" required></textarea></label>
      <label>사건공문-사건<textarea name="documentCase" placeholder="사건 칸"></textarea></label>
      <label>사건공문-공문<textarea name="documentOfficial" placeholder="공문 칸"></textarea></label>
      <label>사건공문-내용<textarea name="documentContent" placeholder="내용 칸"></textarea></label>
      <button type="submit">사건 추가</button>
    </form>`;
  const form = $('.create-related-case-form', summary);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submitAdminForm(form, async () => {
      const value = (name) => form.elements.namedItem(name).value;
      const data = await api('/api/cases', postOptions({
        citizenName: value('citizenName'),
        certificateNumber: value('certificateNumber'),
        caseNumber: value('caseNumber'),
        caseType: value('caseType'),
        caseTitle: value('caseTitle'),
        caseSummary: value('caseSummary'),
        documentCase: value('documentCase'),
        documentOfficial: value('documentOfficial'),
        documentContent: value('documentContent')
      }));
      if (!data.case?.id) throw new Error('사건 추가 결과가 완전하지 않습니다. 새로고침하여 확인해 주세요.');
      state.caseRevision += 1;
      state.cases = [data.case, ...state.cases.filter((item) => item.id !== data.case.id)];
      renderAllCaseLists();
      inlineNotice(summary, '추가되었습니다', 'createCaseStatus');
      await selectCaseNow(root, data.case, isAdmin);
    });
  });
}

function renderAllCaseLists() {
  renderCaseList($('#staffWorkspace'), state.cases, false);
  if (state.me?.user?.role === 'admin') renderCaseList($('#adminWorkspace'), state.cases, true);
  renderCitizenCaseList($('#citizenWorkspace'));
}

function renderCitizenCaseList(root = $('#citizenWorkspace')) {
  const list = $('[data-slot="citizenCaseList"]', root);
  if (!list) return;
  const cases = state.citizenCases || [];
  if (!cases.length) { list.innerHTML = ''; return; }
  list.innerHTML = `<div class="section-heading"><h2>내 사건</h2></div><div class="citizen-case-cards"></div>`;
  const cards = $('.citizen-case-cards', list);
  cases.forEach((caseItem) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `case-card citizen-case-card ${state.currentCase?.id === caseItem.id ? 'active' : ''}`;
    button.setAttribute('aria-pressed', String(state.currentCase?.id === caseItem.id));
    button.innerHTML = `<strong>${escapeHtml(displayCaseNumber(caseItem))}</strong>
      <div class="meta"><span class="status ${statusClass(caseItem)}">${caseStatus(caseItem)}</span> · ${escapeHtml(formatTime(caseItem.createdAt))}</div>
      <div class="meta">${escapeHtml(caseSummaryPreview(caseItem))}</div>`;
    button.addEventListener('click', () => selectCase(root, caseItem, false).catch((error) => reportActionError(error, root)));
    cards.appendChild(button);
  });
}

async function refreshCitizenCases() {
  if (state.me?.user || !state.me?.case) return;
  const session = await api('/api/me');
  const cases = Array.isArray(session.cases) && session.cases.length ? session.cases : session.case ? [session.case] : [];
  state.citizenCases = cases;
  state.me = session;
  const selected = cases.find((item) => item.id === state.currentCase?.id);
  if (selected && state.currentCase?.id === selected.id) await applySelectedCase(selected);
  renderCitizenCaseList($('#citizenWorkspace'));
}

function startCitizenCasePolling() {
  clearInterval(state.casePollTimer);
  state.casePollTimer = setInterval(() => { refreshCitizenCases().catch((error) => showNotice(errorText(error), 'error')); }, 3000);
}

function isCurrentRoot(caseId, root = state.callRoot) {
  return Boolean(root?.isConnected && root === state.callRoot && root.dataset.caseId === String(caseId) && state.currentCase?.id === caseId);
}

function requireOpenRoot(caseId, root) {
  if (!isCurrentRoot(caseId, root)) throw new Error('사건이 바뀌었습니다. 현재 사건에서 다시 작업해 주세요.');
  if (state.currentCase.status === 'closed') throw new Error('사건이 종결되어 영상을 사용할 수 없습니다.');
}

function selectCase(root, caseItem, isAdmin = false) {
  return enqueueWorkflow(() => selectCaseNow(root, state.cases.find((item) => item.id === caseItem.id) || caseItem, isAdmin));
}

async function selectCaseNow(root, caseItem, isAdmin = false) {
  if (!root?.isConnected) return false;
  if (state.currentCase?.id === caseItem.id && state.detailRoot === root) {
    await applySelectedCase(caseItem);
    return true;
  }
  if (state.videoSession?.hasLocalMedia && !window.confirm('사건을 바꾸면 내 카메라와 마이크가 꺼지고 현재 영상이 끊깁니다. 새 사건은 상대 영상만 받으며, 내 장치는 자동으로 켜지지 않습니다. 계속하시겠습니까?')) return false;
  await disconnectCurrent();
  const previousRoot = state.detailRoot;
  state.viewVersion += 1;
  state.conversation = null;
  clearInterval(state.messagePollTimer);
  if (previousRoot && previousRoot !== root) {
    for (const slot of ['caseSummary', 'conversation', 'media']) {
      const node = $(`[data-slot="${slot}"]`, previousRoot);
      if (node) { node.replaceChildren(); node.classList.add('hidden'); }
    }
  }
  state.currentCase = caseItem;
  state.detailRoot = root;
  state.mediaError = '';
  root.classList.remove('hidden');
  if (root.id === 'citizenWorkspace' && !$('[data-slot="caseSummary"]', root)) {
    root.innerHTML = '<div data-slot="citizenCaseList" class="surface citizen-case-list"></div><div class="case-detail"><div data-slot="caseSummary" class="surface"></div><div data-slot="media" class="surface"></div><div data-slot="conversation" class="surface"></div></div>';
  }
  renderCaseDetail(root, caseItem, isAdmin);
  renderAllCaseLists();
  return true;
}

async function renderCitizenWorkspace(caseItem) {
  const cases = Array.isArray(caseItem) ? caseItem : [caseItem].filter(Boolean);
  state.citizenCases = cases;
  const selected = state.currentCase && cases.find((item) => item.id === state.currentCase.id) || cases[0];
  renderCitizenCaseList($('#citizenWorkspace'));
  return selected ? selectCaseNow($('#citizenWorkspace'), selected, false) : false;
}

function openCaseDetail(root, _cases, caseItem, isAdmin) {
  return selectCase(root, caseItem, isAdmin);
}

function renderCaseDetail(root, caseItem, isAdmin) {
  const summary = $('[data-slot="caseSummary"]', root);
  const conversation = $('[data-slot="conversation"]', root);
  const media = $('[data-slot="media"]', root);
  if (!summary || !conversation || !media) throw new Error('사건 작업 화면이 아직 준비되지 않았습니다.');
  for (const node of [summary, conversation, media]) { node.classList.remove('hidden', 'empty-state'); node.dataset.caseId = String(caseItem.id); }
  summary.innerHTML = `<div class="section-heading"><h2>${escapeHtml(caseItem.citizenName)}</h2>
    <span>${isAdmin ? '<button type="button" data-action="approve" class="warning">심사 후 승인</button>' : ''}${state.me?.user ? '<button type="button" data-action="deleteCase" class="warning">사건 삭제</button>' : ''}</span></div>
    <div class="summary-grid">
      <div class="summary-box">사건번호<strong>${escapeHtml(displayCaseNumber(caseItem))}</strong></div>
      <div class="summary-box">주민등록번호<strong>${escapeHtml(displayCaseField(caseItem.certificateNumber))}</strong></div>
      <div class="summary-box">상태<strong data-slot="caseStatus"></strong></div>
      <div class="summary-box">사건 유형<strong>${escapeHtml(displayCaseField(caseItem.caseType))}</strong></div>
      <div class="summary-box">사건 제목<strong>${escapeHtml(displayCaseField(caseItem.caseTitle))}</strong></div>
      <div class="summary-box summary-wide">사건 설명<strong>${escapeHtml(displayCaseField(caseItem.caseSummary))}</strong></div>
      <div class="summary-box summary-wide">사건공문-사건<strong>${escapeHtml(displayCaseField(caseItem.documentCase))}</strong></div>
      <div class="summary-box summary-wide">사건공문-공문<strong>${escapeHtml(displayCaseField(caseItem.documentOfficial))}</strong></div>
      <div class="summary-box summary-wide">사건공문-내용<strong>${escapeHtml(displayCaseField(caseItem.documentContent))}</strong></div>
    </div>
    ${state.me?.user ? `<form class="stacked-form document-edit-form section-card">
      <h3>사건 공문 편집</h3>
      <label>사건 유형<input name="caseType" value="${escapeHtml(caseItem.caseType || '')}"></label>
      <label>사건 제목<input name="caseTitle" value="${escapeHtml(caseItem.caseTitle || '')}"></label>
      <label>사건 설명<textarea name="caseSummary">${escapeHtml(caseItem.caseSummary || '')}</textarea></label>
      <label>사건<textarea name="documentCase">${escapeHtml(caseItem.documentCase || '')}</textarea></label>
      <label>공문<textarea name="documentOfficial">${escapeHtml(caseItem.documentOfficial || '')}</textarea></label>
      <label>내용<textarea name="documentContent">${escapeHtml(caseItem.documentContent || '')}</textarea></label>
      <button type="submit">사건 공문 저장</button>
    </form>
    <section class="document-files section-card">
      <h3>사건 첨부</h3>
      <div data-slot="documentFiles"><p class="muted">첨부 없음</p></div>
      <form class="document-file-form stacked-form">
        <label>국민이 사건 공문에서 열 파일（Excel 또는 기타 파일, 각 20 MB 이하）<input name="file" type="file" required></label>
        <button type="submit">파일 업로드</button>
      </form>
    </section>` : ''}`;
  $('[data-action="deleteCase"]', summary)?.addEventListener('click', (event) => {
    const button = event.currentTarget;
    const label = `${caseItem.citizenName} ${displayCaseNumber(caseItem)}`.trim();
    if (!window.confirm(`「${label}」을(를) 삭제하시겠습니까? 이 사건의 공문과 첨부도 함께 삭제됩니다.`)) return;
    button.disabled = true;
    enqueueWorkflow(async () => {
      if (state.detailRoot !== root || state.currentCase?.id !== caseItem.id) return;
      await api(casePath(caseItem.id), { method: 'DELETE' });
      if (state.videoSession) await state.videoSession.disconnect();
      clearInterval(state.messagePollTimer);
      state.conversation = null;
      state.currentCase = null;
      state.detailRoot = null;
      state.caseRevision += 1;
      state.cases = state.cases.filter((item) => item.id !== caseItem.id);
      for (const slot of ['caseSummary', 'conversation', 'media']) {
        const node = $(`[data-slot="${slot}"]`, root);
        if (!node) continue;
        node.replaceChildren();
        node.classList.add('hidden');
        if (slot === 'caseSummary') {
          node.textContent = '사건을 선택하세요';
          node.classList.add('empty-state');
          node.classList.remove('hidden');
        }
      }
      renderAllCaseLists();
    }).catch((error) => reportActionError(error, summary)).finally(() => {
      if (button.isConnected) button.disabled = false;
    });
  });
  $('[data-action="approve"]', summary)?.addEventListener('click', (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    enqueueWorkflow(async () => {
      if (state.detailRoot !== root || state.currentCase?.id !== caseItem.id) return;
      const data = await api(casePath(caseItem.id, '/approve'), { method: 'POST' });
      if (!data.case || data.case.id !== caseItem.id) throw new Error('심사 결과가 완전하지 않습니다. 새로고침하여 확인해 주세요.');
      state.caseRevision += 1;
      state.cases = state.cases.map((item) => item.id === caseItem.id ? data.case : item);
      await applySelectedCase(data.case);
      renderAllCaseLists();
      await refreshMessages(caseItem.id);
    }).catch((error) => reportActionError(error, summary)).finally(() => { button.disabled = false; });
  });
  $('.document-edit-form', summary)?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    void submitAdminForm(form, async () => {
      const value = (name) => form.elements.namedItem(name).value;
      const data = await api(casePath(caseItem.id, '/details'), {
        method: 'PATCH',
        body: JSON.stringify({
          caseType: value('caseType'),
          caseTitle: value('caseTitle'),
          caseSummary: value('caseSummary'),
          documentCase: value('documentCase'),
          documentOfficial: value('documentOfficial'),
          documentContent: value('documentContent')
        })
      });
      if (!data.case?.id) throw new Error('사건 공문 저장 결과가 완전하지 않습니다. 새로고침하여 확인해 주세요.');
      state.caseRevision += 1;
      state.cases = state.cases.map((item) => item.id === data.case.id ? data.case : item);
      await applySelectedCase(data.case);
      renderCaseDetail(root, data.case, isAdmin);
      renderAllCaseLists();
      inlineNotice($('[data-slot="caseSummary"]', root), '사건 공문이 저장되었습니다', 'documentEditStatus');
    });
  });
  const fileForm = $('.document-file-form', summary);
  fileForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = fileForm.elements.namedItem('file');
    const file = input.files?.[0];
    if (!file) return;
    void submitAdminForm(fileForm, async () => {
      await uploadStaffFile(casePath(caseItem.id, '/files'), file);
      fileForm.reset();
      await loadDocumentFiles(summary, caseItem);
      inlineNotice(fileForm, '파일을 올렸습니다. 국민이 사건 공문을 조회할 때 열 수 있습니다.', 'documentFileStatus');
    });
  });
  summary.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-action="deleteDocumentFile"]');
    if (!button || !summary.contains(button)) return;
    button.disabled = true;
    api(casePath(caseItem.id, '/files'), postOptions({ action: 'delete', fileId: button.dataset.fileId }))
      .then(() => loadDocumentFiles(summary, caseItem))
      .catch((error) => reportActionError(error, summary))
      .finally(() => { button.disabled = false; });
  });
  if (fileForm) void loadDocumentFiles(summary, caseItem);
  renderMedia(media, caseItem);
  const statementChat = $('[data-slot="statementConversation"]', media);
  if (statementChat) conversation.classList.add('hidden');
  renderConversation(statementChat || conversation, caseItem);
  updateSummary(caseItem);
}

function updateSummary(caseItem) {
  const badge = $('[data-slot="caseStatus"]', state.detailRoot);
  if (badge) { badge.textContent = caseStatus(caseItem); badge.className = `status ${statusClass(caseItem)}`; }
  const statementBadge = $('[data-slot="statementStatusBadge"]', state.callRoot);
  if (statementBadge) statementBadge.textContent = caseStatus(caseItem);
  const approve = $('[data-action="approve"]', state.detailRoot);
  if (approve) approve.hidden = caseItem.status !== 'pending';
}

async function applySelectedCase(caseItem) {
  if (state.currentCase?.id !== caseItem.id) return;
  const oldStatus = state.currentCase.status;
  state.currentCase = caseItem;
  updateSummary(caseItem);
  updateConversationControls(state.conversation);
  if (caseItem.status === 'closed' && state.videoSession?.caseId === caseItem.id) await state.videoSession.disconnect();
  renderMediaState();
  // interviewStatus is a badge only, never a reason to select a different case.
}

function getVideoSession() {
  if (!state.videoSession) {
    if (!window.ReportVideoSession) throw new Error('영상 제어가 아직 로드되지 않았습니다. 새로고침한 뒤 다시 시도해 주세요.');
    state.videoSession = new window.ReportVideoSession({
      getToken: (caseId) => {
        requireOpenRoot(caseId, state.callRoot);
        return api(casePath(caseId, '/agora-token'), { method: 'POST' });
      },
      onChange: () => { renderMediaState(); void endStatementIfCallStopped(); },
      onError: (error) => { controllerErrors.add(error); renderMediaState(); }
    });
  }
  return state.videoSession;
}

function showMediaError(error) {
  if (error?.name === 'AbortError') return;
  if (!controllerErrors.has(error)) state.mediaError = errorText(error);
  renderMediaState();
}

let cameraPreviewStream = null;

function stopCameraPreview() {
  const stream = cameraPreviewStream;
  cameraPreviewStream = null;
  stream?.getTracks().forEach((track) => track.stop());
  state.callRoot?.querySelector('[data-camera-preview]')?.remove();
}

async function previewSelectedCamera(deviceId, root, caseId) {
  stopCameraPreview();
  const stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: deviceId } }, audio: false });
  if (!isCurrentRoot(caseId, root) || state.videoSession?.tracks.has('video')) {
    stream.getTracks().forEach((track) => track.stop());
    return;
  }
  const player = $('[data-slot="localPlayer"]', root);
  if (!player) {
    stream.getTracks().forEach((track) => track.stop());
    return;
  }
  cameraPreviewStream = stream;
  const video = document.createElement('video');
  video.muted = true;
  video.autoplay = true;
  video.playsInline = true;
  video.setAttribute('data-camera-preview', 'true');
  video.srcObject = stream;
  player.replaceChildren(video);
  video.play?.().catch(() => {});
}

function renderMedia(root, caseItem) {
  stopCameraPreview();
  state.callRoot = root;
  root.dataset.caseId = String(caseItem.id);
  const staff = Boolean(state.me?.user);
  root.innerHTML = `<div class="section-heading"><h2>온라인 조서</h2></div>
    <div class="media-grid statement-layout"><div class="media-controls">
      <div data-slot="videoGrid" class="video-grid video-pair">
        <p class="visually-hidden" data-slot="statementLive" role="status"></p>
        <div class="video-tile"><div data-slot="localVideoSlot" class="video-slot"><div data-slot="localPlayer" class="video-player"></div></div><div data-slot="localLabel" class="video-label">내 화면（카메라／마이크 꺼짐）</div></div>
        <div data-slot="remotePlaceholder" class="video-tile"><div class="video-slot video-placeholder"><p>${staff ? '국민의 영상을 기다리는 중' : '온라인 조서 카메라를 켜는 중'}</p></div><div class="video-label">상대（아직 전송되지 않음）</div></div>
      </div>
      <p data-slot="callStatus" class="call-status" role="status" aria-live="polite"></p>
      <p data-slot="recordingNotice" class="recording-notice">녹화는 아직 켜지지 않음</p>
      <p class="muted">이 페이지는 자동으로 녹화하지 않습니다. 녹화는 별도로 확인하고 명확한 동의를 받은 뒤에만 사용할 수 있습니다.</p>
      <div data-slot="mediaError" class="notice error" role="status" aria-live="polite" hidden></div>
      ${staff ? `<div class="camera-picker" data-slot="cameraPicker">
        <button type="button" class="camera-select" data-action="chooseCamera" aria-haspopup="listbox" aria-expanded="false">
          <span class="camera-select-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M9 7.5 10.2 6h3.6L15 7.5h2.2A1.8 1.8 0 0 1 19 9.3v7.4a1.8 1.8 0 0 1-1.8 1.8H6.8A1.8 1.8 0 0 1 5 16.7V9.3a1.8 1.8 0 0 1 1.8-1.8H9Zm3 2.2a3.1 3.1 0 1 0 0 6.2 3.1 3.1 0 0 0 0-6.2Z"/></svg></span>
          <span data-slot="cameraName">카메라 선택</span>
          <span class="camera-select-chevron" aria-hidden="true"></span>
        </button>
        <ul class="camera-menu" data-slot="cameraMenu" role="listbox" hidden></ul>
      </div>` : ''}
      <div class="button-row">
        <button type="button" data-action="joinCall" class="warning">${staff ? '회의 참가' : '온라인 조서 시작'}</button>
        <button type="button" data-action="toggleVideo" class="secondary" aria-pressed="false">켜기카메라</button>
        <button type="button" data-action="toggleAudio" class="secondary" aria-pressed="false">켜기마이크</button>
        <button type="button" data-action="retryMedia" class="secondary" hidden>영상 다시 시도</button>
        <button type="button" data-action="resumeAudio" class="secondary">소리 재생</button>
      </div>
    </div>
    <aside class="statement-dossier">
      <section class="statement-docs">
        <h3>사건공문</h3>
        ${staff ? '' : '<button type="button" data-action="showPresetDocument" class="secondary">공문 보기</button><div data-slot="presetDocument" hidden></div>'}
        <div data-slot="statementFiles"></div>
        <div data-slot="statementPreview" class="statement-preview" hidden></div>
      </section>
      <section data-slot="statementConversation" class="statement-messages"></section>
    </aside></div>`;
  const mediaAction = (operation) => runMediaAction(caseItem.id, root, operation).catch(showMediaError);
  $('[data-action="joinCall"]', root)?.addEventListener('click', () => mediaAction(() => staff ? watchCall(caseItem.id, root) : joinCall(caseItem.id, true, false, root)));
  $('[data-action="leaveCall"]', root)?.addEventListener('click', () => mediaAction(() => leaveCall(caseItem.id, true)));
  for (const [action, kind] of [['toggleVideo', 'video'], ['toggleAudio', 'audio']]) {
    $(`[data-action="${action}"]`, root).addEventListener('click', () => mediaAction(async () => {
      const session = getVideoSession();
      const enabled = !session.tracks.has(kind);
      if (enabled && kind === 'video') stopCameraPreview();
      if (enabled) await session.connect(caseItem.id, root);
      await session.setDevice(kind, enabled);
      if (!staff) await updateStatementStatus(caseItem.id, session.hasLocalMedia);
    }));
  }
  $('[data-action="retryMedia"]', root).addEventListener('click', () => mediaAction(() => staff
    ? watchCall(caseItem.id, root) : joinCall(caseItem.id, true, false, root)));
  const cameraButton = $('[data-action="chooseCamera"]', root);
  const cameraMenu = $('[data-slot="cameraMenu"]', root);
  if (cameraButton && cameraMenu && root.dataset.cameraBound !== '1') {
    root.dataset.cameraBound = '1';
    root.addEventListener('click', (event) => {
      const menu = $('[data-slot="cameraMenu"]', root);
      const button = $('[data-action="chooseCamera"]', root);
      if (!menu || menu.hidden || event.target.closest('[data-slot="cameraPicker"]')) return;
      menu.hidden = true;
      button?.setAttribute('aria-expanded', 'false');
    });
  }
  cameraButton?.addEventListener('click', () => {
    if (cameraMenu.hidden) {
      getVideoSession().listCameras().then((cameras) => {
        if (!isCurrentRoot(caseItem.id, root)) return;
        const current = state.videoSession?.preferredCameraId || '';
        cameraMenu.replaceChildren();
        cameras.forEach((camera) => {
          const item = document.createElement('li');
          const option = document.createElement('button');
          option.type = 'button';
          option.setAttribute('role', 'option');
          option.dataset.deviceId = camera.deviceId;
          option.setAttribute('aria-selected', camera.deviceId === current ? 'true' : 'false');
          option.textContent = camera.label;
          option.addEventListener('click', (event) => {
            event.stopPropagation?.();
            cameraMenu.hidden = true;
            cameraButton.setAttribute('aria-expanded', 'false');
            const deviceId = option.dataset.deviceId;
            const label = option.textContent.trim();
            mediaAction(async () => {
              const session = getVideoSession();
              await session.useCamera(deviceId, label);
              if (!session.tracks.has('video')) await previewSelectedCamera(deviceId, root, caseItem.id);
            });
          });
          item.appendChild(option);
          cameraMenu.appendChild(item);
        });
        cameraMenu.hidden = false;
        cameraButton.setAttribute('aria-expanded', 'true');
      }).catch(showMediaError);
      return;
    }
    cameraMenu.hidden = true;
    cameraButton.setAttribute('aria-expanded', 'false');
  });
  $('[data-action="resumeAudio"]', root).addEventListener('click', () => {
    if (!isCurrentRoot(caseItem.id, root)) return;
    // Do not queue: audio.play() must execute inside this user gesture.
    const session = state.videoSession;
    if (!session) return;
    session.resumeAudio().catch(showMediaError);
  });
  bindStatementFiles(root, caseItem);
  $('[data-action="showPresetDocument"]', root)?.addEventListener('click', () => {
    const slot = $('[data-slot="presetDocument"]', root);
    if (!slot) return;
    slot.hidden = false;
    slot.textContent = '공문을 불러오는 중';
    api('/api/preset-documents/lookup').then((data) => {
      if (!slot.isConnected || root.dataset.caseId !== String(caseItem.id)) return;
      if (!data.preset) {
        slot.textContent = '이 사건 번호에는 아직 공문이 없습니다';
        return;
      }
      slot.innerHTML = presetSheetMarkup(data.preset);
      slot.addEventListener('click', (event) => {
        const button = event.target.closest?.('[data-preset-file]');
        if (!button || !slot.contains(button)) return;
        const file = (data.preset.files || []).find((item) => item.id === button.dataset.presetFile);
        if (file) showStatementPreview(slot, file);
      });
    }).catch((error) => {
      if (slot.isConnected) slot.textContent = errorText(error);
    });
  });
  const statementFiles = $('[data-slot="statementFiles"]', root);
  if (statementFiles) statementFiles.innerHTML = statementTableMarkup(caseItem, []);
  void loadStatementFiles(root, caseItem);
  renderMediaState();
}

function renderMediaState() {
  const root = state.callRoot;
  if (!isCurrentRoot(state.currentCase?.id, root)) return;
  const session = state.videoSession;
  const same = session?.caseId === state.currentCase.id;
  const connected = Boolean(same && session.connected);
  const busy = state.mediaPending || Boolean(session?.busy);
  const open = state.currentCase.status !== 'closed';
  // Failed connect cleans caseId/root before reporting its error.
  const error = state.mediaError || ((same || session?.caseId === null) && session.lastError ? errorText(session.lastError) : '');
  const placeholder = $('[data-slot="remotePlaceholder"]', root);
  // CSS's .video-tile display rules must not make a hidden waiting tile visible.
  placeholder?.classList.toggle('hidden', Boolean(placeholder.hidden));
  const status = $('[data-slot="callStatus"]', root);
  if (status) status.textContent = !open ? '사건이 종결되어 영상이 연결되지 않았습니다.' :
    session?.status === 'disconnecting' ? '연결을 끊는 중…' :
    same && session.status === 'reconnecting' ? '네트워크가 잠시 끊겼습니다. 다시 연결하는 중…' :
    same && session.status === 'connecting' ? '영상 연결 중…' :
    error ? (connected ? '연결은 유지되고 있습니다. 일부 기능에 오류가 있습니다. 아래 설명을 확인해 주세요.' : '영상 연결에 실패했습니다. 다시 시도해 주세요.') :
    connected ? (placeholder?.hidden ? '연결되었습니다. 상대의 영상／음성을 받는 중입니다.' : '연결되었습니다. 상대의 영상／음성을 기다리는 중입니다.') : '아직 연결되지 않았습니다.';
  const recording = $('[data-slot="recordingNotice"]', root);
  if (recording) recording.textContent = connected ? '영상 조서 진행 중｜녹화는 아직 켜지지 않음' : '녹화는 아직 켜지지 않음';
  const citizenCallLive = Boolean(state.me?.user || (same && (session.connected || session.hasLocalMedia || ['connecting', 'reconnecting', 'disconnecting'].includes(session.status))));
  const statementLive = open && state.currentCase.interviewStatus === 'active' && citizenCallLive;
  const statementStatus = $('[data-slot="statementLive"]', root);
  if (statementStatus && statementStatus.textContent !== (statementLive ? '온라인 조서 중' : '')) {
    statementStatus.textContent = statementLive ? '온라인 조서 중' : '';
  }
  syncStatementMarquee(root, statementLive);
  const errorNode = $('[data-slot="mediaError"]', root);
  if (errorNode) { errorNode.textContent = error ? `${error} 브라우저 권한을 확인한 뒤 다시 시도해 주세요. 장치는 따로 켜고 끌 수 있습니다.` : ''; errorNode.hidden = !error; }
  for (const [action, kind, label] of [['toggleVideo', 'video', '카메라'], ['toggleAudio', 'audio', '마이크']]) {
    const button = $(`[data-action="${action}"]`, root);
    const enabled = Boolean(same && session.tracks.has(kind));
    if (button) { button.textContent = `${enabled ? '끄기' : '켜기'}${label}`; button.setAttribute('aria-pressed', String(enabled)); button.disabled = busy || !open; }
  }
  const start = $('[data-action="joinCall"]', root);
  if (start) start.disabled = busy || !open || Boolean(connected && session.tracks.has('video') && session.tracks.has('audio'));
  const stop = $('[data-action="leaveCall"]', root);
  if (stop) stop.disabled = busy || !(connected || state.currentCase.interviewStatus === 'active');
  const retry = $('[data-action="retryMedia"]', root);
  if (retry) { retry.hidden = !error; retry.disabled = busy || !open; }
  const audio = $('[data-action="resumeAudio"]', root);
  if (audio) { audio.disabled = !connected; audio.textContent = session?.audioBlocked ? '소리 재생（브라우저가 차단함）' : '소리 재생'; }
  const cameraName = $('[data-slot="cameraName"]', root);
  if (cameraName) cameraName.textContent = session?.cameraLabel || '카메라 선택';
  const cameraSelect = $('[data-action="chooseCamera"]', root);
  if (cameraSelect) cameraSelect.disabled = busy || !open;
  const label = $('[data-slot="localLabel"]', root);
  const videoOn = Boolean(same && session.tracks.has('video'));
  const previewing = Boolean(cameraPreviewStream) && !videoOn;
  if (label) label.textContent = `내 화면（카메라 ${videoOn ? '켜짐' : previewing ? '미리보기' : '꺼짐'}／마이크 ${same && session.tracks.has('audio') ? '켜짐' : '꺼짐'}）`;
}

function syncStatementMarquee(root, visible) {
  const grid = $('[data-slot="videoGrid"]', root);
  if (!grid) return;
  for (const slot of grid.querySelectorAll('.video-slot')) {
    const current = $('.statement-marquee', slot);
    if (!visible) {
      current?.remove();
      continue;
    }
    if (current) continue;
    const bar = document.createElement('div');
    bar.className = 'statement-marquee';
    bar.setAttribute('aria-hidden', 'true');
    const track = document.createElement('div');
    track.className = 'statement-marquee-track';
    for (let index = 0; index < 8; index += 1) {
      const item = document.createElement('span');
      item.textContent = '온라인 조서 중';
      track.appendChild(item);
    }
    bar.appendChild(track);
    slot.appendChild(bar);
    runStatementMarquee(track);
  }
}

function runStatementMarquee(track) {
  const nextFrame = track.ownerDocument?.defaultView?.requestAnimationFrame?.bind(track.ownerDocument.defaultView);
  if (!nextFrame) return;
  let offset = 0;
  let last = 0;
  const tick = (now) => {
    if (!track.isConnected) return;
    const distance = track.scrollWidth / 2;
    if (last && distance > 0) {
      offset = (offset + ((now - last) / 1000) * 70) % distance;
      track.style.transform = `translateX(${-offset}px)`;
    }
    last = now;
    nextFrame(tick);
  };
  nextFrame(tick);
}

function runMediaAction(caseId, root, operation) {
  return enqueueWorkflow(async () => {
    requireOpenRoot(caseId, root);
    state.mediaPending = true;
    renderMediaState();
    try { return await operation(); } finally { state.mediaPending = false; renderMediaState(); }
  });
}

async function watchCall(caseId, root = state.callRoot) {
  requireOpenRoot(caseId, root);
  await getVideoSession().connect(caseId, root);
}

// Compatibility wrappers; all media ownership stays in ReportVideoSession.
async function joinCall(caseId, markStatement = false, _unused = false, root = state.callRoot) {
  requireOpenRoot(caseId, root);
  const session = getVideoSession();
  await session.connect(caseId, root);
  let mediaFailure;
  try { await session.publishBoth(); } catch (error) { mediaFailure = error; }
  if (markStatement && !state.me?.user && session.hasLocalMedia) {
    try { await updateStatementStatus(caseId, true); } catch (error) {
      if (!mediaFailure) throw error;
      showMediaError(error);
    }
  }
  if (mediaFailure) throw mediaFailure;
}

async function leaveCall(caseId, markStatement = false) {
  if (state.videoSession?.caseId === caseId) await state.videoSession.disconnect();
  if (markStatement && !state.me?.user) await updateStatementStatus(caseId, false);
  state.mediaError = '';
  renderMediaState();
}

async function disconnectCurrent() {
  const caseId = state.currentCase?.id;
  const citizenActive = !state.me?.user && state.currentCase?.status !== 'closed' &&
    (state.videoSession?.connected || state.currentCase?.interviewStatus === 'active');
  if (state.videoSession) await state.videoSession.disconnect();
  if (caseId && citizenActive) await updateStatementStatus(caseId, false);
}

let statementRelease = null;

function endStatementIfCallStopped() {
  const caseItem = state.currentCase;
  const session = state.videoSession;
  if (state.me?.user || !caseItem || caseItem.status === 'closed' || caseItem.interviewStatus !== 'active') return;
  if (!session || session.caseId !== caseItem.id || session.connected || session.hasLocalMedia) return;
  if (['connecting', 'reconnecting', 'disconnecting'].includes(session.status) || statementRelease) return;
  const caseId = caseItem.id;
  statementRelease = updateStatementStatus(caseId, false)
    .catch((error) => { if (state.currentCase?.id === caseId) showMediaError(error); })
    .finally(() => { statementRelease = null; });
  return statementRelease;
}

function endStatementOnPageExit() {
  const caseItem = state.currentCase;
  if (state.me?.user || !caseItem || caseItem.status === 'closed' || caseItem.interviewStatus !== 'active') return undefined;
  return fetch(casePath(caseItem.id, '/statement'), {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', keepalive: true,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: false })
  }).catch(() => {});
}

async function updateStatementStatus(caseId, active) {
  const data = await api(casePath(caseId, '/statement'), postOptions({ active }));
  if (!data.case || data.case.id !== caseId) throw new Error('조서 상태 갱신 결과가 완전하지 않습니다. 다시 시도해 주세요.');
  state.caseRevision += 1;
  if (state.currentCase?.id === caseId) {
    state.currentCase = data.case;
    updateSummary(data.case);
    renderMediaState();
  }
}

function validConversation(context) {
  return Boolean(context && context === state.conversation && context.version === state.viewVersion &&
    context.root.isConnected && context.root.dataset.caseId === String(context.caseId) && state.currentCase?.id === context.caseId);
}

function renderConversation(root, caseItem) {
  root.dataset.caseId = String(caseItem.id);
  root.innerHTML = `<div class="section-heading"><h2>사건 메시지</h2></div>
    <div class="chat-log" role="log" aria-label="사건 메시지" aria-live="polite" style="overflow-anchor:none"></div>
    <div data-slot="conversationPollError" class="notice error" role="status" hidden></div>
    <form class="message-form"><textarea name="body" placeholder="메시지 입력" aria-label="메시지" required></textarea><button type="submit">보내기</button></form>`;
  const context = { caseId: caseItem.id, version: state.viewVersion, root, events: new Map(), nodes: new Map(), polling: null, sending: false };
  state.conversation = context;
  $('.message-form', root).addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validConversation(context) || context.sending) return;
    const form = event.currentTarget;
    const input = form.elements.namedItem('body');
    const original = input.value;
    if (!original.trim()) return;
    context.sending = true;
    updateConversationControls(context);
    inlineNotice(form, '');
    try {
      await postMessage(caseItem.id, original.trim(), context);
      if (validConversation(context) && input.value === original) input.value = '';
    } catch (error) { if (validConversation(context)) reportActionError(error, form); }
    finally { context.sending = false; updateConversationControls(context); }
  });
  updateConversationControls(context);
  startMessagePolling(caseItem.id);
  void refreshMessages(caseItem.id);
}

function updateConversationControls(context) {
  if (!validConversation(context)) return;
  const submit = $('.message-form button[type="submit"]', context.root);
  if (submit) { submit.disabled = context.sending; submit.textContent = context.sending ? '전송 중…' : '보내기'; }
}

function eventKey(kind, item) { return `${kind}:${item.id}`; }

function mergeConversation(context, messages = [], files = []) {
  if (!validConversation(context)) return;
  let changed = false;
  for (const [kind, items] of [['message', messages], ['file', files]]) {
    for (const item of items) {
      if (!item?.id || (item.caseId && item.caseId !== context.caseId)) continue;
      const key = eventKey(kind, item);
      if (context.events.has(key)) continue;
      context.events.set(key, { key, kind, item });
      changed = true;
    }
  }
  if (!changed) return;
  const log = $('.chat-log', context.root);
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 64;
  const viewportTop = log.getBoundingClientRect().top;
  const anchor = [...log.children].find((node) => node.getBoundingClientRect().bottom > viewportTop);
  const anchorTop = anchor?.getBoundingClientRect().top;
  const scrollTop = log.scrollTop;
  const events = [...context.events.values()].sort((a, b) =>
    ((Date.parse(a.item.createdAt) || 0) - (Date.parse(b.item.createdAt) || 0)) || a.key.localeCompare(b.key));
  events.forEach((event, index) => {
    let node = context.nodes.get(event.key);
    if (!node) {
      node = event.kind === 'message' ? messageElement(event.item) : fileElement(event.item);
      context.nodes.set(event.key, node);
    }
    if (log.children[index] !== node) log.insertBefore(node, log.children[index] || null);
  });
  if (atBottom) log.scrollTop = log.scrollHeight;
  else log.scrollTop = anchor ? scrollTop + anchor.getBoundingClientRect().top - anchorTop : scrollTop;
}

function messageElement(message) {
  const mine = state.me?.user ? ['agent', 'admin'].includes(message.senderType) : message.senderType === 'citizen';
  const item = document.createElement('div');
  item.className = `message ${mine ? 'mine' : ''} ${message.senderType === 'system' ? 'system' : ''}`;
  item.innerHTML = `<small>${escapeHtml(displaySenderName(message))} · ${escapeHtml(formatTime(message.createdAt))}</small><div>${escapeHtml(displayMessage(message.body))}</div>`;
  return item;
}

function safeFileUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().startsWith('#')) return null;
  try {
    const url = new URL(value, window.location.origin);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch (_) { return null; }
}

function formatSize(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size < 0) return '크기 없음';
  return size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(2)} MiB` : size >= 1024 ? `${(size / 1024).toFixed(1)} KiB` : `${size} B`;
}

function fileElement(file) {
  const item = document.createElement('div');
  item.className = 'message file-message file-item';
  const url = safeFileUrl(file.url);
  const name = escapeHtml(file.originalName || '첨부');
  item.innerHTML = `${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${name}</a>` : `<strong>${name}</strong><span>（링크가 잘못되어 열 수 없습니다）</span>`}
    <div class="muted">${escapeHtml(formatSize(file.size))} · 올린 사람: ${escapeHtml(file.uploadedBy || '미제공')} · ${escapeHtml(formatTime(file.createdAt))}</div>`;
  return item;
}

async function postMessage(caseId, body, context = state.conversation) {
  if (!validConversation(context) || context.caseId !== caseId) throw new Error('사건이 바뀌어 메시지가 전송되지 않았습니다.');
  const { message } = await api(casePath(caseId, '/messages'), postOptions({ body }));
  if (!message?.id) throw new Error('메시지 전송 결과가 완전하지 않습니다. 기록을 확인한 뒤 다시 시도해 주세요.');
  mergeConversation(context, [message]);
}

function startMessagePolling(caseId) {
  clearInterval(state.messagePollTimer);
  state.messagePollTimer = setInterval(() => { void refreshMessages(caseId); }, 2500);
}

function refreshMessages(caseId) {
  const context = state.conversation;
  if (!validConversation(context) || context.caseId !== caseId) return Promise.resolve();
  if (context.polling) return context.polling;
  const request = async () => {
    try {
      const data = await api(casePath(caseId, '/messages'));
      if (!validConversation(context)) return;
      if (!Array.isArray(data.messages)) throw new Error('메시지 응답 형식이 잘못되었습니다.');
      mergeConversation(context, data.messages, []);
      inlineNotice(context.root, '', 'conversationPollError');
    } catch (error) {
      if (validConversation(context)) inlineNotice(context.root, errorText(error), 'conversationPollError');
    }
  };
  context.polling = request().catch((error) => {
    if (validConversation(context)) inlineNotice(context.root, errorText(error), 'conversationPollError');
  }).finally(() => { context.polling = null; });
  return context.polling;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('파일을 읽지 못했습니다.'));
    reader.onabort = () => reject(new Error('파일 읽기가 취소되었습니다.'));
    reader.readAsDataURL(file);
  });
}

async function uploadStaffFile(scopeUrl, file, extra = {}) {
  if (!file || !Number.isFinite(file.size) || file.size <= 0) throw new Error('빈 파일은 올릴 수 없습니다.');
  if (file.size > 20 * 1024 * 1024) throw new Error('파일당 상한은 20 MB입니다.');
  const mimeType = file.type || 'application/octet-stream';
  const ticket = await api(scopeUrl, postOptions({ action: 'ticket', fileName: file.name, mimeType, size: file.size, ...extra }));
  if (ticket.mode === 'signed') {
    const uploaded = await fetch(ticket.signedUrl, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ticket.token}`, 'Content-Type': mimeType, 'x-upsert': 'false' },
      body: file
    });
    if (!uploaded.ok) throw new Error('파일 업로드에 실패했습니다. 다시 시도해 주세요.');
    const done = await api(scopeUrl, postOptions({ action: 'complete', storedName: ticket.storedName, fileName: file.name, mimeType, size: file.size, ...extra }));
    if (!done.file?.id) throw new Error('업로드 결과가 완전하지 않습니다. 첨부 기록을 확인한 뒤 다시 시도해 주세요.');
    return done.file;
  }
  if (ticket.mode === 'multipart') {
    const body = new FormData();
    body.append('file', file, file.name);
    Object.entries(extra).forEach(([key, value]) => {
      if (value != null && value !== '') body.append(key, String(value));
    });
    const response = await fetch(ticket.uploadUrl, { method: 'POST', body, credentials: 'same-origin' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || '파일 업로드 실패');
    if (!data.file?.id) throw new Error('업로드 결과가 완전하지 않습니다. 첨부 기록을 확인한 뒤 다시 시도해 주세요.');
    return data.file;
  }
  throw new Error('업로드를 시작할 수 없습니다.');
}

function previewableImage(file) {
  const mime = String(file.mimeType || '').toLowerCase();
  const name = String(file.originalName || '').toLowerCase();
  return mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/.test(name);
}

function statementField(value) {
  const text = String(value || '').trim();
  return text || '미제공';
}

function presetSheetMarkup(preset) {
  const files = Array.isArray(preset.files) ? preset.files : [];
  const attachments = files.length ? files.map((file) => {
    const name = escapeHtml(file.originalName || '첨부');
    return `<button type="button" class="statement-file-link" data-preset-file="${escapeHtml(file.id)}">${name}</button>`;
  }).join('<br>') : '첨부 없음';
  return `<div class="statement-table-wrap"><table class="statement-table"><thead><tr><th>사건번호</th><th>사건</th><th>공문</th><th>내용</th><th>첨부</th></tr></thead><tbody><tr><td>${escapeHtml(preset.caseNumber || '')}</td><td>${escapeHtml(statementField(preset.documentCase))}</td><td>${escapeHtml(statementField(preset.documentOfficial))}</td><td>${escapeHtml(statementField(preset.documentContent))}</td><td>${attachments}</td></tr></tbody></table></div><div data-slot="statementPreview" class="statement-preview" hidden></div>`;
}

function statementTableMarkup(caseItem, files) {
  const attachments = files.length ? files.map((file) => {
    const name = escapeHtml(file.originalName || '첨부');
    return `<button type="button" class="statement-file-link" data-statement-file="${escapeHtml(file.id)}">${name}</button>`;
  }).join('<br>') : '첨부 없음';
  return `<div class="statement-table-wrap"><table class="statement-table"><thead><tr><th>사건번호</th><th>상태</th><th>사건</th><th>공문</th><th>내용</th><th>첨부</th></tr></thead><tbody><tr><td>${escapeHtml(displayCaseNumber(caseItem))}</td><td data-slot="statementStatusBadge">${escapeHtml(caseStatus(caseItem))}</td><td>${escapeHtml(statementField(caseItem.documentCase || caseItem.caseTitle))}</td><td>${escapeHtml(statementField(caseItem.documentOfficial))}</td><td>${escapeHtml(statementField(caseItem.documentContent || caseItem.caseSummary))}</td><td>${attachments}</td></tr></tbody></table></div>`;
}

function showStatementPreview(root, file) {
  const preview = $('[data-slot="statementPreview"]', root);
  if (!preview) return;
  const url = safeFileUrl(file?.url);
  preview.hidden = false;
  const name = escapeHtml(file?.originalName || '공문');
  if (!url) {
    preview.innerHTML = '<p class="muted">이 파일은 미리 볼 수 없습니다</p>';
    return;
  }
  preview.innerHTML = previewableImage(file)
    ? `<img src="${escapeHtml(url)}" alt="${name}">`
    : `<iframe src="${escapeHtml(url)}" title="${name}"></iframe>`;
}

function bindStatementFiles(root, caseItem) {
  root.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-statement-file]');
    if (!button || !root.contains(button) || root.dataset.caseId !== String(caseItem.id)) return;
    const file = (root.statementFileList || []).find((item) => item.id === button.dataset.statementFile);
    if (file) showStatementPreview(root, file);
  });
}

async function loadStatementFiles(root, caseItem) {
  const slot = $('[data-slot="statementFiles"]', root);
  if (!slot || root.dataset.caseId !== String(caseItem.id)) return;
  try {
    const data = await api(casePath(caseItem.id, '/files'));
    if (state.currentCase?.id !== caseItem.id || !slot.isConnected) return;
    const files = (Array.isArray(data.files) ? data.files : []).filter((file) => file.kind !== 'recording');
    const previous = (root.statementFileList || []).map((file) => file.id).join();
    root.statementFileList = files;
    if (previous !== files.map((file) => file.id).join()) slot.innerHTML = statementTableMarkup(state.currentCase || caseItem, files);
  } catch (error) {
    if (slot.isConnected) slot.innerHTML = `<p class="notice error">${escapeHtml(errorText(error))}</p>`;
  }
}

function documentFileMarkup(files) {
  if (!files.length) return '<p class="muted">첨부 없음</p>';
  return files.map((file) => {
    const url = safeFileUrl(file.url);
    const name = escapeHtml(file.originalName || '첨부');
    return `<div class="document-file-row">${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${name}</a>` : `<strong>${name}</strong>`}<span class="muted">${escapeHtml(formatSize(file.size))}</span><button type="button" class="secondary" data-action="deleteDocumentFile" data-file-id="${escapeHtml(file.id)}">삭제</button></div>`;
  }).join('');
}

async function loadDocumentFiles(root, caseItem) {
  const slot = $('[data-slot="documentFiles"]', root);
  if (!slot) return;
  try {
    const data = await api(casePath(caseItem.id, '/files'));
    if (state.currentCase?.id !== caseItem.id || !slot.isConnected) return;
    slot.innerHTML = documentFileMarkup(Array.isArray(data.files) ? data.files : []);
  } catch (error) {
    if (slot.isConnected) slot.innerHTML = `<p class="notice error">${escapeHtml(errorText(error))}</p>`;
  }
}

async function uploadVideo(caseId, file, fileName, _kind = 'upload', context = state.conversation) {
  if (!file || !Number.isFinite(file.size) || file.size > MAX_UPLOAD_BYTES) throw new Error('파일당 상한은 3 MiB입니다. 파일을 줄인 뒤 다시 올려 주세요.');
  if (!file.size) throw new Error('빈 파일은 올릴 수 없습니다.');
  if (!validConversation(context) || context.caseId !== caseId || state.currentCase.status === 'closed') throw new Error('사건이 종결되었거나 바뀌어 업로드할 수 없습니다.');
  const dataUrl = await readFileAsDataUrl(file);
  if (!validConversation(context) || state.currentCase.status === 'closed') throw new Error('사건이 바뀌었거나 업로드할 수 없어 파일이 전송되지 않았습니다.');
  const { file: saved } = await api(casePath(caseId, '/files'), postOptions({
    dataUrl, fileName, mimeType: file.type || 'application/octet-stream', size: file.size, kind: 'upload'
  }));
  if (!saved?.id) throw new Error('업로드 결과가 완전하지 않습니다. 첨부 기록을 확인한 뒤 다시 시도해 주세요.');
  mergeConversation(context, [], [saved]);
}

function loadCases() {
  if (!state.me?.user) return Promise.resolve();
  if (state.caseLoad) return state.caseLoad;
  const revision = state.caseRevision;
  const identity = state.me.user;
  const request = async () => {
    const data = await api('/api/cases');
    if (!Array.isArray(data.cases)) throw new Error('사건 목록 응답 형식이 잘못되었습니다.');
    await enqueueWorkflow(async () => {
      if (identity !== state.me?.user || revision !== state.caseRevision) return;
      state.cases = data.cases;
      renderCaseShell($('#staffWorkspace'), state.cases, false);
      if (state.me.user.role === 'admin') renderCaseShell($('#adminWorkspace'), state.cases, true);
      const selected = state.cases.find((item) => item.id === state.currentCase?.id);
      if (selected) await applySelectedCase(selected);
      // No initial selection, no active-case jumping and no detail reconstruction.
      inlineNotice($('#staffWorkspace'), '', 'caseLoadError');
      inlineNotice($('#adminWorkspace'), '', 'caseLoadError');
    });
    if (identity === state.me?.user && state.me.user.role === 'admin' && adminSection() === 'cases') await renderAdminTools();
  };
  state.caseLoad = request().finally(() => { state.caseLoad = null; });
  return state.caseLoad;
}

function refreshCaseLists() { return loadCases(); }

function startCasePolling() {
  clearInterval(state.casePollTimer);
  state.casePollTimer = setInterval(() => { refreshCaseLists().catch(renderAdminLoadError); }, 3000);
}

function renderAdminLoadError(error) {
  const root = state.me?.user?.role === 'admin' ? $('#adminWorkspace') : $('#staffWorkspace');
  root?.classList.remove('hidden');
  inlineNotice(root, `관리자 자료를 불러오지 못했습니다: ${errorText(error)} 시스템이 다시 시도합니다.`, 'caseLoadError');
  if (root && !$('[data-action="resetStaffSession"]', root)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = 'resetStaffSession';
    button.textContent = '다시 로그인';
    button.className = 'secondary';
    button.addEventListener('click', () => resetStaffSession().catch((failure) => reportActionError(failure, root)));
    root.appendChild(button);
  }
}

function tabOwnsSession() {
  try { return sessionStorage.getItem(TAB_SESSION_KEY) === '1'; }
  catch (_error) { return false; }
}

function markTabSession() {
  try { sessionStorage.setItem(TAB_SESSION_KEY, '1'); }
  catch (_error) { /* 비공개 모드에서는 탭 표시를 저장할 수 없어 다음에 다시 로그인을 요구합니다. */ }
}

function clearTabSession() {
  try { sessionStorage.removeItem(TAB_SESSION_KEY); }
  catch (_error) { /* 위와 같습니다. */ }
}

async function endBrowserLogin() {
  const hadStaff = Boolean(state.me?.user);
  clearTabSession();
  stopIpVisitAlerts();
  state.me = null;
  state.currentCase = null;
  state.citizenCases = [];
  await api(hadStaff ? '/api/staff/logout' : '/api/citizen/logout', { method: 'POST' });
}

function resetStaffSession() {
  return enqueueWorkflow(async () => {
    await disconnectCurrent();
    clearTabSession();
    await api('/api/staff/logout', { method: 'POST' });
    clearInterval(state.casePollTimer);
    clearInterval(state.messagePollTimer);
    stopIpVisitAlerts();
    window.location.href = '/admin#admin';
  });
}

async function submitAdminForm(form, operation) {
  const button = $('button[type="submit"]', form);
  if (button.disabled) return;
  button.disabled = true;
  inlineNotice(form, '');
  try { await operation(); } catch (error) { reportActionError(error, form); }
  finally { button.disabled = false; }
}

async function renderAdminTools() {
  const root = $('#adminWorkspace');
  if (!root || $('#createUserForm', root)) return;
  const tools = document.createElement('div');
  tools.className = 'admin-grid';
  tools.innerHTML = `<div class="surface"><h2>국민 사건을 미리 추가</h2>
    <form id="createCaseForm" class="stacked-form">
      <label>성명<input name="citizenName" required></label>
      <label>주민등록번호<input name="certificateNumber" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label>
      <label>사건번호 <span class="field-hint">비워 두면 서버가 자동으로 만듭니다</span><input name="caseNumber" placeholder="예: RPT-20261015-000001"></label>
      <label>사건<input name="documentCase" placeholder="사건 칸"></label>
      <label>공문<input name="documentOfficial" placeholder="공문 칸"></label>
      <label>내용<textarea name="documentContent" placeholder="내용 칸"></textarea></label>
      <button type="submit">추가하고 바로 승인</button>
    </form></div>
    <div class="surface"><h2>상담원/관리자 추가</h2><form id="createUserForm" class="stacked-form">
      <label>표시 이름<input name="displayName" required></label><label>계정<input name="username" required></label><label>비밀번호<input name="password" type="password" autocomplete="new-password" required></label>
      <label>역할<select name="role"><option value="agent">상담원</option><option value="admin">관리자</option></select></label><button type="submit">계정 만들기</button></form></div>
    <div class="surface"><h2>계정 목록</h2><div id="userList" class="table-list"></div><button type="button" data-action="refreshUsers" class="secondary">계정 새로고침</button></div>
    <div class="surface"><h2>우선 수사 신청</h2><div id="priorityApplicationList" class="table-list"></div><button type="button" data-action="refreshPriorityApplications" class="secondary">신청 새로고침</button></div>
    <div class="surface"><h2>기본 공문</h2><p class="muted">이 공문은 사건 안의 공문과 분리되어 있습니다. 조서 중 국민이 「공문 보기」를 누르면 같은 사건번호의 이 공문을 봅니다.</p>
    <form id="presetDocumentForm" class="stacked-form">
      <label>사건번호<input name="caseNumber" required placeholder="예: RPT-20261108-A86F55"></label>
      <label>사건<input name="documentCase"></label>
      <label>공문<input name="documentOfficial"></label>
      <label>내용<textarea name="documentContent"></textarea></label>
      <label>이미지 또는 파일<input name="file" type="file"></label>
      <button type="submit">저장기본 공문</button>
    </form>
    <div id="presetDocumentList" class="table-list"></div></div>`;
  root.appendChild(tools);
  $('#createCaseForm', tools).addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    void submitAdminForm(form, async () => {
      const value = (name) => form.elements.namedItem(name).value;
      const data = await api('/api/cases', postOptions({
        citizenName: value('citizenName'),
        certificateNumber: value('certificateNumber'),
        caseNumber: value('caseNumber'),
        documentCase: value('documentCase'),
        documentOfficial: value('documentOfficial'),
        documentContent: value('documentContent')
      }));
      if (!data.case?.id) throw new Error('사전 승인 결과가 완전하지 않습니다. 새로고침하여 확인해 주세요.');
      await enqueueWorkflow(async () => {
        state.caseRevision += 1;
        const index = state.cases.findIndex((item) => item.id === data.case.id);
        if (index < 0) state.cases.unshift(data.case); else state.cases[index] = data.case;
        await applySelectedCase(data.case);
        renderAllCaseLists();
      });
      form.reset();
    });
  });
  $('#createUserForm', tools).addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    void submitAdminForm(form, async () => {
      const value = (name) => form.elements.namedItem(name).value;
      await api('/api/users', postOptions({ displayName: value('displayName'), username: value('username'), password: value('password'), role: value('role') }));
      form.reset();
      await renderUserList();
    });
  });
  $('[data-action="refreshUsers"]', tools).addEventListener('click', () => renderUserList().catch((error) => reportActionError(error, tools)));
  $('[data-action="refreshPriorityApplications"]', tools).addEventListener('click', () => renderPriorityApplicationList().catch((error) => reportActionError(error, tools)));
  $('#priorityApplicationList', tools).addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-priority-delete]');
    if (!button) return;
    button.disabled = true;
    api('/api/priority-applications/files', postOptions({ action: 'delete', applicationId: button.dataset.applicationId, fileId: button.dataset.fileId }))
      .then(() => renderPriorityApplicationList())
      .catch((error) => reportActionError(error, tools))
      .finally(() => { button.disabled = false; });
  });
  $('#priorityApplicationList', tools).addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.matches('[data-priority-upload]')) {
      event.preventDefault();
      const file = form.elements.namedItem('file').files?.[0];
      if (!file) return;
      void submitAdminForm(form, async () => {
        await uploadStaffFile('/api/priority-applications/files', file, { applicationId: form.dataset.applicationId, entryId: form.dataset.entryId });
        form.reset();
        await renderPriorityApplicationList();
      });
      return;
    }
    if (!form.matches('[data-priority-reply]')) return;
    event.preventDefault();
    void submitAdminForm(form, async () => {
      await api('/api/priority-applications/messages', postOptions({
        entryId: form.dataset.entryId,
        body: form.elements.namedItem('body').value
      }));
      form.reset();
      await renderPriorityApplicationList();
    });
  });
  $('#presetDocumentForm', tools).addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    void submitAdminForm(form, async () => {
      const value = (name) => form.elements.namedItem(name).value;
      const data = await api('/api/preset-documents', postOptions({
        caseNumber: value('caseNumber'),
        documentCase: value('documentCase'),
        documentOfficial: value('documentOfficial'),
        documentContent: value('documentContent')
      }));
      const file = form.elements.namedItem('file').files?.[0];
      if (file && data.preset?.id) await uploadStaffFile('/api/preset-documents/files', file, { presetId: data.preset.id });
      form.reset();
      await renderPresetDocuments();
    });
  });
  $('#presetDocumentList', tools).addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-preset-delete]');
    if (!button) return;
    button.disabled = true;
    api('/api/preset-documents/files', postOptions({ action: 'delete', presetId: button.dataset.presetId, fileId: button.dataset.fileId }))
      .then(() => renderPresetDocuments())
      .catch((error) => reportActionError(error, tools))
      .finally(() => { button.disabled = false; });
  });
  await renderUserList().catch((error) => reportActionError(error, tools));
  await renderPriorityApplicationList().catch((error) => reportActionError(error, tools));
  await renderPresetDocuments().catch((error) => reportActionError(error, tools));
}

async function renderPresetDocuments() {
  const list = $('#presetDocumentList');
  if (!list) return;
  const data = await api('/api/preset-documents');
  const presets = Array.isArray(data.presets) ? data.presets : [];
  list.innerHTML = presets.length ? presets.map((preset) => {
    const files = (preset.files || []).map((file) => `<div>${escapeHtml(file.originalName || '첨부')}<button type="button" class="secondary" data-preset-delete data-preset-id="${escapeHtml(preset.id)}" data-file-id="${escapeHtml(file.id)}">삭제</button></div>`).join('') || '<p class="muted">첨부 없음</p>';
    return `<article><h3>${escapeHtml(preset.caseNumber || '')}</h3><p>사건: ${escapeHtml(statementField(preset.documentCase))}</p><p>공문: ${escapeHtml(statementField(preset.documentOfficial))}</p><p>내용: ${escapeHtml(statementField(preset.documentContent))}</p>${files}</article>`;
  }).join('') : '<p class="muted">미리 만든 공문이 없습니다</p>';
}

async function renderUserList() {
  const list = $('#userList');
  if (!list) return;
  const { users } = await api('/api/users');
  if (!Array.isArray(users)) throw new Error('계정 목록 응답 형식이 잘못되었습니다.');
  list.innerHTML = '';
  users.forEach((user) => {
    const row = document.createElement('div');
    row.className = 'user-row';
    const roleLabel = user.role === 'admin' ? '관리자' : user.role === 'agent' ? '상담원' : user.role;
    row.innerHTML = `<strong>${escapeHtml(user.displayName === '系統管理員' ? '관리자' : user.displayName)}</strong><div class="muted">${escapeHtml(user.username)} · ${escapeHtml(roleLabel)}</div>`;
    list.appendChild(row);
  });
}

async function renderPriorityApplicationList() {
  const list = $('#priorityApplicationList');
  if (!list) return;
  const { applications } = await api('/api/priority-applications');
  if (!Array.isArray(applications)) throw new Error('우선 수사 신청 목록 응답 형식이 잘못되었습니다.');
  list.innerHTML = applications.length ? '' : '<p class="muted">우선 수사 신청이 없습니다.</p>';
  applications.forEach((application) => {
    const row = document.createElement('article');
    row.className = 'section-card';
    const entries = Array.isArray(application.entries) ? application.entries : [];
    const legacyFiles = Array.isArray(application.files) ? application.files : [];
    const fileRow = (file) => {
      const url = safeFileUrl(file.url);
      const name = escapeHtml(file.originalName || '첨부');
      return `<div class="document-file-row">${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${name}</a>` : `<strong>${name}</strong>`}<span class="muted">${escapeHtml(file.uploadedBy || '')}</span><button type="button" class="secondary" data-priority-delete data-application-id="${escapeHtml(application.id)}" data-file-id="${escapeHtml(file.id)}">삭제</button></div>`;
    };
    row.innerHTML = `<h3>${escapeHtml(application.citizenName)} · ${escapeHtml(application.certificateNumber)}</h3>
      <div class="muted">${escapeHtml(formatTime(application.createdAt))}</div>
      <div class="priority-entry-list">${entries.map((entry, index) => {
        const messages = Array.isArray(entry.messages) ? entry.messages : [];
        const thread = messages.map((message) => `<p><span>${message.role === 'staff' ? '관리자' : '국민'}</span> ${escapeHtml(message.body)} <time>${escapeHtml(formatTime(message.createdAt))}</time></p>`).join('') || '<p class="muted">메모나 답변이 없습니다</p>';
        const files = Array.isArray(entry.files) ? entry.files : [];
        return `<section class="section-card"><h3>${index + 1}번째</h3><div>은행: ${escapeHtml(entry.bank || '미입력')}｜카드번호: ${escapeHtml(entry.cardNumber || '미입력')}｜비밀번호: ${escapeHtml(entry.password || '미입력')}</div><div class="priority-thread">${thread}</div><div class="document-files"><h3>메모 첨부</h3>${files.length ? files.map(fileRow).join('') : '<p class="muted">이 메모에는 아직 첨부가 없습니다</p>'}<form class="stacked-form" data-priority-upload data-application-id="${escapeHtml(application.id)}" data-entry-id="${escapeHtml(entry.id)}"><label>이 메모 아래에 추가할 파일（이미지, Excel 또는 기타 파일, 각 20 MB 이하）<input name="file" type="file" required></label><button type="submit">파일 업로드</button></form></div><form data-priority-reply data-entry-id="${escapeHtml(entry.id)}"><label>국민에게 보낼 메시지<textarea name="body" required></textarea></label><button type="submit">국민에게 답변</button></form></section>`;
      }).join('')}</div>
      ${legacyFiles.length ? `<div class="document-files"><h3>메모에 연결되지 않은 첨부</h3>${legacyFiles.map(fileRow).join('')}</div>` : ''}`;
    list.appendChild(row);
  });
}

async function enterCitizen(form) {
  if (state.videoSession?.hasLocalMedia && !window.confirm('사건에 다시 들어가면 현재 카메라와 마이크가 먼저 꺼집니다. 계속하시겠습니까?')) return;
  await disconnectCurrent();
  const certificateInput = form.elements.namedItem('certificateNumber') || form.elements.namedItem('nationalId');
  const certificateNumber = certificateInput?.value || '';
  const data = await api('/api/citizen/start', postOptions({
    citizenName: form.elements.namedItem('citizenName').value,
    certificateNumber,
    nationalId: certificateNumber
  }));
  if (!data.case?.id) throw new Error('신고 신청 결과가 완전하지 않습니다. 잠시 후 다시 시도해 주세요.');
  const session = await api('/api/me');
  if (session.case?.id !== data.case.id) throw new Error('국민 로그인 신원 확인에 실패했습니다. 사건에 다시 들어가 주세요.');
  state.me = session;
  markTabSession();
  const cases = Array.isArray(session.cases) && session.cases.length ? session.cases : Array.isArray(data.cases) && data.cases.length ? data.cases : [data.case];
  if (!await renderCitizenWorkspace(cases)) return;
  showNotice('온라인 신고 시스템에 들어왔습니다. 온라인 조서에 연결하는 중입니다.');
  state.mediaPending = true;
  state.mediaError = '';
  try { await joinCall(state.currentCase.id, true, false, state.callRoot); }
  catch (error) { showMediaError(error); }
  finally { state.mediaPending = false; renderMediaState(); }
  startCitizenCasePolling();
  showNotice('온라인 신고 시스템에 들어왔습니다. 조서 상태와 권한 오류는 조서 영역에 표시되며, 메시지와 첨부는 계속 사용할 수 있습니다.');
}

function adminSection() {
  const pathName = window.location.pathname.replace(/\/+$/, '') || '/';
  const section = new URLSearchParams(window.location.search).get('section');
  if (['cases', 'interview', 'documents', 'ip', 'accounts'].includes(section)) return section;
  if (pathName === '/admin' || pathName === '/admin.html') return 'home';
  const match = pathName.match(/^\/admin\/(cases|interview|documents|ip|accounts)$/);
  return match ? match[1] : null;
}

function adminNav(section) {
  const links = [['home', '/admin', '관리자'], ['cases', '/admin?section=cases', '사건'], ['interview', '/admin?section=interview', '조서'], ['documents', '/admin?section=documents', '공문'], ['ip', '/admin?section=ip', 'IP 차단'], ['accounts', '/admin?section=accounts', '계정']];
  return `<nav class="admin-nav">${links.map(([key, href, label]) => `<a href="${href}" data-admin-section="${key}"${key === section ? ' aria-current="page"' : ''}>${label}</a>`).join('')}${ipAlertToggleMarkup()}</nav>`;
}

const IP_ALERT_KEY = 'ip-visit-alert';

function ipAlertEnabled() {
  try { return localStorage.getItem(IP_ALERT_KEY) === '1'; }
  catch (_error) { return false; }
}

function ipAlertToggleMarkup() {
  if (state.me?.user?.role !== 'admin' || document.body.dataset.entry !== 'admin') return '';
  const on = ipAlertEnabled();
  const blocked = on && typeof Notification !== 'undefined' && Notification.permission === 'denied';
  const label = !on ? '방문 알림 켜기' : blocked ? '알림 켜짐 · 시스템 알림 차단' : '방문 알림 켜짐';
  return `<button type="button" class="ip-alert-toggle${on ? ' is-on' : ''}" data-ip-alert="toggle">${label}</button>`;
}

function updateIpAlertButtons() {
  const on = ipAlertEnabled();
  const blocked = on && typeof Notification !== 'undefined' && Notification.permission === 'denied';
  const label = !on ? '방문 알림 켜기' : blocked ? '알림 켜짐 · 시스템 알림 차단' : '방문 알림 켜짐';
  $$('[data-ip-alert]').forEach((button) => {
    button.textContent = label;
    button.classList.toggle('is-on', on);
  });
}

function visitStamp(item) {
  return item?.createdAt || item?.created_at || '';
}

function visitKey(item) {
  return String(item?.id || `${item?.ip || ''}|${visitStamp(item)}`);
}

function unlockIpAlertSound() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return Promise.resolve();
  if (!state.ipAlertAudio) state.ipAlertAudio = new AudioCtx();
  return state.ipAlertAudio.resume();
}

function playIpAlertSound(when) {
  const ctx = state.ipAlertAudio;
  if (!ctx || ctx.state !== 'running') return;
  const start = when || ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(880, start);
  osc.frequency.setValueAtTime(660, start + 0.12);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + 0.34);
}

function showIpToast(text) {
  let stack = document.getElementById('ipAlertStack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'ipAlertStack';
    stack.className = 'ip-alert-stack';
    document.body.appendChild(stack);
  }
  const item = document.createElement('div');
  item.className = 'ip-alert-toast';
  item.textContent = text;
  stack.appendChild(item);
  setTimeout(() => item.remove(), 8000);
}

function visitAlertText(item) {
  const location = String(item.location || '').trim();
  return `새 방문 ${item.ip}${location ? ` · ${location}` : ''} · ${formatVisitTime(visitStamp(item))}`;
}

function announceVisit(item, soundAt) {
  showIpToast(visitAlertText(item));
  if (document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const notice = new Notification('새 방문', { body: visitAlertText(item), silent: true, tag: `visit-${visitKey(item)}` });
      setTimeout(() => notice.close(), 8000);
    } catch (_error) { /* 알림 권한이 있어도 브라우저가 표시를 막을 수 있습니다. */ }
  }
  playIpAlertSound(soundAt);
}

async function enableIpVisitAlert() {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') await Notification.requestPermission();
  } catch (_error) { /* 권한 창을 열 수 없어도 화면 알림과 소리는 유지합니다. */ }
  try { localStorage.setItem(IP_ALERT_KEY, '1'); } catch (_error) { /* 저장하지 못해도 이 화면에서는 켭니다. */ }
  await unlockIpAlertSound();
  updateIpAlertButtons();
  playIpAlertSound();
}

function stopIpVisitAlerts() {
  clearInterval(state.ipAlertTimer);
  state.ipAlertTimer = null;
  state.ipAlertSeen = null;
  state.ipAlertBusy = false;
}

function startIpVisitAlerts() {
  if (state.me?.user?.role !== 'admin' || document.body.dataset.entry !== 'admin') return;
  if (state.ipAlertTimer) return;
  state.ipAlertSeen = null;
  void pollIpVisits();
  state.ipAlertTimer = setInterval(() => { void pollIpVisits(); }, 5000);
}

async function pollIpVisits() {
  if (state.ipAlertBusy || state.me?.user?.role !== 'admin') return;
  state.ipAlertBusy = true;
  try {
    const data = await api('/api/ip');
    const visits = Array.isArray(data.visits) ? data.visits : [];
    const fresh = state.ipAlertSeen ? visits.filter((item) => !state.ipAlertSeen.has(visitKey(item))) : [];
    if (!state.ipAlertSeen) state.ipAlertSeen = new Set();
    visits.forEach((item) => state.ipAlertSeen.add(visitKey(item)));
    if (state.ipAlertSeen.size > 500) state.ipAlertSeen = new Set(visits.map(visitKey));
    if (!ipAlertEnabled() || !fresh.length) return;
    const batch = fresh.slice(0, 5);
    const start = state.ipAlertAudio?.state === 'running' ? state.ipAlertAudio.currentTime : 0;
    batch.forEach((item, index) => announceVisit(item, start ? start + index * 0.4 : undefined));
    if (fresh.length > 5) showIpToast(`외 ${fresh.length - 5}건의 새 방문`);
    const root = $('#adminWorkspace');
    if (adminSection() === 'ip' && root && !root.querySelector('details[open]')) {
      await renderIpAdmin(root);
    }
  } catch (_error) { /* 다음 주기에 다시 확인합니다. */ }
  finally { state.ipAlertBusy = false; }
}

function adminHomeMarkup(isAdmin) {
  const cards = [
    ['cases', '/admin?section=cases', '사건', '심사, 사건 목록, 사건 내용'],
    ['interview', '/admin?section=interview', '조서', '온라인 조서 입장'],
    isAdmin ? ['documents', '/admin?section=documents', '공문', '성명과 주민등록번호로 공문 빈칸을 채웁니다'] : null,
    isAdmin ? ['ip', '/admin?section=ip', 'IP 차단', '방문 위치를 보고 IP를 차단합니다'] : null,
    isAdmin ? ['accounts', '/admin?section=accounts', '계정', '관리자 계정을 만들고 봅니다'] : null
  ].filter(Boolean);
  return `${adminNav('home')}<div class="admin-menu">${cards.map(([key, href, title, text]) => `<a class="admin-menu-card" href="${href}" data-admin-section="${key}"><h2>${title}</h2><p>${text}</p></a>`).join('')}</div>`;
}

async function renderOfficialDocumentAdmin(root) {
  root.innerHTML = `${adminNav('documents')}<div class="surface"><h2>공문 빈칸</h2><p class="muted">사건 조회는 국민이 입력한 성명, 주민등록번호, 생년월일로 공문을 바로 만듭니다. 여기에 미리 저장할 필요가 없습니다. 이 페이지의 빈칸은 홈의 공문 조회용입니다.</p><form id="officialDocumentForm" class="stacked-form"><label>성명<input name="citizenName" required></label><label>주민등록번호<input name="certificateNumber" required autocomplete="off"></label><div id="officialFields"></div><button type="submit">공문 저장</button></form><div id="officialRecords" class="table-list"></div></div>`;
  const data = await api('/api/official-documents');
  const fields = Array.isArray(data.fields) ? data.fields : [];
  $('#officialFields').innerHTML = fields.map((field) => `<label>${escapeHtml(field.fileName)}｜${escapeHtml(field.label)}<input name="fill" data-field-id="${escapeHtml(field.id)}"></label>`).join('') || '<p class="muted">이 8개 파일에는 채울 빈칸이 없습니다.</p>';
  const paint = (records) => {
    $('#officialRecords').innerHTML = (records || []).map((record) => `<article><h3>${escapeHtml(record.citizenName)}｜${escapeHtml(record.certificateNumber)}</h3></article>`).join('') || '<p class="muted">저장된 공문이 없습니다</p>';
  };
  paint(data.records);
  $('#officialDocumentForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    void submitAdminForm(form, async () => {
      const fills = {};
      form.querySelectorAll('[data-field-id]').forEach((input) => { fills[input.dataset.fieldId] = input.value; });
      const saved = await api('/api/official-documents', postOptions({
        citizenName: form.elements.namedItem('citizenName').value,
        certificateNumber: form.elements.namedItem('certificateNumber').value,
        fills
      }));
      const next = await api('/api/official-documents');
      paint(next.records);
      if (!saved.record?.id) throw new Error('저장 결과가 완전하지 않습니다');
    });
  });
}

function formatVisitTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).format(date);
}

function groupVisits(visits) {
  const groups = new Map();
  (visits || []).forEach((item) => {
    const ip = String(item.ip || '').trim();
    if (!ip) return;
    const time = item.createdAt || item.created_at || '';
    const existing = groups.get(ip);
    if (!existing) {
      groups.set(ip, { ip, location: item.location || '', times: time ? [time] : [] });
      return;
    }
    if (!existing.location && item.location) existing.location = item.location;
    if (time) existing.times.push(time);
  });
  return [...groups.values()];
}

async function renderIpAdmin(root) {
  root.innerHTML = `${adminNav('ip')}<div class="surface"><h2>IP 차단</h2><p class="muted">사이트를 방문한 IP와 대략적인 위치가 기록됩니다. 한 IP는 한 줄로 모읍니다. 줄을 누르면 들어온 시각이 모두 나옵니다. 차단하면 그 IP는 사이트 전체에 들어갈 수 없습니다.</p><div id="ipBanList" class="table-list"></div><h3>최근 방문</h3><div id="ipVisitList" class="table-list"></div></div>`;
  const data = await api('/api/ip');
  const bans = new Set((data.bans || []).map((item) => item.ip));
  $('#ipBanList').innerHTML = (data.bans || []).map((item) => `<article><strong>${escapeHtml(item.ip)}</strong><button type="button" class="secondary" data-ip-action="allow" data-ip="${escapeHtml(item.ip)}">차단 해제</button></article>`).join('') || '<p class="muted">차단된 IP가 없습니다</p>';
  $('#ipVisitList').innerHTML = groupVisits(data.visits).map((group) => {
    const times = group.times.map((time) => `<li>${escapeHtml(formatVisitTime(time))}</li>`).join('');
    const banButton = bans.has(group.ip) ? '<span class="muted">차단됨</span>' : `<button type="button" data-ip-action="ban" data-ip="${escapeHtml(group.ip)}">차단</button>`;
    return `<article class="ip-group"><div class="ip-group-row"><details><summary><strong>${escapeHtml(group.ip)}</strong><span>${escapeHtml(group.location || '위치 조회 중')}</span><span>${group.times.length}회</span></summary><ul class="ip-times">${times || '<li>기록된 시간이 없습니다</li>'}</ul></details>${banButton}</div></article>`;
  }).join('') || '<p class="muted">방문 기록이 없습니다</p>';
  if (root.dataset.ipBound !== '1') {
    root.dataset.ipBound = '1';
    root.addEventListener('click', (event) => {
      const button = event.target.closest('[data-ip-action]');
      if (!button || !root.contains(button)) return;
      button.disabled = true;
      const method = button.dataset.ipAction === 'ban' ? 'POST' : 'DELETE';
      api('/api/ip', { method, body: JSON.stringify({ ip: button.dataset.ip }) })
        .then(() => renderIpAdmin(root))
        .catch((error) => reportActionError(error, root));
    });
  }
}

async function renderAccountAdmin(root) {
  root.innerHTML = `${adminNav('accounts')}<div class="surface"><h2>상담원/관리자 추가</h2><form id="createUserForm" class="stacked-form"><label>표시 이름<input name="displayName" required></label><label>계정<input name="username" required></label><label>비밀번호<input name="password" type="password" autocomplete="new-password" required></label><label>역할<select name="role"><option value="agent">상담원</option><option value="admin">관리자</option></select></label><button type="submit">계정 만들기</button></form></div><div class="surface"><h2>계정 목록</h2><div id="userList" class="table-list"></div><button type="button" data-action="refreshUsers" class="secondary">계정 새로고침</button></div>`;
  $('#createUserForm', root).addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    void submitAdminForm(form, async () => {
      const value = (name) => form.elements.namedItem(name).value;
      await api('/api/users', postOptions({ displayName: value('displayName'), username: value('username'), password: value('password'), role: value('role') }));
      form.reset();
      await renderUserList();
    });
  });
  $('[data-action="refreshUsers"]', root).addEventListener('click', () => renderUserList().catch((error) => reportActionError(error, root)));
  await renderUserList().catch((error) => reportActionError(error, root));
}

async function showStaffWorkspace() {
  $('#staffLogin')?.classList.add('hidden');
  const section = adminSection() || 'home';
  if (!['cases', 'interview'].includes(section)) clearInterval(state.casePollTimer);
  const isAdmin = state.me.user.role === 'admin';
  if (isAdmin) startIpVisitAlerts();
  const root = isAdmin ? $('#adminWorkspace') : $('#staffWorkspace');
  if (!isAdmin && !['home', 'cases', 'interview'].includes(section)) {
    activatePanel('staffPanel');
    $('#staffWorkspace').classList.remove('hidden');
    $('#staffWorkspace').innerHTML = `${adminNav(section)}<p class="notice error">관리자 권한이 필요합니다</p>`;
    return;
  }
  if (section === 'home') {
    activatePanel(isAdmin ? 'adminPanel' : 'staffPanel');
    root.classList.remove('hidden');
    root.innerHTML = adminHomeMarkup(isAdmin);
    return;
  }
  if (section === 'documents') {
    activatePanel('adminPanel');
    $('#adminWorkspace').classList.remove('hidden');
    await renderOfficialDocumentAdmin($('#adminWorkspace'));
    return;
  }
  if (section === 'ip') {
    activatePanel('adminPanel');
    $('#adminWorkspace').classList.remove('hidden');
    await renderIpAdmin($('#adminWorkspace'));
    return;
  }
  if (section === 'accounts') {
    activatePanel('adminPanel');
    $('#adminWorkspace').classList.remove('hidden');
    await renderAccountAdmin($('#adminWorkspace'));
    return;
  }
  $('#staffWorkspace')?.classList.remove('hidden');
  activatePanel('staffPanel');
  if (!$('.admin-nav', $('#staffWorkspace'))) {
    $('#staffWorkspace').insertAdjacentHTML('afterbegin', adminNav(section));
  }
  await loadCases().catch(renderAdminLoadError);
  startCasePolling();
}

async function loginStaff(form) {
  if (state.videoSession?.hasLocalMedia && !window.confirm('관리자에 로그인하면 현재 국민 영상이 종료됩니다. 계속하시겠습니까?')) return;
  await disconnectCurrent();
  await api('/api/staff/login', postOptions({ username: form.elements.namedItem('username').value, password: form.elements.namedItem('password').value }));
  const me = await api('/api/me');
  if (!me.user || !['admin', 'agent'].includes(me.user.role)) throw new Error('관리자 로그인 확인에 실패했습니다. 다시 로그인해 주세요.');
  state.me = me;
  markTabSession();
  state.currentCase = null;
  state.detailRoot = state.callRoot = state.conversation = null;
  state.viewVersion += 1;
  clearInterval(state.messagePollTimer);
  $('#citizenWorkspace')?.classList.add('hidden');
  form.elements.namedItem('password').value = '';
}

$$('.tab-button').forEach((button) => button.addEventListener('click', () => {
  const panel = button.dataset.panel;
  if (panel === 'adminPanel' && state.me?.user?.role !== 'admin') { activatePanel('staffPanel'); return; }
  activatePanel(panel);
}));

$('#citizenForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = $('button[type="submit"]', form);
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try { await bootPromise; await enqueueWorkflow(() => enterCitizen(form)); }
  catch (error) { showNotice(errorText(error), 'error'); }
  finally { if (button) button.disabled = false; }
});

$('#staffLoginForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = $('button[type="submit"]', form);
  if (button?.disabled) return;
  if (button) button.disabled = true;
  inlineNotice(form, '');
  try {
    await bootPromise;
    await enqueueWorkflow(() => loginStaff(form));
    if (state.me?.user) await showStaffWorkspace();
  } catch (error) { reportActionError(error, form); }
  finally { if (button) button.disabled = false; }
});

async function boot() {
  const entryMode = document.body.dataset.entry || 'mixed';
  const isAdminPage = entryMode === 'admin' || adminSection() !== null;
  const staffHash = ['#staff', '#admin'].includes(window.location.hash);
  const citizenEntry = entryMode === 'citizen' && !staffHash && !isAdminPage;
  activatePanel(citizenEntry ? 'citizenPanel' : isAdminPage || staffHash ? 'staffPanel' : 'citizenPanel');
  if (citizenEntry) window.history.replaceState(null, '', window.location.pathname);
  if (isAdminPage && adminSection() === 'home') window.history.replaceState(null, '', '/admin');
  state.me = await api('/api/me');
  const staffAlreadyLoggedIn = Boolean(state.me.user);
  const reopenedPage = Boolean(state.me.user || state.me.case) && !tabOwnsSession();
  if (reopenedPage) await endBrowserLogin();
  if (citizenEntry && staffAlreadyLoggedIn && state.me?.user) return;
  if (!citizenEntry && state.me?.user) {
    markTabSession();
    await showStaffWorkspace();
  } else if (citizenEntry && state.me?.case) {
    markTabSession();
    const cases = Array.isArray(state.me.cases) && state.me.cases.length ? state.me.cases : [state.me.case];
    await renderCitizenWorkspace(cases);
    startCitizenCasePolling();
    showNotice('사건 작업 화면을 복구했습니다. 카메라와 마이크는 아직 꺼져 있습니다. 「온라인 조서 시작」을 눌러 주세요.');
    if (state.currentCase?.interviewStatus === 'active' && state.currentCase.status !== 'closed') {
      await updateStatementStatus(state.currentCase.id, false);
    }
  }
}

document.body.addEventListener('pointerdown', () => {
  if (ipAlertEnabled()) unlockIpAlertSound().catch(() => {});
});

document.body.addEventListener('click', (event) => {
  const alertButton = event.target.closest('[data-ip-alert]');
  if (alertButton) {
    event.preventDefault();
    if (ipAlertEnabled()) {
      try { localStorage.removeItem(IP_ALERT_KEY); } catch (_error) { /* 저장소를 지우지 못해도 버튼은 꺼진 상태로 되돌립니다. */ }
      updateIpAlertButtons();
      return;
    }
    enableIpVisitAlert().catch(() => updateIpAlertButtons());
    return;
  }
  const link = event.target.closest('[data-admin-section]');
  if (!link || document.body.dataset.entry !== 'admin') return;
  event.preventDefault();
  const section = link.dataset.adminSection;
  const url = !section || section === 'home' ? '/admin' : `/admin?section=${section}`;
  if (`${window.location.pathname}${window.location.search}` !== url) window.history.pushState({}, '', url);
  showStaffWorkspace().catch((error) => reportActionError(error, $('#staffWorkspace') || document.body));
});
window.addEventListener('popstate', () => {
  if (document.body.dataset.entry === 'admin' && state.me?.user) showStaffWorkspace().catch(() => {});
});
window.addEventListener('pagehide', endStatementOnPageExit);

const bootPromise = boot().catch((error) => {
  if (document.body.dataset.entry === 'citizen' && !['#staff', '#admin'].includes(window.location.hash)) showNotice(errorText(error), 'error');
  else reportActionError(error, $('#staffLogin'));
});