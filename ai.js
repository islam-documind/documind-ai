// Optional AI reading step (Google Gemini free tier). The key is typed by the user and stays in this browser only.
const MODELS = ['gemini-3-flash-preview', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-flash-latest'];
export const getKey = () => localStorage.getItem('dmGeminiKey') || '';
export const setKey = k => k ? localStorage.setItem('dmGeminiKey', k.trim()) : localStorage.removeItem('dmGeminiKey');
const PROMPT = `You read one page of an engineering Request-for-Proposal / transmittal form (English, sometimes Arabic, may be a phone photo with stamps and handwriting). Return ONLY JSON with these keys (string, empty string if not visible, never guess):
reference (full document number, e.g. NBS-PTJ-ECG-RFP-ARCH-027-REV.01), revision_box (number in the "Revision:" box), date (issue date as YYYY-MM-DD), project (Location Name box), subject (text after "Contractor Reason for"), from (contractor company), status (one of approved, approved_with_comments, rejected, open: based on the designer reply / ER response sections, including handwritten text and stamps; open if no reply), reply_text (handwritten or typed reply text, short).`;
async function call(model, key, b64) {
  const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 45000);
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: 'image/jpeg', data: b64 } }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } }) });
  clearTimeout(to);
  if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
  const j = await r.json(); const txt = j.candidates?.[0]?.content?.parts?.filter(p => p.text).map(p => p.text).join('') || '{}';
  return JSON.parse(txt.replace(/^```json|```$/g, ''));
}
export async function readWithAI(canvas) {
  const key = getKey(); if (!key) return null;
  const b64 = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  let last;
  for (const m of MODELS) {
    for (let a = 0; a < 2; a++) {
      try { const o = await call(m, key, b64); o.__model = m; return Array.isArray(o) ? o[0] : o; }
      catch (e) { last = e; if (e.status === 429 || e.status === 503) { await new Promise(r => setTimeout(r, 3000)); continue; } break; }
    }
    if (last && (last.status === 400 || last.status === 403)) break; // bad key: do not try other models
  }
  throw last || new Error('AI failed');
}
const ST = { approved: 'Approved', approved_with_comments: 'Approved with comments', rejected: 'Rejected', open: 'Open / no reply found' };
export function mergeAI(result, ai, scanned) {
  const F = result.fields; const log = [];
  const put = (k, v, how) => { if (!v) return; const cur = F[k]; if (cur && cur.conf >= .85 && cur.value) return; F[k] = { value: v, conf: .9, page: 1, start: 0, end: 0, how }; log.push(k); };
  const sj = (ai.subject || '').trim(); if (scanned && sj.length > 3) { result.fields.subject = { value: sj, conf: .9, page: 1, start: 0, end: 0, how: 'AI reading (scan)' }; log.push('subject'); } else put('subject', sj, 'AI reading'); put('project', (ai.project || '').trim(), 'AI reading'); put('from', (ai.from || '').trim(), 'AI reading');
  if (/^\d{4}-\d{2}-\d{2}$/.test(ai.date || '')) put('date', ai.date, 'AI reading');
  if (ai.status && ST[ai.status]) { const cur = F.status; if (!cur || cur.conf < .85 || /no reply/i.test(cur.value) && ai.status !== 'open') { F.status = { value: ST[ai.status] + (ai.reply_text ? ' (' + ai.reply_text.slice(0, 60) + ')' : ''), conf: .8, page: 1, start: 0, end: 0, how: 'AI reading of reply/handwriting' }; log.push('status'); } }
  const ref = (ai.reference || '').trim(); if (ref && F.reference && !F.reference.value.includes(ref.replace(/\s/g, '')) && F.reference.conf < .85) { F.reference = { ...F.reference, value: ref, conf: .8, how: 'AI reading' }; log.push('reference'); }
  const rb = String(ai.revision_box || '').replace(/\D/g, ''); if (rb && F.revision && +rb !== +F.revision.value && !result.notes.some(n => n.code === 'REV_BOX')) result.notes.push({ code: 'REV_BOX', msg: `AI read Revision box = ${rb}, but extracted revision is ${F.revision.value}`, page: 1 });
  result.ai = { model: ai.__model, fields: log }; return log;
}
