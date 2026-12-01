import { getKey, setKey, readWithAI, mergeAI } from './ai.js';
import { extractDocument, validateBatch, harmonize, refLabel } from './extract.js';
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
const I = {
 en:{tag:'Reads your engineering documents',t_upload:'Upload',t_register:'Register',t_review:'Review',t_checks:'Checks',t_export:'Export',t_library:'Library',lib_zip:'Download organized ZIP',lib_sup:'Older revisions',lib_empty:'No documents yet.',lib_unknown:'Unclassified',lib_files:'files',seg_dev:'This browser',seg_drv:'Drive',drv_open:'Open in Drive',drv_snap:'snapshot',t_logs:'Logs',log_rfp:'RFP log',log_rfi:'RFI log',open_drive:'Open Drive',drop1:'Drop PDF or scanned files here',drop2:'or',choose:'Choose files (PDF, images, .zip)',folder:'Choose folder',privacy:'Everything runs inside your browser. Files are not uploaded anywhere.',
  ex_h:'Export the register',ex_p:'CSV opens directly in Excel, Arabic included.',ex_csv:'Download CSV',ex_copy:'Copy for Excel',
  s_read:'Read',s_ocr:'OCR',s_cls:'Classify',s_ext:'Extract',s_val:'Check',docs:'Documents',needs:'Need review',issues:'Issues',latest:'Latest revisions',
  file:'File',ref:'Reference',type:'Type',disc:'Discipline',proj:'Project',rev:'Rev',date:'Date',subj:'Subject',status:'Status',from:'From',conf:'Confidence',
  reference:'Reference',type_:'Type',discipline:'Discipline',project:'Project',revision:'Revision',subject:'Subject',latestTag:'latest',
  noDocs:'No documents yet. Upload files first.',page:'Page',src:'Source',manual:'edited by you',view:'Show in document',editPrompt:'Correct this value:',noIssues:'No problems found in this batch.',
  working:'Working',done:'Done',ocrPage:'OCR page',readPage:'Reading page',fail:'Could not read this file',copied:'Copied. Paste into Excel.'},
 ar:{tag:'يقرأ مستنداتك الهندسية',t_upload:'رفع',t_register:'السجل',t_review:'المراجعة',t_checks:'الفحوصات',t_export:'تصدير',t_library:'المكتبة',lib_zip:'تنزيل ZIP منظم',lib_sup:'نسخ أقدم',lib_empty:'لا توجد مستندات.',lib_unknown:'غير مصنف',lib_files:'ملفات',seg_dev:'هذا المتصفح',seg_drv:'الدرايف',drv_open:'فتح في Drive',drv_snap:'لقطة',t_logs:'اللوجات',log_rfp:'لوج RFP',log_rfi:'لوج RFI',open_drive:'فتح الدرايف',drop1:'اسحب ملفات PDF أو سكان هنا',drop2:'أو',choose:'اختر ملفات',folder:'اختر مجلد',privacy:'كل المعالجة تتم داخل المتصفح. الملفات لا تُرفع لأي مكان.',
  ex_h:'تصدير السجل',ex_p:'ملف CSV يفتح في Excel مباشرة ويدعم العربية.',ex_csv:'تحميل CSV',ex_copy:'نسخ إلى Excel',
  s_read:'قراءة',s_ocr:'OCR',s_cls:'تصنيف',s_ext:'استخراج',s_val:'فحص',docs:'المستندات',needs:'تحتاج مراجعة',issues:'مشاكل',latest:'آخر نسخ',
  file:'الملف',ref:'الرقم المرجعي',type:'النوع',disc:'التخصص',proj:'المشروع',rev:'النسخة',date:'التاريخ',subj:'الموضوع',status:'الحالة',from:'من',conf:'الثقة',
  reference:'الرقم المرجعي',type_:'النوع',discipline:'التخصص',project:'المشروع',revision:'النسخة',subject:'الموضوع',latestTag:'الأحدث',
  noDocs:'لا توجد مستندات. ارفع ملفات أولا.',page:'صفحة',src:'المصدر',manual:'عدلتها أنت',view:'اعرض في المستند',editPrompt:'صحح القيمة:',noIssues:'لا توجد مشاكل في هذه الدفعة.',
  working:'جار العمل',done:'تم',ocrPage:'OCR صفحة',readPage:'قراءة صفحة',fail:'تعذرت قراءة الملف',copied:'تم النسخ. الصقه في Excel.'}
};
let lang = localStorage.dmLang || ((navigator.language||'').startsWith('ar') ? 'ar' : 'en');
const t = k => I[lang][k] || k;
const $ = s => document.querySelector(s);
const docs = []; let issues = []; let cur = null, curPage = 1, curField = null;
let pdfjs = null, tessLoaded = null, worker = null;

function applyLang() {
  document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-i]').forEach(e => { const k = e.dataset.i; if (!I[lang][k]) return; const c = e.querySelector('.pill'); if (c) { e.firstChild.textContent = t(k) + ' '; } else e.textContent = t(k); });
  $('#lang').textContent = lang === 'ar' ? 'English' : 'العربية'; localStorage.dmLang = lang; renderAll();
}
$('#lang').onclick = () => { lang = lang === 'ar' ? 'en' : 'ar'; applyLang(); };
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
function showTab(n) { document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === n)); document.querySelectorAll('.tab').forEach(s => s.classList.toggle('on', s.id === 'tab-' + n)); if (n === 'review') renderReview(); if (n === 'library') renderLibrary(); if (n === 'logs') renderLogs(); }

async function loadLibs() {
  if (!pdfjs) { pdfjs = await import(PDFJS + 'pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs'; }
}
async function getWorker() {
  if (worker) return worker;
  if (!tessLoaded) tessLoaded = new Promise((res, rej) => { const s = document.createElement('script'); s.src = TESS; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  await tessLoaded; worker = await window.Tesseract.createWorker('eng'); await worker.setParameters({ tessedit_pageseg_mode: '6' }); return worker;
}
// ---- page reading
function textFromItems(items, vp) {
  const its = items.filter(i => i.str && i.str.trim() !== '' || i.str === ' ').map(i => { const [a, b, c, d, e, f] = i.transform; const h = Math.abs(d) || i.height || 8; return { str: i.str, x: e, y: vp.height - f - h, w: i.width, h }; });
  its.sort((p, q) => (Math.abs(p.y - q.y) < 4 ? p.x - q.x : p.y - q.y));
  const lines = []; for (const it of its) { const L = lines[lines.length - 1]; if (L && Math.abs(L.y - it.y) < 4) L.items.push(it); else lines.push({ y: it.y, items: [it] }); }
  let text = ''; const boxes = [];
  for (const L of lines) { L.items.sort((p, q) => p.x - q.x); let prev = null; for (const it of L.items) { if (prev) { const gap = it.x - (prev.x + prev.w); text += gap > 8 ? '   ' : gap > 1 ? ' ' : ''; } const s = text.length; text += it.str; boxes.push({ s, e: text.length, x: it.x, y: it.y, w: it.w, h: it.h }); prev = it; } text += '\n'; }
  return { text, boxes };
}
function prep(canvas) { const ctx = canvas.getContext('2d'); const im = ctx.getImageData(0, 0, canvas.width, canvas.height); const d = im.data; let lo = 255, hi = 0; for (let i = 0; i < d.length; i += 4) { const g = (d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11) | 0; d[i] = d[i + 1] = d[i + 2] = g; if (g < lo) lo = g; if (g > hi) hi = g; } const sc = 255 / Math.max(1, hi - lo); for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, (d[i] - lo) * sc)); d[i] = d[i + 1] = d[i + 2] = v; } ctx.putImageData(im, 0, 0); }
async function ocrCanvas(canvas, scale) {
  const w = await getWorker(); const r = await w.recognize(canvas, {}, { blocks: true }); const data = r.data; let text = ''; const boxes = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) { let prev = null; for (const wd of l.words || []) { if (prev) text += (wd.bbox.x0 - prev.bbox.x1) > 40 ? '   ' : ' '; const s = text.length; text += wd.text; boxes.push({ s, e: text.length, x: wd.bbox.x0 / scale, y: wd.bbox.y0 / scale, w: (wd.bbox.x1 - wd.bbox.x0) / scale, h: (wd.bbox.y1 - wd.bbox.y0) / scale }); prev = wd; } text += '\n'; }
  return { text, boxes, conf: data.confidence };
}
async function readPdf(d, setStep) {
  const buf = await d.file.arrayBuffer(); d.pdf = await pdfjs.getDocument({ data: buf.slice(0) }).promise; d.pages = [];
  const n = Math.min(d.pdf.numPages, 6);
  for (let i = 1; i <= n; i++) {
    setStep('read', `${t('readPage')} ${i}/${n}`); const pg = await d.pdf.getPage(i); const vp = pg.getViewport({ scale: 1 });
    const tc = await pg.getTextContent(); let { text, boxes } = textFromItems(tc.items, vp); let method = 'text', conf;
    if (text.replace(/\s/g, '').length < 80) {
      setStep('ocr', `${t('ocrPage')} ${i}/${n}`); const sc = Math.min(4, 2600 / vp.width); const v2 = pg.getViewport({ scale: sc }); const cv = document.createElement('canvas'); cv.width = v2.width; cv.height = v2.height;
      await pg.render({ canvasContext: cv.getContext('2d'), viewport: v2 }).promise; prep(cv); const o = await ocrCanvas(cv, sc); text = o.text; boxes = o.boxes; conf = o.conf; method = 'ocr';
    }
    d.pages.push({ n: i, text, boxes, method, ocrConf: conf, w: vp.width, h: vp.height });
  }
}
async function readImage(d, setStep) {
  const bmp = await createImageBitmap(d.file); d.bmp = bmp; setStep('ocr', t('s_ocr')); const sc = Math.min(3, 2600 / bmp.width); const cv = document.createElement('canvas'); cv.width = bmp.width * sc; cv.height = bmp.height * sc; cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height); prep(cv);
  const o = await ocrCanvas(cv, sc); d.pages = [{ n: 1, text: o.text, boxes: o.boxes, method: 'ocr', ocrConf: o.conf, w: bmp.width, h: bmp.height }];
}
// ---- queue
const okFile = f => /\.(pdf|png|jpe?g|webp|tiff?|bmp|zip)$/i.test(f.name) || /^(application\/pdf|image\/|application\/zip)/.test(f.type);
async function expandZip(f) { const JZ = (await import('https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm')).default; const z = await JZ.loadAsync(f); const out = []; for (const [n, e] of Object.entries(z.files)) { if (e.dir || /(^|\/)(__MACOSX|\.)/.test(n) || !/\.(pdf|png|jpe?g|webp|tiff?|bmp)$/i.test(n)) continue; const b = await e.async('blob'); const nm = n.split('/').pop(); out.push(new File([b], nm, { type: /pdf$/i.test(nm) ? 'application/pdf' : 'image/' + nm.split('.').pop().toLowerCase().replace('jpg', 'jpeg') })); } return out; }
async function intake(files) { const all = []; for (const f of files) { if (!okFile(f)) continue; if (/\.zip$/i.test(f.name) || f.type === 'application/zip') { try { all.push(...await expandZip(f)); } catch (e) { console.error(e); } } else all.push(f); } all.sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true })); addFiles(all); }
async function walk(entry, out) { if (entry.isFile) await new Promise(r => entry.file(f => { out.push(f); r(); }, r)); else if (entry.isDirectory) { const rd = entry.createReader(); let batch; do { batch = await new Promise(r => rd.readEntries(r, () => r([]))); for (const e of batch) await walk(e, out); } while (batch.length); } }
$('#file').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; intake(fs); };
$('#dir').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; intake(fs); };
const drop = $('#drop'); ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); })); ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', async e => { const items = [...(e.dataTransfer.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean); if (items.length) { const out = []; for (const en of items) await walk(en, out); intake(out); } else intake([...e.dataTransfer.files]); });
let chain = Promise.resolve();
function addFiles(files) { for (const f of files) { const d = { id: docs.length, file: f, name: f.name, state: 'queued' }; docs.push(d); const el = document.createElement('div'); el.className = 'q'; el.id = 'q' + d.id; el.innerHTML = `<div class="nm"></div><div class="st"></div><div class="steps">${['read', 'ocr', 'cls', 'ext', 'val'].map(s => `<span data-s="${s}">${t('s_' + s.replace('cls', 'cls').replace('ext', 'ext'))}</span>`).join('')}</div><div class="bar"><i></i></div>`; el.querySelector('.nm').textContent = f.name; $('#queue').appendChild(el); chain = chain.then(() => process(d)); } }
function mark(d, step, msg, pct) { const el = $('#q' + d.id); if (!el) return; const order = ['read', 'ocr', 'cls', 'ext', 'val']; const idx = order.indexOf(step); el.querySelectorAll('.steps span').forEach((s, i) => { s.className = i < idx ? 'done' : i === idx ? 'on' : ''; }); el.querySelector('.st').textContent = msg || ''; el.querySelector('.bar i').style.width = pct + '%'; }
async function process(d) {
  try {
    await loadLibs(); const set = (s, m) => mark(d, s, m, s === 'read' ? 15 : 45);
    mark(d, 'read', t('working'), 5);
    if (/pdf$/i.test(d.name) || d.file.type === 'application/pdf') await readPdf(d, set); else await readImage(d, set);
    mark(d, 'cls', '', 65); await tick(); mark(d, 'ext', '', 80); d.result = extractDocument(d.name, d.pages); d.result.id = d.id; await tick();
    if (getKey() && (d.pages.some(p => p.method === 'ocr') || lowest(d) < .8 || !d.result.fields.subject)) { try { mark(d, 'ext', 'AI', 85); const cv = document.createElement('canvas'); const sc = 1700 / d.pages[0].w; if (d.pdf) { const p = await d.pdf.getPage(1); const vp = p.getViewport({ scale: sc }); cv.width = vp.width; cv.height = vp.height; await p.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; } else { cv.width = 1700; cv.height = d.pages[0].h * sc; cv.getContext('2d').drawImage(d.bmp, 0, 0, cv.width, cv.height); } const ai = await readWithAI(cv); if (ai) mergeAI(d.result, ai, d.pages.some(p => p.method === 'ocr')); } catch (e) { console.error('AI', e); d.result.notes.push({ code: 'AI_FAIL', msg: 'AI step failed (' + (e.message || e) + '); built-in reading used', page: 1 }); } }
    d.state = 'done'; finishDoc(d); mark(d, 'val', t('done'), 100); $('#q' + d.id).querySelectorAll('.steps span').forEach(s => s.className = 'done');
  } catch (e) { console.error(e); d.state = 'error'; mark(d, 'read', t('fail') + ': ' + (e.message || e), 0); }
}
const tick = () => new Promise(r => setTimeout(r, 30));
function finishDoc(d) { recompute(); renderAll(); }
function recompute() { const ok = docs.filter(d => d.result); harmonize(ok.map(d => d.result)); const flat = ok.map(d => ({ ...d.result, id: d.id })); issues = validateBatch(flat);
  const groups = {}; for (const d of ok) if (d.result.ref) { const k = `${d.result.ref.prefix}-${d.result.ref.type}-${d.result.ref.disc}-${d.result.ref.num}`; (groups[k] ||= []).push(d); }
  for (const d of ok) d.latest = true; for (const g of Object.values(groups)) { const mx = Math.max(...g.map(d => +d.result.fields.revision?.value || 0)); for (const d of g) d.latest = (+d.result.fields.revision?.value || 0) === mx; } }
const lowest = d => Math.min(...Object.entries(d.result.fields).filter(([k, f]) => f.page || k === 'reference').map(([, f]) => f.conf), 1);
const cc = c => c >= .85 ? 'h' : c >= .7 ? 'm' : 'l';
const needsReview = d => lowest(d) < .8 || d.result.notes.some(n => n.code !== 'NO_DATE') || d.result.quality < 70;
function renderAll() { if ($('#tab-library').classList.contains('on')) renderLibrary(); if ($('#tab-logs').classList.contains('on')) renderLogs(); renderRegister(); renderChecks(); if ($('#tab-review').classList.contains('on')) renderReview(); $('#chkCount').textContent = issues.filter(i => i.sev === 'error').length || ''; }
const FV = (d, k) => d.result.fields[k]?.value ?? '';
function renderRegister() {
  const ok = docs.filter(d => d.result); const T = $('#reg'); const S = $('#stats');
  if (!ok.length) { S.innerHTML = ''; T.innerHTML = `<tbody><tr><td class="empty">${t('noDocs')}</td></tr></tbody>`; return; }
  S.innerHTML = [[ok.length, t('docs')], [ok.filter(d => d.latest).length, t('latest')], [ok.filter(needsReview).length, t('needs')], [issues.filter(i => i.sev !== 'info').length, t('issues')]].map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`).join('');
  const cols = ['ref', 'type', 'disc', 'rev', 'date', 'subj', 'status', 'proj', 'conf'];
  T.innerHTML = `<thead><tr><th>#</th>${cols.map(c => `<th>${t(c)}</th>`).join('')}</tr></thead><tbody>` + ok.map(d => { const f = d.result.fields; const l = lowest(d); const tone = ({ Approved: 'green', 'Approved as noted': 'amber', Rejected: 'red', 'Returned: not clear': 'amber' })[f.status?.value] || '';
    return `<tr data-id="${d.id}"><td>${d.id + 1}</td><td><b>${esc(f.reference?.value || '-')}</b></td><td>${esc((f.type?.value || '').split(' - ')[0])}</td><td>${esc(f.discipline?.value || '')}</td><td>${esc(f.revision?.value || '')}${d.latest ? ` <span class="tag green">${t('latestTag')}</span>` : ''}</td><td>${esc(f.date?.value || '')}</td><td class="subj">${esc(f.subject?.value || '')}</td><td><span class="tag ${tone}">${esc(f.status?.value || '')}</span></td><td>${esc(f.project?.value || '')}</td><td><span class="c ${cc(l)}"></span>${Math.round(l * 100)}%</td></tr>`; }).join('') + '</tbody>';
  T.querySelectorAll('tbody tr').forEach(r => r.onclick = () => openDoc(+r.dataset.id));
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function renderChecks() {
  const el = $('#issues'); if (!issues.length) { el.innerHTML = `<div class="empty">${docs.some(d => d.result) ? t('noIssues') : t('noDocs')}</div>`; return; }
  const ord = { error: 0, warn: 1, info: 2 }; el.innerHTML = [...issues].sort((a, b) => ord[a.sev] - ord[b.sev]).map(i => `<div class="issue ${i.sev}"><b>${esc(i.msg)}</b><small>${i.code}</small>${i.docs.map(id => `<a data-open="${id}">#${id + 1} ${esc((docs[id].result?.fields.reference?.value || docs[id].name).slice(0, 40))}</a>`).join('')}</div>`).join('');
  el.querySelectorAll('[data-open]').forEach(a => a.onclick = () => openDoc(+a.dataset.open));
}
function openDoc(id, field) { cur = docs[id]; curField = field || null; const f = field && cur.result.fields[field]; curPage = (f && f.page) || 1; showTab('review'); }
$('#prevP').onclick = () => { if (cur && curPage > 1) { curPage--; renderReview(); } }; $('#nextP').onclick = () => { if (cur && curPage < cur.pages.length) { curPage++; renderReview(); } };
async function drawPage(d, n) {
  const cv = $('#pcv'); const pg = d.pages[n - 1]; const W = 1100; const sc = W / pg.w;
  if (d.pdf) { const p = await d.pdf.getPage(n); const vp = p.getViewport({ scale: sc }); cv.width = vp.width; cv.height = vp.height; await p.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; }
  else { cv.width = W; cv.height = pg.h * sc; cv.getContext('2d').drawImage(d.bmp, 0, 0, cv.width, cv.height); }
}
function highlight(d, fk) {
  const hl = $('#hl'); hl.innerHTML = ''; if (!fk) return; const f = d.result.fields[fk]; if (!f || f.page !== curPage || f.end <= f.start) return; const pg = d.pages[curPage - 1];
  const hit = pg.boxes.filter(b => b.e > f.start && b.s < f.end); for (const b of hit) { const e = document.createElement('div'); e.className = 'hlb'; e.style.left = (b.x / pg.w * 100) + '%'; e.style.top = (b.y / pg.h * 100) + '%'; e.style.width = (b.w / pg.w * 100) + '%'; e.style.height = (b.h / pg.h * 100) + '%'; hl.appendChild(e); }
  if (hit[0]) { const wrap = $('#pagewrap'); wrap.scrollTop = Math.max(0, hit[0].y / pg.h * wrap.scrollHeight - 120); }
}
async function renderReview() {
  const F = $('#fields'); if (!cur) { const first = docs.find(d => d.result); if (!first) { F.innerHTML = `<div class="empty">${t('noDocs')}</div>`; return; } cur = first; }
  const d = cur; const r = d.result; $('#pgLbl').textContent = `${t('page')} ${curPage}/${d.pages.length}`;
  const keys = ['reference', 'type', 'discipline', 'project', 'revision', 'date', 'subject', 'status', 'from'];
  F.innerHTML = `<div class="fld" style="cursor:default"><small>${t('file')}</small><b>${esc(d.name)}</b></div>` + r.notes.map((n, i) => `<div class="note" data-n="${i}">⚠ ${esc(n.msg)}</div>`).join('') + keys.filter(k => r.fields[k]).map(k => { const f = r.fields[k]; return `<div class="fld ${curField === k ? 'on' : ''}" data-k="${k}"><span class="cf"><span class="c ${cc(f.conf)}"></span>${Math.round(f.conf * 100)}%</span><small>${t(k === 'type' ? 'type_' : k)} · ${f.page ? t('page') + ' ' + f.page : ''} · ${esc(f.how)}</small><b>${esc(f.value)}</b></div>`; }).join('');
  F.querySelectorAll('.fld[data-k]').forEach(e => { e.onclick = async () => { curField = e.dataset.k; const f = r.fields[curField]; if (f.page && f.page !== curPage) { curPage = f.page; } await renderReview(); }; e.ondblclick = () => { const k = e.dataset.k; const v = prompt(t('editPrompt'), r.fields[k].value); if (v != null) { r.fields[k].value = v; r.fields[k].conf = 1; r.fields[k].how = t('manual'); recompute(); renderAll(); } }; });
  F.querySelectorAll('.note').forEach(e => e.onclick = async () => { const n = r.notes[+e.dataset.n]; if (n.page) { curPage = n.page; r.fields.__note = { ...n, page: n.page }; curField = '__note'; await renderReview(); } });
  await drawPage(d, curPage); highlight(d, curField);
}
// ---- export
function rows() { const H = ['File', 'Reference', 'Type', 'Discipline', 'Project', 'Revision', 'Latest', 'Date', 'Subject', 'Status', 'From', 'Min confidence %', 'Needs review']; const R = docs.filter(d => d.result).map(d => { const f = d.result.fields; return [d.name, FV(d, 'reference'), (FV(d, 'type') + '').split(' - ')[0], FV(d, 'discipline'), FV(d, 'project'), FV(d, 'revision'), d.latest ? 'Yes' : 'No', FV(d, 'date'), FV(d, 'subject'), FV(d, 'status'), FV(d, 'from'), Math.round(lowest(d) * 100), needsReview(d) ? 'Yes' : 'No']; }); return [H, ...R]; }
$('#dlCsv').onclick = () => { const csv = '\ufeff' + rows().map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\r\n'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'documind-register.csv'; a.click(); };
$('#cpTsv').onclick = async () => { const tsv = rows().map(r => r.map(c => String(c).replace(/[\t\n]/g, ' ')).join('\t')).join('\n'); try { await navigator.clipboard.writeText(tsv); alert(t('copied')); } catch { prompt('Ctrl+C', tsv); } };
// ---- logs (baked from the Drive log files)
let logType = 'rfp', logSheet = null;
$('#segRfp').onclick = () => { logType = 'rfp'; logSheet = null; renderLogs(); };
$('#segRfi').onclick = () => { logType = 'rfi'; logSheet = null; renderLogs(); };
function logKey(n) { const m = String(n).replace(/\s+/g, '').match(/(RFI|RFP|MAT|SD)-([A-Z]+)-0*(\d+)/i); return m ? (m[1] + '-' + m[2] + '-' + m[3]).toUpperCase() : ''; }
let _logIdx = null;
function logLink(t, code) {
  if (t && /^https?:/i.test(t)) return t;
  if (!_logIdx) { _logIdx = {}; ((window.DRIVE_INDEX && window.DRIVE_INDEX.items) || []).forEach(x => { if (x.folder) return; const k = logKey(x.name); if (k) (_logIdx[k] = _logIdx[k] || []).push(x); }); }
  const base = t ? decodeURIComponent(t.split('/').pop()) : '';
  const k = logKey(base) || logKey(code);
  const c = k && _logIdx[k];
  if (!c) return '';
  const rev = (String(base || code).replace(/\s+/g, '').match(/REV\.?0*(\d+)/i) || [])[1];
  const hit = c.find(x => rev !== undefined && (x.name.replace(/\s+/g, '').match(/REV\.?0*(\d+)/i) || [])[1] === rev) || c[0];
  return hit.link;
}
function renderLogs() {
  const D = window.DM_LOGS && window.DM_LOGS[logType];
  $('#segRfp').classList.toggle('on', logType === 'rfp'); $('#segRfi').classList.toggle('on', logType === 'rfi');
  const T = $('#logTbl'), S = $('#logSheets');
  if (!D) { T.innerHTML = `<tbody><tr><td class="empty">${t('lib_empty')}</td></tr></tbody>`; S.innerHTML = ''; return; }
  const names = Object.keys(D.sheets);
  if (!logSheet || !D.sheets[logSheet]) logSheet = names[0];
  S.innerHTML = names.map(nm => `<span class="cr${nm === logSheet ? ' on' : ''}" data-n="${esc(nm)}">${esc(nm)} <small>${D.sheets[nm].rows.length}</small></span>`).join('');
  S.querySelectorAll('.cr').forEach(el => el.onclick = () => { logSheet = el.dataset.n; renderLogs(); });
  const SH = D.sheets[logSheet];
  $('#logInfo').textContent = `${SH.rows.length} rows · ${D.source}`;
  T.innerHTML = `<thead><tr>${SH.header.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>` +
    SH.rows.map((r, i) => `<tr>${r.map((c, j) => { const u = j === 1 ? (/^https?:/i.test(c) ? c : logLink(SH.links[i], c)) : ''; return `<td>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(c)}</a>` : esc(c)}</td>`; }).join('')}</tr>`).join('') + '</tbody>';
}
window.__dm = { docs, get issues() { return issues; }, rows }; // for testing
applyLang();

// ---- AI key box
(() => { const k = $('#aikey'), sv = $('#aisave'), st = $('#aistate'); if (!k) return; const show = () => { st.textContent = getKey() ? 'AI reading: ON (key stays in this browser only)' : 'AI reading: OFF (optional, free Gemini key)'; }; show(); sv.onclick = () => { setKey(k.value); k.value = ''; show(); }; })();

// ---- library (Drive-style: every type in its own folder) + organized ZIP
const safe = s => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
function canonProjects() { const by = {}; for (const d of docs.filter(x => x.result && x.result.ref)) { const v = safe(d.result.fields.project?.value); if (v) ((by[d.result.ref.prefix] ||= {})[v] = (by[d.result.ref.prefix][v] || 0) + 1); } const out = {}; for (const [pre, c] of Object.entries(by)) { const names = Object.keys(c); const score = n => names.reduce((s, m) => s + (n.toLowerCase().startsWith(m.toLowerCase()) ? c[m] : 0), 0) * 1000 + n.length; out[pre] = names.sort((x, y) => score(y) - score(x))[0]; } return out; }
function place(d) { const r = d.result, F = r.fields; const cp = canonProjects(); const proj = (r.ref && cp[r.ref.prefix]) || safe(F.project?.value) || t('lib_unknown'); const type = r.ref ? r.ref.type : t('lib_unknown'); const disc = safe(F.discipline?.value) || (r.ref ? r.ref.disc : t('lib_unknown')); const ext = (d.name.match(/\.[a-z0-9]+$/i) || ['.pdf'])[0].toLowerCase(); const code = r.ref ? refLabel(r.ref, +F.revision?.value || 0) : safe(d.name.replace(/\.[a-z0-9]+$/i, '')); return { proj, type, disc, code, ext, key: r.ref ? `${r.ref.prefix}-${r.ref.type}-${r.ref.disc}-${r.ref.num}` : 'x' + d.id }; }
const FOLDER_SVG = '<svg viewBox="0 0 24 24" width="42" height="42"><path d="M3 5.5A1.5 1.5 0 0 1 4.5 4h4.2c.4 0 .8.16 1.06.44L11.5 6.5h8A1.5 1.5 0 0 1 21 8H3z" fill="#e8a33d"/><path d="M3 8h18v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="#f7c548"/></svg>';
const FILE_SVG = '<svg viewBox="0 0 24 24" width="17" height="17"><path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#e8eefc" stroke="#b7c4e6"/><path d="M13.5 2v5h5" fill="#b7c4e6"/></svg>';
let libPath = [];
function typeTree() {
  const tree = {};
  for (const d of docs.filter(x => x.result)) { const p = place(d); const g = ((((tree[p.type] ||= {})[p.proj] ||= {})[p.disc] ||= {})[p.key] ||= []); g.push({ d, p }); }
  for (const pr of Object.values(tree)) for (const di of Object.values(pr)) for (const keys of Object.values(di)) for (const k in keys) keys[k].sort((x, y) => (+y.d.result.fields.revision?.value || 0) - (+x.d.result.fields.revision?.value || 0));
  return tree;
}
const kidCount = o => Object.values(o).reduce((s, v) => s + (Array.isArray(v) ? v.length : kidCount(v)), 0);
const TYPE_ORDER = ['RFI', 'RFP', 'MAT', 'SD', 'MOM', 'DWG', 'LTR'];
const sortTypes = (a, b) => { const i = TYPE_ORDER.indexOf(a), j = TYPE_ORDER.indexOf(b); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a.localeCompare(b); };
let libView = 'dev', drvPath = [];
$('#segDev').onclick = () => { libView = 'dev'; renderLibrary(); };
$('#segDrv').onclick = () => { libView = 'drv'; renderLibrary(); };
function drvTree() {
  const root = { kids: {} }; const idx = window.DRIVE_INDEX; if (!idx) return root;
  for (const it of idx.items) {
    const parts = it.path.split('/').filter(Boolean); let node = root;
    for (let i = 0; i < parts.length - 1; i++) node = (node.kids[parts[i]] ||= { kids: {} });
    if (it.folder) node.kids[parts[parts.length - 1]] ||= { kids: {} }; else node.kids[parts[parts.length - 1]] = { file: it };
  }
  return root;
}
const fsize = b => !b ? '' : b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const drvCount = n => Object.values(n.kids || {}).reduce((s, v) => s + (v.file ? 1 : drvCount(v)), 0);
function renderDrive() {
  const body = $('#libbody'), C = $('#crumbs'); const idx = window.DRIVE_INDEX;
  $('#dlZip').style.display = 'none';
  $('#libInfo').textContent = idx ? `Drive ${t('drv_snap')}: ${idx.generated}` : '';
  if (!idx) { C.innerHTML = ''; body.innerHTML = `<div class="empty">${t('lib_empty')}</div>`; return; }
  const root = drvTree();
  const labels = ['Drive', ...drvPath];
  C.innerHTML = labels.map((s, i) => `<span class="cr${i === labels.length - 1 ? ' on' : ''}" data-i="${i}">${esc(s)}</span>`).join('<span class="sep">›</span>');
  C.querySelectorAll('.cr').forEach(el => el.onclick = () => { const i = +el.dataset.i; if (i < labels.length - 1) { drvPath = drvPath.slice(0, i); renderLibrary(); } });
  let node = root; for (const seg of drvPath) { node = (node.kids || {})[seg]; if (!node) { drvPath = []; renderLibrary(); return; } }
  const entries = Object.entries(node.kids || {}).sort((x, y) => (!!x[1].file - !!y[1].file) || x[0].localeCompare(y[0], undefined, { numeric: true }));
  const folders = entries.filter(([, v]) => !v.file), files = entries.filter(([, v]) => v.file);
  let html = '';
  if (folders.length) html += `<div class="fgrid">` + folders.map(([name, sub]) => `<div class="fcard" data-n="${esc(name)}"><div class="fic">${FOLDER_SVG}</div><b>${esc(name)}</b><small>${drvCount(sub)} ${t('lib_files')}</small></div>`).join('') + `</div>`;
  if (files.length) html += files.map(([name, v]) => `<div class="lf drv" data-l="${esc(v.file.link)}"><span class="fi">${FILE_SVG}</span><b>${esc(name)}</b><small>${esc(v.file.modified || '').slice(0, 10)}</small><span class="rv">${fsize(v.file.size)}</span><span class="tag">${t('drv_open')}</span></div>`).join('');
  body.innerHTML = html || `<div class="empty">${t('lib_empty')}</div>`;
  body.querySelectorAll('.fcard').forEach(el => el.onclick = () => { drvPath.push(el.dataset.n); renderLibrary(); });
  body.querySelectorAll('.lf.drv').forEach(el => el.onclick = () => window.open(el.dataset.l, '_blank'));
}
function renderLibrary() {
  $('#segDev').classList.toggle('on', libView === 'dev'); $('#segDrv').classList.toggle('on', libView === 'drv');
  if (libView === 'drv') return renderDrive();
  $('#dlZip').style.display = '';
  const body = $('#libbody'), C = $('#crumbs'); $('#dlZip').textContent = t('lib_zip');
  const n = docs.filter(d => d.result).length; $('#libInfo').textContent = n ? `${n} ${t('docs')}` : '';
  if (!n) { C.innerHTML = ''; body.innerHTML = `<div class="empty">${t('lib_empty')}</div>`; return; }
  const tree = typeTree();
  const labels = [t('t_library'), ...libPath];
  C.innerHTML = labels.map((s, i) => `<span class="cr${i === labels.length - 1 ? ' on' : ''}" data-i="${i}">${esc(s)}</span>`).join('<span class="sep">›</span>');
  C.querySelectorAll('.cr').forEach(el => el.onclick = () => { const i = +el.dataset.i; if (i < labels.length - 1) { libPath = libPath.slice(0, i); renderLibrary(); } });
  let node = tree, bad = false; for (const seg of libPath) { node = (node || {})[seg]; if (!node) { bad = true; break; } }
  if (bad) { libPath = []; renderLibrary(); return; }
  if (libPath.length < 3) {
    let entries = Object.entries(node);
    entries = libPath.length === 0 ? entries.sort((x, y) => sortTypes(x[0], y[0])) : entries.sort((x, y) => x[0].localeCompare(y[0]));
    body.innerHTML = `<div class="fgrid">` + entries.map(([name, sub]) => `<div class="fcard" data-n="${esc(name)}"><div class="fic">${FOLDER_SVG}</div><b>${esc(name)}</b><small>${kidCount(sub)} ${t('lib_files')}</small></div>`).join('') + `</div>`;
    body.querySelectorAll('.fcard').forEach(el => el.onclick = () => { libPath.push(el.dataset.n); renderLibrary(); });
  } else {
    const fileRow = (e, old) => `<div class="lf${old ? ' old' : ''}" data-id="${e.d.id}"><span class="fi">${old ? '↳' : FILE_SVG}</span><b>${esc(e.p.code)}${e.p.ext}</b>${old ? '' : `<span class="tag green">${t('latestTag')}</span>`}<small>${esc(FV(e.d, 'subject'))}</small><span class="rv">Rev ${esc(FV(e.d, 'revision'))}</span></div>`;
    let html = ''; for (const g of Object.values(node)) { html += fileRow(g[0], false); if (g.length > 1) html += `<div class="sup"><small>${t('lib_sup')}</small>${g.slice(1).map(e => fileRow(e, true)).join('')}</div>`; }
    body.innerHTML = html || `<div class="empty">${t('lib_empty')}</div>`;
    body.querySelectorAll('.lf').forEach(e => e.onclick = () => openDoc(+e.dataset.id));
  }
}
$('#dlZip').onclick = async () => {
  const ok = docs.filter(d => d.result); if (!ok.length) return; const btn = $('#dlZip'); btn.disabled = true; const old = btn.textContent; btn.textContent = '...';
  try { const JZ = (await import('https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm')).default; const z = new JZ(); const used = new Set();
    for (const d of ok) { const p = place(d); const latest = d.latest !== false; let path = `${safe(p.type)}/${p.proj}/${p.disc}/${latest ? '' : 'Superseded/'}${p.code}${p.ext}`; let i = 2; while (used.has(path.toLowerCase())) path = path.replace(/(\.[a-z0-9]+)$/i, `_${i++}$1`); used.add(path.toLowerCase()); z.file(path, d.file); }
    z.file('Register.csv', '\ufeff' + rows().map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\r\n'));
    const blob = await z.generateAsync({ type: 'blob' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'DocuMind-organized.zip'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (e) { alert('ZIP failed: ' + (e.message || e)); } btn.disabled = false; btn.textContent = old; };
