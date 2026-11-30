// DocuMind extraction engine. Runs in browser and node. Pure functions, no network.
export const TYPE_MAP = {
  RFP: 'Request for Proposal', RFI: 'Request for Information', RFA: 'Request for Approval',
  MIR: 'Material Inspection Request', SUB: 'Submittal', MAT: 'Material Submittal', SD: 'Shop Drawing',
  MS: 'Method Statement', NCR: 'Non-Conformance Report', TQ: 'Technical Query', IR: 'Inspection Request'
};
export const DISC_MAP = {
  ARCH: 'Architectural', ARC: 'Architectural', CVL: 'Civil', CIV: 'Civil', STR: 'Structural', MECH: 'Mechanical',
  MEC: 'Mechanical', ELEC: 'Electrical', ELE: 'Electrical', MEP: 'MEP', HVAC: 'HVAC', PLB: 'Plumbing', INF: 'Infrastructure', GEN: 'General'
};
const TYPES = Object.keys(TYPE_MAP).join('|');
// separator tolerant to OCR noise: - _ . space, or a pipe/slash
const SEP = '[\\s\\-_.|/]{1,3}';
const REF_RE = new RegExp(
  '((?:[A-Z0-9]{2,6}' + SEP + '){1,4}?)(' + TYPES + ')' + SEP + '([A-Z]{2,5})' + SEP + '0*(\\d{1,3})(?:' + SEP + 'REV[\\s.\\-_:]*0*(\\d{1,2}))?', 'gi');

const pad = (n, w = 3) => String(n).padStart(w, '0');
export function parseDate(s) {
  const m = s.match(/(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{2,4})/);
  if (!m) return null;
  let [_, d, mo, y] = m; d = +d; mo = +mo; y = +y; if (y < 100) y += 2000;
  if (mo > 12 && d <= 12) [d, mo] = [mo, d];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  return `${y}-${pad(mo, 2)}-${pad(d, 2)}`;
}
function findAll(re, text) { re.lastIndex = 0; const out = []; let m; while ((m = re.exec(text))) { out.push(m); if (m.index === re.lastIndex) re.lastIndex++; } return out; }

export function parseRef(str) {
  REF_RE.lastIndex = 0; const m = REF_RE.exec(str); if (!m) return null;
  let toks = m[1].trim().replace(/[\s_.|/]+/g, '-').replace(/-+$/, '').toUpperCase().split('-').filter(Boolean);
  while (toks.length && !/^[A-Z]{2,5}$/.test(toks[0])) toks.shift();
  if (toks.length > 3) toks = toks.slice(-3);
  const prefix = toks.join('-');
  return { prefix, type: m[2].toUpperCase(), disc: m[3].toUpperCase(), num: +m[4], rev: m[5] != null ? +m[5] : null, raw: m[0] };
}
export function refKey(r) { return `${r.prefix}-${r.type}-${r.disc}-${pad(r.num)}`; }
export function refLabel(r, rev) { return `${refKey(r)}-REV.${pad(rev ?? r.rev ?? 0, 2)}`; }

function field(value, page, start, end, conf, how) { return { value, page, start, end, conf: Math.round(conf * 100) / 100, how }; }

// pages: [{n, text, method('text'|'ocr'), ocrConf?}]
export function extractDocument(filename, pages) {
  const full = pages.map(p => ({ ...p, off: 0 }));
  const F = {}; const notes = [];
  const base = filename.replace(/\.[a-z0-9]+$/i, '');
  const fileRef = parseRef(base.replace(/-[0-9a-f]{8}$/i, ''));
  // 1. reference number: vote across pages, prefer the header line "Contractor Reference"
  const cands = [];
  for (const p of pages) {
    for (const m of findAll(REF_RE, p.text)) {
      const r = parseRef(m[0]); if (!r) continue;
      const before = p.text.slice(Math.max(0, m.index - 40), m.index);
      const isFooter = /File\s*:/i.test(before);
      cands.push({ r, page: p.n, start: m.index, end: m.index + m[0].length, footer: isFooter, ocr: p.method === 'ocr' });
    }
  }
  const header = cands.filter(c => !c.footer);
  const pick = (header.length ? header : cands);
  const votes = {}; for (const c of pick) { const k = refKey(c.r); votes[k] = (votes[k] || 0) + 1 + (c.page === pages[0].n ? 0.5 : 0); }
  let bestKey = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
  let best = pick.find(c => refKey(c.r) === bestKey);
  if (best) {
    const conf = best.ocr ? 0.82 : 0.97;
    F.reference = field(refLabel(best.r), best.page, best.start, best.end, conf, best.ocr ? 'OCR + pattern' : 'text layer + pattern');
    F._ref = best.r;
  } else if (fileRef) {
    F.reference = field(refLabel(fileRef), 0, 0, 0, 0.55, 'file name only'); F._ref = fileRef;
  }
  let ref = F._ref;
  // OCR garbage guard: when the OCR read disagrees badly with the file name, trust the file name but say so
  if (best && best.ocr && fileRef && (refKey(fileRef) !== refKey(ref))) {
    const bad = !DISC_MAP[ref.disc] || ref.num !== fileRef.num || ref.prefix !== fileRef.prefix;
    if (bad) { notes.push({ code: 'OCR_UNSURE', msg: `OCR read "${ref.raw.trim()}" but the file name says ${refKey(fileRef)}: using the file name, check by eye`, page: best.page, start: best.start, end: best.end });
      const rr = { ...fileRef, rev: ref.rev ?? fileRef.rev }; ref = rr; F._ref = rr; F.reference = field(refLabel(rr), best.page, best.start, best.end, 0.6, 'file name (OCR unreadable)'); }
  }
  // 2. document type
  const allText = pages.map(p => p.text).join('\n');
  const typeCode = ref?.type || (/request\s+for\s+proposal/i.test(allText) ? 'RFP' : /request\s+for\s+information/i.test(allText) ? 'RFI' : null);
  if (typeCode) {
    let loc = null;
    for (const p of pages) { const m = /request\s+for\s*(?:\n\s*)?\s*proposal|request\s+for\s+information/i.exec(p.text); if (m) { loc = { page: p.n, s: m.index, e: m.index + m[0].length }; break; } }
    F.type = loc ? field(`${typeCode} - ${TYPE_MAP[typeCode] || typeCode}`, loc.page, loc.s, loc.e, 0.96, 'form title') : field(`${typeCode} - ${TYPE_MAP[typeCode] || typeCode}`, F.reference?.page ?? 0, F.reference?.start ?? 0, F.reference?.end ?? 0, 0.9, 'reference code');
  }
  // 3. discipline
  if (ref) F.discipline = field(DISC_MAP[ref.disc] || ref.disc, F.reference.page, F.reference.start, F.reference.end, DISC_MAP[ref.disc] ? 0.95 : 0.6, 'code in reference');
  // 4. revision: body label "Revision: NN" (first page) vs REV in reference
  let bodyRev = null;
  for (const p of pages) {
    const ms = findAll(/Revision\s*[:.]?\s*0*(\d{1,2})\b/gi, p.text);
    // first occurrence belongs to the contractor header; later ones are designer boxes
    if (ms.length) { bodyRev = { v: +ms[0][1], page: p.n, s: ms[0].index, e: ms[0].index + ms[0][0].length, ocr: p.method === 'ocr' }; break; }
  }
  if (ref?.rev != null) {
    F.revision = field(pad(ref.rev, 2), F.reference.page, F.reference.start, F.reference.end, 0.95, 'REV in reference');
    if (bodyRev && bodyRev.v !== ref.rev) { F.revision.conf = 0.6; notes.push({ code: 'REV_MISMATCH', msg: `Reference says REV.${pad(ref.rev, 2)} but the form box says Revision: ${pad(bodyRev.v, 2)}`, page: bodyRev.page, start: bodyRev.s, end: bodyRev.e }); }
  } else if (bodyRev) F.revision = field(pad(bodyRev.v, 2), bodyRev.page, bodyRev.s, bodyRev.e, bodyRev.ocr ? 0.7 : 0.9, 'Revision box');
  if (fileRef && ref && !notes.some(n=>n.code==='OCR_UNSURE') && (fileRef.num !== ref.num || fileRef.disc !== ref.disc || (fileRef.rev != null && ref.rev != null && fileRef.rev !== ref.rev)))
    notes.push({ code: 'FILENAME_MISMATCH', msg: `File name says ${refLabel(fileRef)} but the document says ${refLabel(ref)}`, page: F.reference?.page ?? 0, start: F.reference?.start ?? 0, end: F.reference?.end ?? 0 });
  // footer "File: ..." mismatch
  for (const p of pages) {
    if (p.method === 'ocr') continue; const m = /File\s*:\s*([^\n]*)/i.exec(p.text); if (!m) continue; const fr = parseRef(m[1]);
    if (fr && ref && (fr.num !== ref.num || fr.disc !== ref.disc)) { notes.push({ code: 'FOOTER_MISMATCH', msg: `Page footer names ${refKey(fr)} but the reference is ${refKey(ref)} (copied from another form)`, page: p.n, start: m.index, end: m.index + m[0].length }); break; }
  }
  // 5. date: issue date = first dd/mm/yyyy before the "Reason for" line on any page
  const p1 = pages[0];
  for (const p of pages) {
    const cut = p.text.search(/Reason\s+for/i);
    const region = cut > 0 ? p.text.slice(0, cut) : p.text.slice(0, 900);
    const ds = findAll(/\d{1,2}\s*[\/.\-]\s*\d{1,2}\s*[\/.\-]\s*\d{2,4}/g, region).filter(m => parseDate(m[0]));
    if (ds.length) { const m = ds[0]; F.date = field(parseDate(m[0]), p.n, m.index, m.index + m[0].length, p.method === 'ocr' ? 0.8 : 0.95, 'issue date in header'); break; }
  }
  if (!F.date) {
    for (const p of pages) { const m = findAll(/\d{1,2}\s*[\/.\-]\s*\d{1,2}\s*[\/.\-]\s*\d{2,4}/g, p.text).find(m => parseDate(m[0])); if (m) { F.date = field(parseDate(m[0]), p.n, m.index, m.index + m[0].length, 0.5, 'first date found'); break; } }
  }
  if (!F.date) notes.push({ code: 'NO_DATE', msg: 'No date could be read', page: p1.n, start: 0, end: 0 });
  // 6. subject
  for (const p of pages) {
    const m = new RegExp((p.method === 'ocr' ? '' : 'Contractor\\s+') + 'Reason\\s+for\\s+(?:RFP|RFI|[A-Z]{2,4})' + String.raw`\s*[:.]?\s*([\s\S]{3,200}?)(?=\s*\n\s*\n|\s*Contractor\s+Reference\s+Doc|\s*Contractor\s+Request|\n\s*Contractor)`, 'i').exec(p.text); const _unused = /Reason\s+for\s+(?:RFP|RFI|[A-Z]{2,4})\s*[:.]?\s*([\s\S]{3,200}?)(?=\s*\n\s*\n|\s*Contractor\s+Reference\s+Doc|\s*Contractor\s+Request|\n\s*Contractor)/i.exec(p.text);
    if (m) { let v = m[1].replace(/\s+/g, ' ').trim(); if (p.method === 'ocr') v = v.split(/\s[\\|\/\[]|\s[^\sA-Za-z0-9]{1,2}\s*,|\s\w{1,5}\s[\\\/]/)[0].replace(/[\s—\-,]+$/, ''); const s = m.index + m[0].indexOf(m[1]); F.subject = field(v, p.n, s, s + m[1].length, p.method === 'ocr' ? 0.8 : 0.96, 'Reason for ' + (typeCode || 'request')); break; }
  }
  // 7. project / location
  const BL = /^(Contractor|Designer|Name|Sign|Date|Designation|ISSUED|Company|Reference|Location|Revision|Petrojet|ECG)$/i;
  for (const p of pages) {
    const li = /Location\s+Name/i.exec(p.text); if (!li) continue;
    const seg = p.text.slice(li.index + li[0].length, li.index + 400); let off = li.index + li[0].length; let found = null;
    for (const m of findAll(/[A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+){0,3}/g, seg)) { const ws = m[0].split(' '); if (BL.test(ws[0]) || /^Consultant|Engineering$/i.test(ws[0])) continue; let k = ws.findIndex(w => BL.test(w)); if (k < 0) k = ws.length; const txt = ws.slice(0, k).join(' '); if (txt.length < 4) continue; found = { 0: txt, index: m.index }; break; }
    if (found) { const s0 = off + found.index; F.project = field(found[0], p.n, s0, s0 + found[0].length, p.method === 'ocr' ? 0.78 : 0.92, 'Location Name box'); break; }
  }
  if (!F.project) { const m = /(Nub\w{2,5}\s+Stat\w{3,5})/i.exec(allText); if (m) { const pg = pages.find(p => p.text.includes(m[0])); F.project = field('Nubaria Station', pg.n, pg.text.indexOf(m[0]), pg.text.indexOf(m[0]) + m[0].length, 0.7, 'known place name'); } }
  // 8. parties
  for (const p of pages) {
    const c = /Contractor\s+Company/i.exec(p.text); const d = /Designer\s+Company/i.exec(p.text);
    if (c && d) {
      const row = p.text.slice(d.index, d.index + 400).split('\n').slice(0, 3).join(' ');
      const m = /\b(Petrojet|ECG|Orascom|Hassan Allam|Arab Contractors)\b[\s\S]{0,60}?\b(ECG|Petrojet|[A-Z]{3,12})\b/.exec(p.text.slice(c.index, c.index + 400));
      if (m) { const s = c.index + m.index; F.from = field(m[1], p.n, s, s + m[1].length, 0.8, 'Contractor Company box'); break; }
    }
  }
  // 9. status from the reply sections
  const replyTxt = [];
  for (const p of pages) {
    const m = /(?:RESPONSE\s+from\s+ER|ER\s*Reply|ER\s+Reply|Response\s+from\s+Designer|Designer\s*Reply)[\s\S]*/i.exec(p.text);
    if (m) replyTxt.push({ page: p.n, start: m.index, text: m[0] });
  }
  const STAT = [
    [/not\s+clear|unclear/i, 'Returned: not clear', 'amber'],
    [/reject|not\s+approved|disapprov/i, 'Rejected', 'red'],
    [/revise\s+and\s+resubmit|resubmit|approved\s+as\s+noted|comments?\s+(?:shall|to)\s+be\s+(?:incorporated|addressed)|stick\s+with\s+(?:all\s+)?(?:designer\s+)?comments/i, 'Approved as noted', 'amber'],
    [/accepted\s+in\s+principle|no\s+objection|approved|confirmed|accepted|agree/i, 'Approved', 'green'],
  ];
  let status = null;
  for (const r of replyTxt) {
    const body = r.text.replace(/Name\s+Sign\s+Date\s+Designation/gi, '').replace(/RESPONSE from ER: See also Attached/gi, '');
    for (const [re, label, tone] of STAT) {
      const m = re.exec(body);
      if (m) { const idx = r.text.search(re); status = { value: label, tone, page: r.page, start: r.start + Math.max(0, idx), end: r.start + Math.max(0, idx) + m[0].length }; break; }
    }
    if (status) break;
  }
  if (!status) for (const p of pages) { const m = /(?:ER\s+Reply|ER\s+Confirmed|Approved|No Objection|Accepted)[^\n]{0,80}/i.exec(p.text); if (m && p.n > 1) { status = { value: /approved|accepted|confirmed|no objection/i.test(m[0]) ? 'Approved' : 'Replied', tone: 'green', page: p.n, start: m.index, end: m.index + m[0].length }; break; } }
  if (status) F.status = field(status.value, status.page, status.start, status.end, 0.8, 'reply text'); else F.status = field('Open / no reply found', 0, 0, 0, pages.some(p => p.method === 'ocr') ? 0.6 : 0.85, pages.some(p => p.method === 'ocr') ? 'scan: handwriting not read' : 'no reply text');
  // scan quality
  const ocrPages = pages.filter(p => p.method === 'ocr');
  const quality = ocrPages.length ? Math.round(ocrPages.reduce((a, p) => a + (p.ocrConf ?? 60), 0) / ocrPages.length) : 100;
  delete F._ref;
  return { filename, fields: F, notes, ref: ref ? { prefix: ref.prefix, type: ref.type, disc: ref.disc, num: ref.num, rev: ref.rev } : null, quality, ocrPages: ocrPages.length, pageCount: pages.length };
}

// batch checks across documents
export function validateBatch(docs) {
  const issues = [];
  const add = (sev, code, msg, ids) => issues.push({ sev, code, msg, docs: ids });
  for (const d of docs) for (const n of d.notes) add(['NO_DATE','FOOTER_MISMATCH','OCR_UNSURE'].includes(n.code) ? 'warn' : 'error', n.code, n.msg, [d.id]);
  for (const d of docs) { if (!d.ref) add('error', 'NO_REF', 'No reference number could be read', [d.id]); if (d.quality < 70) add('warn', 'LOW_SCAN', `Scan quality ${d.quality}%: check the extracted fields by eye`, [d.id]); for (const [k, f] of Object.entries(d.fields)) if (f.conf < 0.7 && f.page && k !== 'status') add('warn', 'LOW_CONF', `${k} read with ${Math.round(f.conf * 100)}% confidence`, [d.id]); }
  // duplicates: same key + same revision
  const byKey = {};
  for (const d of docs) if (d.ref) { const k = `${d.ref.prefix}-${d.ref.type}-${d.ref.disc}`; (byKey[k] ||= []).push(d); }
  for (const [k, ds] of Object.entries(byKey)) {
    const seen = {};
    for (const d of ds) { const key = `${d.ref.num}|${d.fields.revision?.value}`; (seen[key] ||= []).push(d); }
    for (const [key, list] of Object.entries(seen)) if (list.length > 1) add('error', 'DUPLICATE', `${k}-${key.replace('|', ' REV ')} appears ${list.length} times`, list.map(d => d.id));
    // revision chains
    const byNum = {}; for (const d of ds) (byNum[d.ref.num] ||= []).push(d);
    for (const [num, list] of Object.entries(byNum)) {
      const revs = list.map(d => +d.fields.revision?.value || 0).sort((a, b) => a - b);
      if (new Set(revs).size > 1) {
        add('info', 'REV_CHAIN', `${k}-${String(num).padStart(3, '0')} has revisions ${[...new Set(revs)].map(r => String(r).padStart(2, '0')).join(', ')}: latest is REV.${String(Math.max(...revs)).padStart(2, '0')}`, list.map(d => d.id));
        if (revs[0] > 0 && !revs.includes(0)) add('warn', 'REV_GAP', `${k}-${String(num).padStart(3, '0')}: REV.00 is missing, first file is REV.${String(revs[0]).padStart(2, '0')}`, list.map(d => d.id));
      }
    }
    const nums = [...new Set(ds.map(d => d.ref.num))].sort((a, b) => a - b);
    const miss = []; for (let i = nums[0]; i <= nums[nums.length - 1]; i++) if (!nums.includes(i)) miss.push(i);
    if (miss.length) add('warn', 'GAP', `${k}: numbers missing in this batch: ${miss.map(n => String(n).padStart(3, '0')).join(', ')}`, ds.map(d => d.id));
  }
  return issues;
}

// Fix prefixes that OCR or text splitting cut short, using the batch's most common prefix.
export function harmonize(results) {
  const cnt = {}; for (const r of results) if (r.ref) cnt[r.ref.prefix] = (cnt[r.ref.prefix] || 0) + 1;
  const P = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0]; if (!P) return;
  for (const r of results) if (r.ref && r.ref.prefix !== P && (P.endsWith(r.ref.prefix) || r.ref.prefix.endsWith(P.split('-').pop()))) {
    r.ref.prefix = P; const f = r.fields.reference; if (f) { f.value = refLabel(r.ref, +r.fields.revision?.value); f.how += ' + batch prefix'; }
  }
}
