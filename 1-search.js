// Global search: RFP log, RFI log and every Drive file
(function () {
  var bar = document.createElement('div');
  bar.id = 'gsBar';
  bar.innerHTML = '<input id="gsInput" type="search" autocomplete="off" placeholder="Search both logs and all files... / ابحث في اللوجات وكل الملفات"><span id="gsCount"></span><button id="gsClear" type="button" hidden>✕</button>';
  var res = document.createElement('div');
  res.id = 'gsRes'; res.hidden = true;
  var st = document.createElement('style');
  st.textContent = '#gsBar{position:sticky;top:0;z-index:6;display:flex;gap:8px;align-items:center;padding:8px 16px;background:#fff;border-bottom:1px solid #e1e6ef}#gsInput{flex:1;font:inherit;font-size:16px;padding:10px 14px;border:2px solid #2457e6;border-radius:10px;outline:0}#gsCount{color:#6b7a90;font-size:13px;white-space:nowrap}#gsClear{border:0;background:#eef1f7;border-radius:8px;padding:8px 12px;cursor:pointer;font:inherit}#gsRes{max-width:1100px;margin:12px auto;padding:0 16px}.gsh{font-weight:700;margin:14px 0 6px}.gsr{background:#fff;border:1px solid #e1e6ef;border-radius:10px;padding:8px 12px;margin:6px 0;font-size:14px;word-break:break-word}.gsr small{color:#6b7a90;display:block}.gsr a{color:#2457e6;font-weight:600;text-decoration:none}.gsr mark{background:#ffe58a;padding:0 1px}.gsn{color:#6b7a90;padding:20px;text-align:center}';
  document.head.appendChild(st);
  var hdr = document.querySelector('header.top');
  hdr.after(bar); bar.after(res);
  var inp = bar.querySelector('#gsInput'), cnt = bar.querySelector('#gsCount'), clr = bar.querySelector('#gsClear');
  var main = document.querySelector('main');
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function norm(s) { return String(s || '').toLowerCase().replace(/[\u064b-\u065f]/g, ''); }
  function key(n) { var m = String(n).replace(/\s+/g, '').match(/(RFI|RFP|MAT|SD)-([A-Z]+)-0*(\d+)/i); return m ? (m[1] + '-' + m[2] + '-' + m[3]).toUpperCase() : ''; }
  var idx = null;
  function files() { return ((window.DRIVE_INDEX && window.DRIVE_INDEX.items) || []).filter(function (x) { return !x.folder; }); }
  function link(t, code) {
    if (t && /^https?:/i.test(t)) return t;
    if (!idx) { idx = {}; files().forEach(function (x) { var k = key(x.name); if (k) (idx[k] = idx[k] || []).push(x); }); }
    var base = t ? decodeURIComponent(String(t).split('/').pop()) : '';
    var k = key(base) || key(code), c = k && idx[k];
    if (!c) return '';
    var rev = (String(base || code).replace(/\s+/g, '').match(/REV\.?0*(\d+)/i) || [])[1];
    var hit = c.find(function (x) { return rev !== undefined && (x.name.replace(/\s+/g, '').match(/REV\.?0*(\d+)/i) || [])[1] === rev; }) || c[0];
    return hit.link;
  }
  function hl(text, terms) {
    var s = esc(text);
    terms.forEach(function (t) { if (!t) return; var e = esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); s = s.replace(new RegExp('(' + e + ')', 'ig'), '<mark>$1</mark>'); });
    return s;
  }
  var LIM = 60;
  function run() {
    var q = inp.value.trim();
    clr.hidden = !q;
    if (!q) { res.hidden = true; main.hidden = false; cnt.textContent = ''; return; }
    var terms = norm(q).split(/\s+/).filter(Boolean);
    var all = function (s) { var n = norm(s); return terms.every(function (t) { return n.indexOf(t) >= 0; }); };
    var out = { rfp: [], rfi: [], file: [] };
    ['rfp', 'rfi'].forEach(function (ty) {
      var D = window.DM_LOGS && window.DM_LOGS[ty]; if (!D) return;
      Object.keys(D.sheets).forEach(function (sn) {
        var SH = D.sheets[sn];
        SH.rows.forEach(function (r, i) {
          if (!all(r.join(' ') + ' ' + sn)) return;
          var code = r.find(function (c) { return /-(RFI|RFP)-|REV/i.test(c); }) || r[1] || r[0];
          out[ty].push({ sheet: sn, row: i + 2, code: code, cells: r, url: link(SH.links && SH.links[i], code) });
        });
      });
    });
    files().forEach(function (x) { if (all(x.name + ' ' + x.path)) out.file.push(x); });
    var total = out.rfp.length + out.rfi.length + out.file.length;
    cnt.textContent = total + ' results';
    var h = '';
    [['rfp', 'RFP log'], ['rfi', 'RFI log']].forEach(function (p) {
      var a = out[p[0]]; if (!a.length) return;
      h += '<div class="gsh">' + p[1] + ' (' + a.length + ')</div>';
      a.slice(0, LIM).forEach(function (m) {
        var txt = m.cells.filter(Boolean).join(' | ');
        h += '<div class="gsr"><small>' + p[1] + ' / ' + esc(m.sheet) + ' / row ' + m.row + '</small>' + hl(txt, terms) + (m.url ? ' <a href="' + esc(m.url) + '" target="_blank" rel="noopener">Open file ↗</a>' : '') + '</div>';
      });
      if (a.length > LIM) h += '<div class="gsn">Showing first ' + LIM + '. Type more to narrow.</div>';
    });
    if (out.file.length) {
      h += '<div class="gsh">Drive files (' + out.file.length + ')</div>';
      out.file.slice(0, LIM).forEach(function (x) {
        h += '<div class="gsr"><a href="' + esc(x.link) + '" target="_blank" rel="noopener">' + hl(x.name, terms) + '</a><small>' + esc(x.path) + '</small></div>';
      });
      if (out.file.length > LIM) h += '<div class="gsn">Showing first ' + LIM + '. Type more to narrow.</div>';
    }
    if (!total) h = '<div class="gsn">No results for "' + esc(q) + '"</div>';
    res.innerHTML = h; res.hidden = false; main.hidden = true;
  }
  var tm; inp.addEventListener('input', function () { clearTimeout(tm); tm = setTimeout(run, 120); });
  clr.onclick = function () { inp.value = ''; run(); inp.focus(); };
})();
