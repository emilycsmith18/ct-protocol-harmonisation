/* Canon Aquilion EP Export (ProtocolSummary.html) parser.
   Verified port of a Python reference parser (identical output on 18 real exports, Aquilion Prime SP and ONE 320, software V10.x).
   Pure JS: runs in a Web Worker and in Node (for verification against the Python output). */

const WS_RE = /[\t\n\v\f\r \x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g; // canonical whitespace set
function norm(s) {
  let t = s.replace(WS_RE, ' ');
  if (t.charCodeAt(0) === 32) t = t.slice(1);
  if (t.length && t.charCodeAt(t.length - 1) === 32) t = t.slice(0, -1);
  return t;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\xa0', copy: '\xa9', reg: '\xae', deg: '\xb0',
  micro: '\xb5', plusmn: '\xb1', times: '\xd7', sup2: '\xb2', sup3: '\xb3', middot: '\xb7', ndash: '\u2013', mdash: '\u2014',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', hellip: '\u2026', le: '\u2264', ge: '\u2265' };
const ENT_LEGACY = { amp: 1, lt: 1, gt: 1, quot: 1, nbsp: 1, copy: 1, reg: 1 };
function unescapeHtml(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[A-Za-z][A-Za-z0-9]*;?)/g, (m, g) => {
    if (g[0] === '#') {
      const num = g[1] === 'x' || g[1] === 'X' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
      if (!isFinite(num) || num > 0x10ffff || (num >= 0xd800 && num <= 0xdfff)) return '\ufffd';
      return num === 0 ? '\ufffd' : String.fromCodePoint(num);
    }
    const semi = g.endsWith(';');
    const name = semi ? g.slice(0, -1) : g;
    if (semi && ENT[name] !== undefined) return ENT[name];
    if (!semi && ENT_LEGACY[name]) return ENT[name];
    return m;
  });
}

/* Minimal event tokenizer for the malformed export HTML. */
function tokenize(html, h) {
  const n = html.length;
  let i = 0;
  const isAlpha = c => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  const isWs = c => c === 32 || c === 9 || c === 10 || c === 13 || c === 12;
  while (i < n) {
    let j = html.indexOf('<', i);
    if (j < 0) { h.data(unescapeHtml(html.slice(i))); break; }
    if (j > i) h.data(unescapeHtml(html.slice(i, j)));
    i = j;
    const c1 = html.charCodeAt(i + 1);
    if (isAlpha(c1)) {
      // start tag
      let k = i + 1;
      while (k < n) { const c = html.charCodeAt(k); if (isWs(c) || c === 47 || c === 62 || c === 0) break; k++; }
      const tag = html.slice(i + 1, k).toLowerCase();
      const attrs = {};
      let selfClose = false, closed = false;
      while (k < n) {
        let c = html.charCodeAt(k);
        if (isWs(c)) { k++; continue; }
        if (c === 62) { k++; closed = true; break; }
        if (c === 47) { if (html.charCodeAt(k + 1) === 62) { selfClose = true; k += 2; closed = true; break; } k++; continue; }
        // attribute name
        let a0 = k;
        k++;
        while (k < n) { c = html.charCodeAt(k); if (isWs(c) || c === 47 || c === 61 || c === 62) break; k++; }
        const name = html.slice(a0, k).toLowerCase();
        let p = k; while (p < n && isWs(html.charCodeAt(p))) p++;
        let val = null;
        if (html.charCodeAt(p) === 61) {
          p++; while (p < n && html.charCodeAt(p) === 61) p++;
          while (p < n && isWs(html.charCodeAt(p))) p++;
          const q = html.charCodeAt(p);
          if (q === 34 || q === 39) {
            const e = html.indexOf(String.fromCharCode(q), p + 1);
            const end = e < 0 ? n : e;
            val = unescapeHtml(html.slice(p + 1, end)); k = end + 1;
          } else {
            let e = p; while (e < n) { const c2 = html.charCodeAt(e); if (isWs(c2) || c2 === 62) break; e++; }
            val = unescapeHtml(html.slice(p, e)); k = e;
          }
        }
        if (!(name in attrs)) attrs[name] = val; // keep the final duplicate attribute value
        else attrs[name] = val;
      }
      if (!closed) { h.data(html.slice(i)); break; }
      i = k;
      if (selfClose) { h.start(tag, attrs); h.end(tag); continue; }
      h.start(tag, attrs);
      if (tag === 'script' || tag === 'style') {
        const re = new RegExp('</' + tag + '(?=[\\t\\n\\r\\f />])', 'ig');
        re.lastIndex = i;
        const m = re.exec(html);
        const e = m ? m.index : n;
        if (e > i) h.data(html.slice(i, e));
        i = e;
      }
      continue;
    }
    if (c1 === 47) { // '/'
      if (isAlpha(html.charCodeAt(i + 2))) {
        let k = i + 2;
        while (k < n) { const c = html.charCodeAt(k); if (isWs(c) || c === 47 || c === 62 || c === 0) break; k++; }
        const tag = html.slice(i + 2, k).toLowerCase();
        const e = html.indexOf('>', k);
        i = e < 0 ? n : e + 1;
        h.end(tag);
        continue;
      }
      const e = html.indexOf('>', i + 2); i = e < 0 ? n : e + 1; continue;
    }
    if (html.startsWith('<!--', i)) { const e = html.indexOf('-->', i + 4); i = e < 0 ? n : e + 3; continue; }
    if (c1 === 33 || c1 === 63) { const e = html.indexOf('>', i + 2); i = e < 0 ? n : e + 1; continue; }
    h.data('<'); i += 1;
  }
}

function parseEP(text) {
  const st = {
    meta: {}, exams: [], tree: null, ptype: null, region: null, section: 'exam', exam: null, series: null,
    pending_label: null, mode: null, rows: [], cells: [], capture: null, div_stack: [], headers: {}, sure_raw: [], _meta_key: null,
  };
  function newSeries(stype) {
    st.series = { type: stype, label: st.pending_label, params: {}, scanogram: [], recons: [], multiview: [] };
    st.pending_label = null;
    st.mode = 'scan';
    if (st.exam !== null) st.exam.series.push(st.series);
  }
  function finishCapture() {
    if (!st.capture) return;
    const kind = st.capture[0], txt = norm(st.capture[1]); st.capture = null;
    if (kind === 'tree') { st.tree = txt; st.ptype = null; st.region = null; }
    else if (kind === 'ptype') { st.ptype = txt; st.region = null; }
    else if (kind === 'region') st.region = txt;
    else if (kind === 'meta1') st._meta_key = txt.replace(/[: ]+$/, '').trim();
    else if (kind === 'meta2') { if (st._meta_key) st.meta[st._meta_key] = txt; }
    else if (kind === 'sure') st.sure_raw.push([['__tree__', txt]]);
    else if (kind === 'exam' && st.section === 'exam') {
      const m = txt.match(/^(.*?)\s*\((\d+)\)$/s);
      const name = m ? m[1] : txt, idx = m ? parseInt(m[2], 10) : null;
      st.exam = { tree: st.tree, ptype: st.ptype, region: st.region, name, idx, series: [] };
      st.exams.push(st.exam);
      st.series = null; st.pending_label = null;
    }
  }
  function processRow(row, depth) {
    const ths = row.filter(c => c[0] === 'th'), tds = row.filter(c => c[0] === 'td');
    if (st.section === 'sure') { st.sure_raw.push(row.map(c => [c[0], norm(c[1])])); return; }
    if (st.series === null) return;
    if (ths.length && !tds.length) {
      const hdr = ths.filter(c => { const t = norm(c[1]); return t && !('_img' in c[2]) && c[2].colspan !== '17' && c[2].colspan !== '20' && t !== 'Recon Details'; }).map(c => norm(c[1]));
      if (!hdr.length) return;
      if (hdr[0] === 'Multiview') { st.headers[depth] = ['__MV__']; return; }
      const cur = st.headers[depth];
      if (cur && cur.length === 1 && cur[0] === '__MV__') return;
      st.headers[depth] = hdr;
      // SEMAR / BHC come in their own table with one row per recon, in the same order as the Reconstruction table above.
      if (hdr[0] === 'Reconstruction') st.reconStart = st.series.recons.length;
      if (hdr[0] === 'SEMAR') st.semarRow = 0;
      return;
    }
    if (tds.length && !ths.length) {
      const hdr = st.headers[depth];
      if (!hdr || !hdr.length) return;
      let vals = tds.map(c => norm(c[1]));
      if (hdr.length === 1 && hdr[0] === '__MV__') { st.series.multiview.push(vals); return; }
      vals = vals.filter((v, ix) => !(tds[ix][2].colspan && v === ''));
      // Shuttle helical rows have a Mode heading but leave out its (blank) cell, so every later value would sit one
      // column early (collimation under Mode, kV under Pitch...). Spot that by a collimation under Mode and skip Mode.
      const mi = hdr.indexOf('Mode');
      if (vals.length === hdr.length - 1 && mi >= 0 && hdr[mi + 1] === 'Collimation' && /^\d+(\.\d+)?\s*x\s*\d+$/.test(vals[mi] || '')) vals.splice(mi, 0, '');
      const rec = {};
      const L = Math.min(hdr.length, vals.length);
      for (let x = 0; x < L; x++) rec[hdr[x]] = vals[x];
      if (vals.length !== hdr.length) rec.__mismatch__ = `${hdr.length}h/${vals.length}v`;
      const s = st.series;
      if (s.type === 'Scanogram') s.scanogram.push(rec);
      else if (hdr[0] === 'Reconstruction') s.recons.push(rec);
      else if (hdr[0] === 'SEMAR' && s.recons.length && st.mode === 'recon') Object.assign(s.recons[(st.reconStart || 0) + (st.semarRow++ || 0)] || s.recons[s.recons.length - 1], rec);
      else if (st.mode === 'recon' && s.recons.length) Object.assign(s.recons[s.recons.length - 1], rec);
      else Object.assign(s.params, rec);
    }
  }
  tokenize(text, {
    start(tag, a) {
      const cls = a.class || '';
      if (tag === 'div') {
        st.div_stack.push(cls);
        if (cls.includes('subTabs_3')) st.capture = ['region', ''];
        else if (cls.includes('subTabs_4')) st.capture = ['exam', ''];
      } else if (tag === 'span') {
        const sid = a.id || '';
        if (sid === 'toshibaProtocol' || sid === 'serviceProtocol') { st.capture = ['tree', '']; st.section = 'exam'; }
        else if (sid === 'examAdult') st.capture = ['ptype', ''];
        else if (sid.startsWith('SureIQ') || sid.startsWith('SureExp')) { st.capture = ['sure', '']; st.section = 'sure'; }
        else if (cls === 'item1') st.capture = ['meta1', ''];
        else if (cls === 'item2') st.capture = ['meta2', ''];
      } else if (tag === 'tr') {
        st.rows.push([]);
      } else if (tag === 'th' || tag === 'td') {
        const cell = [tag, '', a];
        if (st.rows.length) st.rows[st.rows.length - 1].push(cell);
        st.cells.push(cell);
      } else if (tag === 'img' && st.cells.length) {
        const m = /^images\/([\w-]+)\.png/.exec(a.src || '');
        const top = st.cells[st.cells.length - 1];
        // A series header carries an icon named after the series type. Some types have a blank icon (<img src="">, e.g.
        // Sh-Helical, the shuttle helical used for perfusion): '' here, and the header text gives the type instead.
        if (top[0] === 'th') top[2]._img = m ? m[1] : '';
      }
    },
    end(tag) {
      if (tag === 'div') { st.div_stack.pop(); }
      else if (tag === 'span') { if (st.capture && st.capture[1].trim()) finishCapture(); }
      else if (tag === 'th' || tag === 'td') {
        if (st.cells.length) {
          const cell = st.cells.pop();
          if (cell[0] === 'th' && '_img' in cell[2] && st.section === 'exam') newSeries(cell[2]._img || norm(cell[1]).replace(/-/g, '_') || 'Unknown');
          else if (cell[0] === 'th' && norm(cell[1]) === 'Recon Details') st.mode = 'recon';
          else if (cell[0] === 'th' && cell[2].colspan === '17' && (cell[2].class || '').includes('textLeft')) st.pending_label = norm(cell[1]);
        }
      } else if (tag === 'tr') {
        if (st.rows.length) { const row = st.rows.pop(); processRow(row, st.rows.length); }
      }
    },
    data(d) {
      if (st.capture !== null) st.capture[1] += d;
      if (st.cells.length) st.cells[st.cells.length - 1][1] += d;
    },
  });
  return { meta: st.meta, exams: st.exams, sure_raw: st.sure_raw };
}

/* build_tables.parse_sure: returns {iq, se, co} */
function parseSure(raw, hasDefault) {
  const iq = [], se = [], co = [];
  let tree = null, buf = [], hdr = null, kind = null, ac = 0, hn = 0, seTree = null, sePt = null;
  for (const row of raw) {
    if (!row.length) continue;
    if (row[0][0] === '__tree__') { tree = row[0][1]; continue; }
    if (row[0][1] === 'Quick Links:') {
      const ql = row.length > 1 ? row[1][1] : '';
      if (ql.startsWith('Adult | Child')) { ac++; hn = 0; seTree = hasDefault && ac === 1 ? 'Default' : 'User'; }
      else if (ql.startsWith('Head | Neck | All | ECG')) { hn++; sePt = hn === 1 ? 'Adult' : 'Child'; }
      else if (ql.startsWith('Adult | Contrast')) seTree = 'Contrast';
      buf = []; continue;
    }
    if (row.every(c => c[0] === 'th') && row.length > 2) {
      hdr = row.map(c => c[1]);
      kind = hdr[0] === 'Selection' ? 'iq' : (hdr[0] === 'Name' && hdr[1] === 'SD') ? 'se' : hdr[0] === 'Phase' ? 'co' : 'other';
      continue;
    }
    if (row[0][0] === 'th' && row.length <= 2) {
      const label = row[0][1];
      for (const [k, h, vals] of buf) {
        const rec = {};
        const L = Math.min(h.length, vals.length);
        for (let x = 0; x < L; x++) rec[h[x]] = vals[x];
        rec.group = label;
        if (k === 'iq') { rec.tree = tree; iq.push(rec); }
        else if (k === 'se') { rec.tree = seTree; rec.ptype = sePt; se.push(rec); }
        else if (k === 'co') { rec.tree = 'User'; co.push(rec); }
      }
      buf = []; continue;
    }
    if (hdr && row.every(c => c[0] === 'td')) buf.push([kind, hdr, row.map(c => c[1])]);
  }
  return { iq, se, co };
}

function decodeExport(buf) {
  const b = new Uint8Array(buf);
  let enc = 'utf-8';
  if (b[0] === 0xff && b[1] === 0xfe) enc = 'utf-16le';
  else if (b[0] === 0xfe && b[1] === 0xff) enc = 'utf-16be';
  else if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) enc = 'utf-8';
  else { let z = 0; const L = Math.min(b.length, 4000); for (let i = 1; i < L; i += 2) if (b[i] === 0) z++; if (z > L / 4) enc = 'utf-16le'; }
  return { text: new TextDecoder(enc).decode(b), encoding: enc };
}

export { parseEP, parseSure, decodeExport, norm, tokenize };
