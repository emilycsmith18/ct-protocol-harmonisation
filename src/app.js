import {
  alignRecons, regionRank, normPresets, compareAll, todoFor, todoVsRef, seUsage, RULE_SETTINGS,
  ruleValid, ruleText, isTol, ruleMatches, ruleCheck, majorityValue, fieldTier, buildProtocols,
  diffProtos, snapVals, consoleSeriesNo, nkeyName, resolveMA, aecPresets, NON_DIAG, AEC_F, IQ_F, TIER_ORDER,
  cv, fv, isDecub, pkey, scanoView
} from './compare.js';
// Bundled into the page (not a separate file) so work web filters that intercept script files can't block parsing.
import ParserWorker from './parser.worker.js?worker&inline';

(() => {
'use strict';
const $ = id => document.getElementById(id);
// A copy of this page as loaded, taken before anything is drawn, for "Save comparison" (which writes the page
// back out with the comparison embedded). Any comparison already embedded is left out.
const PAGE_HTML = (() => {
  const c = document.documentElement.cloneNode(true);
  c.removeAttribute('data-theme');
  c.querySelector('#savedSet')?.remove();
  return '<!doctype html>\n' + c.outerHTML;
})();
let viewingSaved = false;
const APP_VERSION = document.getElementById('appVersion')?.textContent || ''; // set at build time; recorded in saved comparisons and reports // opened from a saved comparison: don't overwrite this browser's own settings
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, d = 1) => (v == null || isNaN(v) ? '–' : v.toFixed(d));
const int = n => Number(n).toLocaleString('en-GB');

/* ---------- storage (best effort) ---------- */
const LS_KEY = 'ctpc.settings.v2';
const loadSettings = () => { try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch (e) { return {}; } };
const saveSettings = () => { if (viewingSaved) return; try { localStorage.setItem(LS_KEY, JSON.stringify(S.settings)); } catch (e) { /* ignore */ } };

/* ---------- state ---------- */
// Series types as shown to users: vendor-neutral name for the scout image.
const typeName = t => (t === 'Scanogram' ? 'SPR' : t);
const DEFAULTS = { tree: 'User', includeBolus: false, phase: null, picks: [], todo: null, excludeTrauma: true, excludeNonClinical: true, includeScouts: false, ptype: '', region: '', q: '', onlyDiff: false, includeCardiac: true };
const S = { exports: [], settings: { ...DEFAULTS, ...loadSettings() }, result: null, todos: [], showAll: false };
// S&V used to have its own toggle; it now shares the monitoring toggle (includeBolus).
if (S.settings.includeSandV) S.settings.includeBolus = true; delete S.settings.includeSandV;

// The page's own @font-face rules (fonts are inlined in the built page), copied into downloaded reports so they
// show the same fonts without an internet connection.
const pageFontCss = () => [...document.styleSheets].flatMap(s => { try { return [...s.cssRules]; } catch (e) { return []; } })
  .filter(r => r instanceof CSSFontFaceRule).map(r => r.cssText).join('\n');

/* ---------- worker pool ---------- */
const POOL = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
const workers = []; const queue = []; const pending = new Map(); let jidSeq = 0;
function getWorker() {
  let w = workers.find(x => !x.busy);
  if (!w && workers.length < POOL) {
    w = { busy: false, w: new ParserWorker() };
    w.w.onmessage = e => { w.busy = false; const cb = pending.get(e.data.jid); pending.delete(e.data.jid); cb && cb(e.data); pump(); };
    w.w.onerror = e => { w.busy = false; for (const [jid, cb] of pending) if (cb.w === w) { pending.delete(jid); cb({ ok: false, error: e.message || 'Parser crashed' }); } pump(); };
    workers.push(w);
  }
  return w;
}
function pump() {
  while (queue.length) {
    const w = getWorker(); if (!w) return;
    const job = queue.shift(); w.busy = true; job.cb.w = w; pending.set(job.jid, job.cb);
    w.w.postMessage({ jid: job.jid, file: job.file });
  }
}
const parseFile = file => new Promise(res => { queue.push({ jid: ++jidSeq, file, cb: res }); pump(); });

/* ---------- label / phase inference ---------- */
const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
function reportDate(s) {
  const m = /([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/.exec(s || '');
  if (!m || !MONTHS[m[1].toLowerCase()]) return '';
  return `${m[3]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}
function inferLabel(path) {
  const parts = path.split('/').filter(Boolean); parts.pop();
  for (let i = parts.length - 1; i >= 0; i--) {
    let p = parts[i]
      .replace(/^EPExport_\d+_?/i, '').replace(/^(Post|Pre)ProtocolUpdate_?/i, '')
      .replace(/^\d{4}[ _-]\d{2}[ _-]\d{2}[ _-]?/, '').replace(/_/g, ' ').trim();
    if (/^ct ep exports?/i.test(p)) continue;
    if (p) return p;
  }
  return '';
}
function inferPhase(path) {
  return '';
}

/* ---------- ingest ---------- */
async function ingest(items) {
  const files = items.filter(({ file, path }) => /\.html?$/i.test(file.name) && (/protocolsummary/i.test(file.name) || !path.includes('/')));
  if (!files.length) { toast('No ProtocolSummary.html found in what was added.'); return; }
  const jobs = files.map(({ file, path }) => {
    const id = 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const x = { id, status: 'parsing', fileName: file.name, path, size: file.size, label: inferLabel(path) || '', phase: inferPhase(path), include: true };
    S.exports.push(x);
    return { x, file };
  });
  renderAll();
  await Promise.all(jobs.map(async ({ x, file }) => {
    const r = await parseFile(file);
    if (!r.ok) { x.status = 'error'; x.error = r.error; renderExports(); return; }
    Object.assign(x, r.data, { status: 'ok' });
    x.model = x.meta['System Type'] || ''; x.software = x.meta['Version No.'] || ''; x.date = reportDate(x.meta.Date);
    if (!x.label) x.label = 'Scanner ' + (S.exports.filter(e => e.status === 'ok').length);
    renderAll();
  }));
}

/* ---------- drop handling ---------- */
function readEntry(entry, path) {
  return new Promise(res => {
    if (entry.isFile) entry.file(f => res([{ file: f, path: path + f.name }]), () => res([]));
    else if (entry.isDirectory) {
      const rd = entry.createReader(); const all = [];
      const next = () => rd.readEntries(async ents => {
        if (!ents.length) { const nested = await Promise.all(all.map(e => readEntry(e, path + entry.name + '/'))); res(nested.flat()); return; }
        all.push(...ents); next();
      }, () => res([]));
      next();
    } else res([]);
  });
}
// The whole window accepts dropped files and folders, not just the drop box (which is hidden once the Exports panel collapses).
const drop = $('drop');
const isFileDrag = e => [...(e.dataTransfer?.types || [])].includes('Files');
let dragDepth = 0;
const endDrag = () => { dragDepth = 0; document.body.classList.remove('dragging'); drop.classList.remove('over'); };
document.addEventListener('dragenter', e => { if (!isFileDrag(e)) return; e.preventDefault(); if (dragDepth++ === 0) { document.body.classList.add('dragging'); drop.classList.add('over'); } });
document.addEventListener('dragleave', e => { if (isFileDrag(e) && --dragDepth <= 0) endDrag(); });
document.addEventListener('dragover', e => { if (!isFileDrag(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
document.addEventListener('drop', async e => {
  if (!isFileDrag(e)) return;
  e.preventDefault(); endDrag();
  // Read everything from the event before any await: the browser empties dataTransfer once the handler yields.
  // Dropped files are taken directly (getAsFile), which works everywhere, including the downloaded app opened from
  // disk, where reading files through the file-system entry API fails. Entries are only used to walk dropped folders.
  const picked = [...(e.dataTransfer.items || [])].filter(i => i.kind === 'file').map(i => ({ entry: i.webkitGetAsEntry ? i.webkitGetAsEntry() : null, file: i.getAsFile() }));
  const loose = picked.length ? [] : [...(e.dataTransfer.files || [])];
  const got = loose.map(f => ({ file: f, path: f.name }));
  let folderFailed = false;
  for (const { entry, file } of picked) {
    if (entry && entry.isDirectory) {
      const inside = await readEntry(entry, '');
      if (inside.length) got.push(...inside); else folderFailed = true;
    } else if (file) got.push({ file, path: file.name });
  }
  if (!got.length && folderFailed) { toast('Could not read the dropped folder here. Use Choose folder\u2026, or drop the ProtocolSummary.html file itself.'); return; }
  ingest(got);
});
$('pickFolder').onclick = () => $('folderInput').click();
$('pickFiles').onclick = () => $('fileInput').click();
$('folderInput').onchange = e => { ingest([...e.target.files].map(f => ({ file: f, path: f.webkitRelativePath || f.name }))); e.target.value = ''; };
$('fileInput').onchange = e => { ingest([...e.target.files].map(f => ({ file: f, path: f.name }))); e.target.value = ''; };

/* ---------- active set + compute ---------- */
const ready = () => S.exports.filter(x => x.status === 'ok');
const colName = x => x.label + (x.phase ? ' · ' + x.phase : '');
function phases() { return [...new Set(ready().map(x => x.phase || ''))]; }
const effPhase = () => (S.settings.phase == null || (S.settings.phase !== '*' && !phases().includes(S.settings.phase)) ? defaultPhase() : S.settings.phase);
function activeExports() {
  const ph = effPhase();
  return ready().filter(x => x.include && (ph == null || ph === '*' || (x.phase || '') === ph))
    .sort((a, b) => a.label.localeCompare(b.label, 'en-GB') || (a.phase || '').localeCompare(b.phase || ''));
}
function defaultPhase() {
  const ps = phases();
  if (ps.length <= 1) return '*';
  const latest = ready().slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
  return latest ? (latest.phase || '') : '*';
}
const RG = [['Kernel', 'kernel'], ['Iq', 'iq'], ['Artefact', 'artefact'], ['Slices', 'slices'], ['Dfov', 'dfov']];
// SEMAR used to have its own toggle; it is now part of Artefact reduction. The cardiac / dynamic toggle was removed.
if (S.settings.reconSemar) S.settings.reconArtefact = true; delete S.settings.reconSemar; delete S.settings.reconSpecial;
// Kernel / SureIQ / process was split into Kernel and SureIQ / process: keep what was switched on.
if (!('reconIq' in S.settings)) { S.settings.reconIq = !!S.settings.reconKernel; saveSettings(); }
if (S.settings.includeRecon) { RG.filter(([id]) => id !== 'Dfov').forEach(([id]) => { S.settings['recon' + id] = true; }); delete S.settings.includeRecon; saveSettings(); }
/* One scanner picked out by the Compare tag: it is checked against the latest export of every other loaded scanner. */
function focusPool() {
  const ph = effPhase(), act = activeExports();
  if (ph == null || ph === '*' || act.length !== 1) return null;
  const f = act[0], byLab = new Map();
  ready().filter(x => x.include && x.id !== f.id && x.label !== f.label).forEach(x => { const o = byLab.get(x.label); if (!o || (x.date || '') > (o.date || '')) byLab.set(x.label, x); });
  if (!byLab.size) return null;
  return { focus: f, pool: [f, ...byLab.values()].sort((a, b) => a.label.localeCompare(b.label, 'en-GB')) };
}
const vis = () => { const R = S.result; if (!R) return []; return S.focus >= 0 ? [S.focus] : R.preps.map((p, i) => i); };
const focusOn = () => !!(S.result && S.focus >= 0);
function compute() {
  const fp = focusPool();
  let act = fp ? fp.pool : activeExports();
  const o = { tree: S.settings.tree === 'Service' ? 'Service' : 'User', excludeChild: !!S.settings.excludeChild, excludeTrauma: S.settings.excludeTrauma, excludeSubtraction: !!S.settings.excludeSubtraction, excludeNonClinical: S.settings.excludeNonClinical, includeScouts: !!S.settings.includeScouts, includeSandV: !!S.settings.includeBolus, includeBolus: !!S.settings.includeBolus, includeContrast: !!S.settings.includeContrast, reconGroups: RG.filter(([id, g]) => S.settings['recon' + id]).map(([id, g]) => g), includeTiming: !!S.settings.includeTiming, includeDirection: !!S.settings.includeDirection, includeCFOV: !!S.settings.includeCFOV, includeCardiac: !!S.settings.includeCardiac, includePositions: !!S.settings.includePositions, includeVoice: !!S.settings.includeVoice, includeStart: !!S.settings.includeStart };
  // With one scanner nothing is compared, so show every series and setting whatever the comparison toggles say.
  if (act.length === 1) Object.assign(o, { includeScouts: true, includeSandV: true, includeBolus: true, includeContrast: true, reconGroups: RG.map(([id, g]) => g), includeTiming: true, includeDirection: true, includeCFOV: true, includeCardiac: true, includePositions: true, includeVoice: true, includeStart: true });
  S.opts = o;
  let ref = basisRef(act);
  if (fp && ref && ref.id === fp.focus.id) ref = null;
  if (fp && ref) act = [fp.focus, ref].sort((a, b) => a.label.localeCompare(b.label, 'en-GB'));
  S.result = act.length ? compareAll(act, o, ref ? ref.id : 'majority') : null;
  S.focus = fp && !ref && S.result ? S.result.preps.findIndex(p => p.exp.id === fp.focus.id) : -1;
}

/* ---------- render: exports ---------- */
function renderExports() {
  const xs = S.exports;
  $('clearAll').hidden = !xs.length;
  $('saveSet').hidden = !xs.some(x => x.status === 'ok');
  $('exportsCount').textContent = xs.length ? `${xs.filter(x => x.status === 'ok').length} of ${xs.length} parsed` : '';
  if (!xs.length) { $('exportsTable').innerHTML = ''; return; }
  const rows = xs.map(x => {
    const c = x.counts || {};
    const clin = S.result && S.result.preps.find(p => p.exp.id === x.id);
    let status = '';
    if (x.status === 'parsing') status = `<div class="bar" aria-label="Parsing"><i></i></div>`;
    else if (x.status === 'error') status = `<span class="status-err">${esc(x.error)}</span>`;
    return `<tr data-id="${x.id}">
      <td><input type="checkbox" class="inc" aria-label="Include ${esc(x.label)}" ${x.include ? 'checked' : ''} ${x.status !== 'ok' ? 'disabled' : ''}></td>
      <td><input type="text" class="label" id="lab-${x.id}" value="${esc(x.label)}" aria-label="Scanner name"></td>
      <td><input type="text" class="phase" id="ph-${x.id}" value="${esc(x.phase)}" aria-label="Tag" placeholder="optional"></td>
      <td class="mono">${esc(x.date || '')}</td>
      <td>${esc(x.model || '')}<div class="muted mono" style="font-size:.75rem">${esc(x.software || '')}</div></td>
      ${x.status === 'ok' ? `<td class="num">${int(c.all)}</td><td class="num">${int(c.user)}</td><td class="num">${int(c.nonScano)}</td><td class="num">${int(c.sePresets)}</td><td class="num">${clin ? int(clin.protos.length) : '<span class="muted">–</span>'}</td>` : `<td colspan="5">${status}</td>`}
      <td class="file" title="${esc(x.path)}">${esc(x.path)}</td>
      <td><button class="btn ghost small rm" type="button" aria-label="Remove ${esc(x.label)}">Remove</button></td>
    </tr>`;
  }).join('');
  $('exportsTable').innerHTML = `<div class="tablebox"><table class="exports">
    <thead><tr><th><span class="sr" title="Include in comparison">Use</span></th><th>Scanner</th><th>Tag</th><th>Report date</th><th>Model · software</th>
    <th class="num" title="Exam plans in every tree (User, Default, Service)">All plans</th><th class="num">User plans</th><th class="num" title="Series in every tree, SPRs excluded">Series</th><th class="num" title="Entries in the User SureExposure tables, adult and child">SureExposure presets</th><th class="num" title="User plans compared after exclusions">Compared</th><th>Source</th><th></th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <div class="exclrow"><p class="note" style="margin:0">All plans, User plans and Series count every tree, as in the analysis parse check. Compared = protocols compared from the chosen protocol list (User or Service), after the exclusions.</p>
    ${S.result ? `<button class="btn small" type="button" id="exclOpen">Not compared (${int(S.result.preps.reduce((n, p) => n + notCompared(p).length, 0))})</button>` : ''}</div>`;
}
/* User protocols a scanner leaves out for a reason other than the protocol toggles (Trauma, QA, Subtraction, Paediatric),
   i.e. exceptions that could hide a protocol unexpectedly, so nothing drops out unseen. */
const EXCL_WHY = { 'No diagnostic series': 'Only SPRs or monitoring scans were found, so there is nothing to compare. If the protocol does have a diagnostic scan, the export may be in a form the app does not read yet.' };
const notCompared = p => p.excluded.filter(z => z.why in EXCL_WHY);
function exclDialog() {
  const R = S.result; if (!R) return;
  let d = $('exclDlg');
  if (!d) { d = document.createElement('dialog'); d.id = 'exclDlg'; d.className = 'excl'; document.body.appendChild(d);
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('.close')) d.close(); }); }
  const secs = R.preps.map(p => {
    const by = new Map(); notCompared(p).forEach(z => { if (!by.has(z.why)) by.set(z.why, []); by.get(z.why).push(z); });
    const body = [...by].map(([why, zs]) => `<h4>${esc(why)} <span class="muted">· ${zs.length}</span></h4><p class="note">${esc(EXCL_WHY[why] || '')}</p>
      <ul>${zs.map(z => `<li>${esc(z.name)} <span class="muted">${esc([z.ptype, z.region].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul>`).join('');
    return `<section><h3>${esc(p.exp.label)} <span class="muted">· ${notCompared(p).length} not compared</span></h3>${body || '<p class="note">None.</p>'}</section>`;
  }).join('');
  d.innerHTML = `<div class="head"><h2>Not compared</h2><button class="btn small close" type="button">Close</button></div>
    <p class="note">Protocols from the chosen list (User or Service) each scanner leaves out of the comparison for a reason other than the protocol toggles. Protocols left out by the Paediatric, Trauma, Subtraction or QA / non-clinical toggles are not listed; those toggles show how many they leave out.</p>${secs}`;
  d.showModal();
}
$('exportsTable').addEventListener('change', e => {
  const tr = e.target.closest('tr[data-id]'); if (!tr) return;
  const x = S.exports.find(y => y.id === tr.dataset.id); if (!x) return;
  if (e.target.classList.contains('inc')) x.include = e.target.checked;
  else if (e.target.classList.contains('label')) x.label = e.target.value.trim() || x.label;
  else if (e.target.classList.contains('phase')) x.phase = e.target.value.trim().toUpperCase();
  renderAll();
});
$('exportsTable').addEventListener('click', e => {
  if (e.target.id === 'exclOpen') { exclDialog(); return; }
  if (!e.target.classList.contains('rm')) return;
  const tr = e.target.closest('tr[data-id]');
  S.exports = S.exports.filter(y => y.id !== tr.dataset.id);
  renderAll();
});

let clearArm = null;
$('clearAll').addEventListener('click', async (e) => {
  e.preventDefault(); e.stopPropagation();
  const b = $('clearAll');
  if (!clearArm) {
    b.textContent = `Click again to remove all ${S.exports.length}`; b.classList.add('danger');
    clearArm = setTimeout(() => { clearArm = null; b.textContent = 'Clear all exports'; b.classList.remove('danger'); }, 4000);
    return;
  }
  clearTimeout(clearArm); clearArm = null;
  S.exports = [];
  S.settings.todo = null; saveSettings();
  $('saveSet').hidden = true;
  b.textContent = 'Clear all exports'; b.classList.remove('danger');
  renderAll();
});

// Save comparison: downloads a copy of this app with the loaded exports (as read) and the current settings
// embedded. Opening that file shows the same comparison, in the same app version that saved it.
$('saveSet').addEventListener('click', e => {
  e.preventDefault(); e.stopPropagation();
  const xs = S.exports.filter(x => x.status === 'ok').map(({ status, error, ...rest }) => rest);
  if (!xs.length) return;
  const savedAt = new Date().toISOString();
  const json = JSON.stringify({ app: 'ct-protocol-compare', version: 1, appVersion: APP_VERSION, savedAt, exports: xs, settings: S.settings })
    .replace(/</g, '\\u003c');
  const tag = `<script type="application/json" id="savedSet">${json}<` + `/script>`;
  const i = PAGE_HTML.lastIndexOf('</body>');
  const html = i < 0 ? PAGE_HTML + tag : PAGE_HTML.slice(0, i) + tag + PAGE_HTML.slice(i);
  offer(('CT protocol comparison ' + savedAt.slice(0, 10) + '.html'), html);
});

/* ---------- render: settings ---------- */
function renderSettings() {
  const has = ready().length > 0;
  $('settingsPanel').hidden = !has;
  if (!has) return;
  const single = !!(S.result && S.result.preps.length === 1);
  $('settingsPanel').classList.toggle('single', single); $('singleNote').hidden = !single;
  { const svc = S.settings.tree === 'Service', n = t => activeExports().reduce((k, x) => k + (x.exams || []).filter(e => e.tree === t).length, 0);
    $('treeSel').innerHTML = [['User', 'User'], ['Service', 'Service']].map(([v, t]) => `<option value="${v}" ${(svc ? 'Service' : 'User') === v ? 'selected' : ''}>${t} (${int(n(v))})</option>`).join('');
    $('settingsPanel').classList.toggle('svc', svc); }
  const ps = phases();
  const opts = [['*', 'All loaded exports']].concat(ps.map(p => [p, p ? `${p} exports only` : 'Untagged exports only']));
  $('phaseSel').innerHTML = opts.map(([v, t]) => `<option value="${esc(v)}" ${effPhase() === v ? 'selected' : ''}>${esc(t)} (${v === '*' ? ready().filter(x => x.include).length : ready().filter(x => x.include && (x.phase || '') === v).length})</option>`).join('');
  { const fp = focusPool(), act = fp ? fp.pool.filter(x => x.id !== fp.focus.id) : activeExports(), ref = basisRef(act); $('basisSel').innerHTML = `<option value="majority">Majority of scanners</option>` + act.map(x => `<option value="${esc(x.id)}" ${ref && ref.id === x.id ? 'selected' : ''}>${esc(x.label)} (reference)</option>`).join(''); if (!ref) $('basisSel').value = 'majority'; }
  $('optChild').checked = !S.settings.excludeChild; $('optTrauma').checked = !S.settings.excludeTrauma; $('optSubtraction').checked = !S.settings.excludeSubtraction; $('optNonClin').checked = !S.settings.excludeNonClinical;
  $('optScouts').checked = !!S.settings.includeScouts; $('optBolus').checked = !!S.settings.includeBolus; $('optContrast').checked = !!S.settings.includeContrast;
  optCounts();
  RG.forEach(([id]) => { $('optRecon' + id).checked = !!S.settings['recon' + id]; }); $('optTiming').checked = !!S.settings.includeTiming; $('optDirection').checked = !!S.settings.includeDirection; $('optCFOV').checked = !!S.settings.includeCFOV; $('optCardiac').checked = !!S.settings.includeCardiac; $('optPositions').checked = !!S.settings.includePositions; $('optVoice').checked = !!S.settings.includeVoice; $('optStart').checked = !!S.settings.includeStart;
  moreOptsBadge();
}
function optCounts() {
  const names = { t: new Set(), s: new Set(), q: new Set(), c: new Set() };
  for (const x of activeExports()) for (const e of x.exams || []) {
    if (e.tree !== 'User') continue;
    const k = (e.ptype || '') + '|' + e.name.toLowerCase();
    if (e.ptype === 'Child') names.c.add(k);
    if (e.ptype === 'Trauma' || /trauma|bastion/i.test(e.name)) names.t.add(k);
    else if (/subtract/i.test(e.name)) names.s.add(k);
    else if (/\bQA\b|phantom|calibration|research|service|\btest\b|backup/i.test(e.name)) names.q.add(k);
  }
  $('nChild').textContent = names.c.size ? '(' + names.c.size + ')' : '';
  $('nTrauma').textContent = names.t.size ? '(' + names.t.size + ')' : '';
  $('nSubtraction').textContent = names.s.size ? '(' + names.s.size + ')' : '';
  $('nNonClin').textContent = names.q.size ? '(' + names.q.size + ')' : '';
}
/* ---------- show / hide for every panel ---------- */
function unfold(id) { const s = $(id); if (s && s.classList.contains('collapsed')) { S.settings.folded[id] = false; saveSettings(); s.classList.remove('collapsed'); const b = s.querySelector('.fold'); if (b) { b.textContent = 'Hide'; b.setAttribute('aria-expanded', 'true'); } } return s; }
function setupFolds() {
  const st = S.settings.folded || (S.settings.folded = {});
  document.querySelectorAll('section.panel').forEach(sec => {
    const head = sec.querySelector(':scope > .panel-head'); if (!head || head.querySelector('.fold')) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'fold';
    const h2 = head.querySelector('h2'); if (h2) h2.classList.add('clk');
    const apply = () => { const c = !!st[sec.id]; sec.classList.toggle('collapsed', c); b.textContent = c ? 'Show' : 'Hide'; b.setAttribute('aria-expanded', String(!c)); };
    const flip = () => { st[sec.id] = !st[sec.id]; saveSettings(); apply(); };
    b.onclick = flip; if (h2) h2.onclick = flip;
    head.appendChild(b); apply();
  });
}
$('phaseSel').onchange = e => { S.settings.phase = e.target.value; changed(); };
$('treeSel').onchange = e => { S.settings.tree = e.target.value; S.settings.picks = []; S.settings.ptype = ''; S.settings.region = ''; changed(); };
$('basisSel').onchange = e => { S.settings.basis = e.target.value; changed(); };
/* comparison basis: 'majority' or the id of a reference export (falls back to majority if it isn't in the comparison) */
function basisRef(act) { const b = S.settings.basis; return b && b !== 'majority' ? (act || activeExports()).find(x => x.id === b) || null : null; }
const refLabel = () => { const R = S.result; return R && R.refIdx >= 0 ? R.preps[R.refIdx].exp.label : null; };
const basisName = () => refLabel() || 'most scanners';
[['optChild', 'excludeChild', true], ['optTrauma', 'excludeTrauma', true], ['optSubtraction', 'excludeSubtraction', true], ['optNonClin', 'excludeNonClinical', true], ['optScouts', 'includeScouts'], ['optBolus', 'includeBolus'], ['optContrast', 'includeContrast'], ['optReconKernel', 'reconKernel'], ['optReconIq', 'reconIq'], ['optReconArtefact', 'reconArtefact'], ['optReconSlices', 'reconSlices'], ['optReconDfov', 'reconDfov'], ['optTiming', 'includeTiming'], ['optDirection', 'includeDirection'], ['optCFOV', 'includeCFOV'], ['optCardiac', 'includeCardiac'], ['optPositions', 'includePositions'], ['optVoice', 'includeVoice'], ['optStart', 'includeStart']]
  .forEach(([id, k, inv]) => { $(id).onchange = e => { S.settings[k] = inv ? !e.target.checked : e.target.checked; changed(); }; });
function changed() { saveSettings(); renderAll(); }
/* 'More options': less used toggles in a menu. Its button counts the ones changed from their default, so a hidden
   option that changes the results isn't missed. */
const MORE_DEFAULT = { optSubtraction: true, optNonClin: false, optTiming: false, optDirection: false, optPositions: false, optVoice: false, optStart: false, optReconDfov: false };
function moreOptsBadge() {
  const n = Object.entries(MORE_DEFAULT).filter(([id, d]) => $(id).checked !== d).length;
  $('moreOn').textContent = n ? `(${n} changed)` : '';
  $('moreOpts').classList.toggle('changed', n > 0);
}
document.addEventListener('click', e => { const d = $('moreOpts'); if (d.open && !d.contains(e.target)) d.open = false; });
document.addEventListener('keydown', e => { const d = $('moreOpts'); if (e.key === 'Escape' && d.open) { d.open = false; d.querySelector('summary').focus(); } });

/* ---------- dashboard ---------- */
const CORE_NOTE = '<small class="core">Always compared: series type, kV, mA / SureExposure, collimation, pitch and rotation time, plus any options ticked above.</small>';
function renderDash() {
  const R = S.result;
  const show = R && R.preps.length >= 2;
  $('dashPanel').hidden = !show;
  if (!show) return;
  const ph = effPhase();
  const F = S.focus, fl = focusOn() ? R.preps[F].exp.label : '';
  $('dashNote').textContent = focusOn() ? `${fl} against the majority of ${R.preps.length} scanners` : `${R.preps.length} scanners${ph && ph !== '*' ? ' · ' + ph : ''}`;
  $('bigFigure').innerHTML = focusOn() ? `<b>${fmt(R.summary[F].pctSame, 0)}%</b><span>of ${esc(fl)}'s protocols that most scanners also have match the majority's selected settings.</span>${CORE_NOTE}`
    : `<b>${fmt(R.pairwise.pct, 0)}%</b><span>of protocols shared between scanners have identical selected settings.</span>${CORE_NOTE}`;
  const order = R.summary.map((s, i) => ({ s, i, t: S.todos[i] })).filter(({ i }) => vis().includes(i)).sort((a, b) => (b.s.pctSame ?? -1) - (a.s.pctSame ?? -1));
  $('bars').innerHTML = `<div class="barrow axis"><span>Scanner</span><span>Protocols matching ${refLabel() ? esc(refLabel()) : 'the majority'}</span><span></span><span></span></div>` + order.map(({ s, i, t }) => {
    const u = t.filter(x => x.tier === 'urgent').length;
    return `<div class="barrow"><span class="nm" title="${esc(colName(R.preps[i].exp))}">${esc(R.preps[i].exp.label)}</span>
      <span class="track" role="img" aria-label="${fmt(s.pctSame, 0)}%"><i style="width:${Math.max(0, Math.min(100, s.pctSame || 0))}%"></i></span>
      <span class="v">${fmt(s.pctSame, 0)}%</span>
      <button class="urg ${u ? '' : 'zero'}" type="button" data-i="${i}" title="Open this scanner's harmonisation review list">${u ? u + ' urgent' : 'no urgent'}</button></div>`;
  }).join('');
  const rows = R.summary.map((s, i) => {
    if (!vis().includes(i)) return '';
    const x = R.preps[i].exp; const t = S.todos[i];
    const c = k => t.filter(z => z.tier === k).length;
    return `<tr><td><b>${esc(x.label)}</b> <span class="muted mono" style="font-size:.75rem">${esc(x.phase || '')}</span></td>
      <td class="num">${int(s.protocols)}</td><td class="num">${fmt(s.pctNames)}%</td><td class="num">${s.same} / ${s.shared}</td>
      <td class="num">${int(s.missing)}</td><td class="num">${int(s.extra)}</td><td class="num">${s.aecShared - s.aecSame} / ${s.aecShared}</td>
      <td class="num">${c('urgent')}</td><td class="num">${c('important')}</td><td class="num">${c('tidy')}</td></tr>`;
  }).join('');
  $('moreBody').innerHTML = `<p class="note" style="margin:0 0 10px">Same-named SureExposure presets with identical settings, scanner to scanner: <b>${fmt(R.aecPairwise.pct)}%</b> of ${int(R.aecPairwise.n)}. Headline: ${fmt(R.pairwise.pct)}% across ${int(R.pairwise.n)} scanner-pair comparisons of shared protocols. "Majority" means the setting used by more than half of the scanners that have the protocol; a protocol is expected everywhere if at least half the scanners have it.</p>
    <div class="tablebox"><table><thead><tr><th>Scanner</th><th class="num">Protocols</th><th class="num">Names as ${refLabel() ? 'reference' : 'majority'}</th><th class="num">Matching ${refLabel() ? 'reference' : 'majority'}</th><th class="num">Missing</th><th class="num">On few scanners</th><th class="num">SureExposure presets differing</th><th class="num">Urgent</th><th class="num">Important</th><th class="num">Tidy-up</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
$('bars').addEventListener('click', e => { const b = e.target.closest('button.urg'); if (!b) return; S.settings.todo = S.result.preps[+b.dataset.i].exp.id; saveSettings(); renderTodo(); unfold('todoPanel').scrollIntoView({ behavior: 'smooth', block: 'start' }); });

/* ---------- to-do ---------- */
const TIERS = [['urgent', 'Urgent', 'SD (noise target) more than 20% different from most scanners'], ['important', 'Important', 'Other dose-related settings (pitch, rotation time, collimation, non-helical kV/mA, series type) and every other SureExposure / SureIQ preset setting'], ['tidy', 'Tidy-up', 'All renames and spelling fixes (protocols and presets), reconstruction settings, missing or extra protocols, SPRs, workflow. SureStart / bolus-tracking series: kV and mA only']];
function todoIdx() { const R = S.result; if (focusOn()) return S.focus; let i = R.preps.findIndex(p => p.exp.id === S.settings.todo); return i < 0 ? 0 : i; }
const TIER_NAME = { urgent: 'Urgent', important: 'Important', tidy: 'Tidy-up' };
// SureExposure (on by default) and SureIQ (off by default) preset lists are switched on and off by the review list itself.
const AREA_ON = { se: () => !S.settings.excludeSE, iq: () => !!S.settings.includeSureIQ };
const AREA_TOG = { se: ['excludeSE', true, 'SureExposure preset differences on the review lists'], iq: ['includeSureIQ', false, 'SureIQ preset differences, and recon SureIQ differences, on the review lists'] };
const areaOn = a => !AREA_ON[a] || AREA_ON[a]();
const activeAreas = () => AREAS.filter(a => areaOn(a[0]));
const areaTog = a => { const t = AREA_TOG[a]; return t ? `<label class="tog mini" title="${t[2]}"><input type="checkbox" data-area="${a}" ${areaOn(a) ? 'checked' : ''}><span>${areaOn(a) ? 'Shown' : 'Not shown'}</span></label>` : ''; };
const AREAS = [['se', 'SureExposure presets', 'Change in the SureExposure tables. Changing a preset changes every protocol that uses it.'],
  ['iq', 'SureIQ presets', 'Change in the SureIQ tables. Changing a preset changes every protocol that uses it.'],
  ['protocol', 'Protocols', 'Change in the individual exam plans, grouped by body part and protocol in the order they appear on the scanner.']];
function renderTodo() {
  renderRules();
  $('todoUrg').textContent = 'Urgent = SD more than 20% different from ' + basisName() + '.';
  $('todoIntro').textContent = refLabel() ? `Everything on this scanner that doesn't match the reference scanner, ${refLabel()}.` : "Everything on this scanner that doesn't match what most scanners do.";
  const R = S.result;
  const show = R && R.preps.length >= 2;
  $('todoPanel').hidden = !show;
  if (!show) return;
  const ci = todoIdx();
  $('todoSel').innerHTML = R.preps.map((p, i) => !vis().includes(i) ? '' : `<option value="${p.exp.id}" ${i === ci ? 'selected' : ''}>${esc(colName(p.exp))}</option>`).join('');
  const items = S.todos[ci];
  const counts = TIERS.map(([k, n]) => `<span class="tc ${k}">${n} <b>${items.filter(x => x.tier === k).length}</b></span>`).join('');
  const dec = items.filter(x => x.kind === 'Needs a decision').length;
  const sections = AREAS.map(([a, title, note]) => {
    if (!areaOn(a)) return `<div class="area"><div class="areahead"><h3>${title}</h3><span class="muted">Left out of the review list</span>${areaTog(a)}</div></div>`;
    const its = items.filter(x => x.area === a);
    if (!its.length) return `<div class="area"><div class="areahead"><h3>${title}</h3><span class="muted">Nothing to change</span>${areaTog(a)}</div></div>`;
    const tc = TIERS.map(([k, n]) => { const c = its.filter(x => x.tier === k).length; return c ? `<span class="pill p-${k}">${c} ${n}</span>` : ''; }).join(' ');
    let body = '', lastRegion = null;
    const gl = todoGroups(items, ci).find(z => z.area === a).groups;
    const a0 = a;
    for (const { g: g0, label, region, xs } of gl) {
      const g = label;
      if (region && region !== lastRegion) { lastRegion = region; body += `<tr class="regionhead"><th colspan="6">${esc(region)}</th></tr>`; }
      const k = xs[0].rowKey;
      const x0 = xs[0];
      const seKey = a === 'se' ? x0.ptype + '|' + pkey(x0.renameTo || (x0.kind === 'Rename preset' ? x0.target : x0.name)) : null;
      const head = k ? `<a class="pl" data-k="${esc(k)}" tabindex="0">${esc(g)}</a>` : seKey ? `<a class="pl sejump" data-sek="${esc(seKey)}" tabindex="0" title="Show in the SureExposure comparison">${esc(g)}</a>` : esc(g);
      body += `<tr class="grouphead"><th colspan="6">${head} <span class="muted" style="font-weight:400">· ${xs.length} change${xs.length > 1 ? 's' : ''}</span>${usedTxt(a0, xs[0])}</th></tr>` + xs.map(todoRow).join('');
    }
    return `<div class="area"><div class="areahead"><h3>${title}</h3><span>${tc}</span>${areaTog(a)}</div><p class="note" style="margin:2px 0 6px">${note}</p>
      <div class="tablebox"><table class="todo"><thead><tr><th>Priority</th><th>${a === 'protocol' ? 'Series' : 'Preset'}</th><th>Setting</th><th>This scanner</th><th></th><th>${refLabel() ? esc(refLabel()) : 'Most scanners'}</th></tr></thead><tbody>${body}</tbody></table></div></div>`;
  }).join('');
  $('todoBody').innerHTML = `<div class="tiercounts">${counts}${dec ? `<span class="tc">Needs a decision <b>${dec}</b></span>` : ''}<span class="tc">Total <b>${items.length}</b></span></div>
    <div class="tiers" style="margin-top:12px">${items.length || AREAS.some(([a]) => !areaOn(a)) ? sections : '<div class="empty"><strong>No differences</strong><span>' + (S.result.refIdx === ci ? 'This is the reference scanner: the other scanners are compared with it.' : 'This scanner matches ' + (refLabel() ? esc(refLabel()) : 'the majority') + ' on every compared setting.') + '</span></div>'}</div>`;
}
function usedTxt(area, x) {
  if (area !== 'se' && area !== 'iq') return '';
  const ub = x.usedBy || [];
  return `<div class="kind" style="font-weight:400;margin-top:2px">${ub.length ? `Used by ${ub.length} protocol${ub.length > 1 ? 's' : ''}: ${esc(ub.slice(0, 12).join(', '))}${ub.length > 12 ? ', \u2026' : ''}` : 'Not used by any protocol'}</div>`;
}
function todoRow(x) {
  const where = x.area === 'protocol' ? (x.series ? `${x.seriesNo || x.series} · ${esc(typeName(x.seriesType))}` : '<span class="muted">Whole protocol</span>') : esc(x.ptype || typeName(x.seriesType));
  const target = x.kind === 'Needs a decision'
    ? `<span class="dec">Needs a decision</span><br>${x.options.map(o => `${esc(o.value === '' ? 'Not set' : prettify(x.param, o.value))} <span class="muted">(${esc(o.scanners.join(', '))})</span>`).join('<br>')}`
    : x.target === '' ? '<span class="muted">Not set on most scanners</span>' : esc(prettify(x.param, x.target)) + (x.sdTarget ? ` <span class="muted">(SD ${esc(x.sdTarget)})</span>` : '');
  return `<tr><td><span class="pill p-${x.tier}">${TIER_NAME[x.tier]}</span></td><td class="kind" style="white-space:nowrap">${where}</td><td>${esc(x.param || x.kind)}${x.param ? `<div class="kind">${esc(x.kind)}</div>` : ''}</td>
    <td class="v">${x.mine === '' ? '<span class="muted">Not set</span>' : esc(prettify(x.param, x.mine)) + (x.sdMine ? ` <span class="muted">(SD ${esc(x.sdMine)})</span>` : '')}</td><td class="arrow">→</td><td class="v">${target}</td></tr>`;
}
$('todoBody').addEventListener('change', e => { const c = e.target.closest('input[data-area]'); if (!c) return; const [k, inv] = AREA_TOG[c.dataset.area]; S.settings[k] = inv ? !c.checked : c.checked; changed(); });
$('todoSel').onchange = e => { S.settings.todo = e.target.value; saveSettings(); renderTodo(); };
$('todoBody').addEventListener('click', e => { const a = e.target.closest('a.pl'); if (a) { addPick(a.dataset.k); unfold('cmpPanel').scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
$('copyTodo').onclick = async () => {
  const R = S.result; if (!R) return;
  const ci = todoIdx(); const x = R.preps[ci].exp;
  const AREA_NAME = { se: 'SureExposure preset', iq: 'SureIQ preset', protocol: 'Protocol' };
  const lines = [['Scanner', 'Where', 'Priority', 'Issue', 'Patient type', 'Body part', 'Protocol', 'Series', 'Parameter', 'This scanner', 'Most scanners / options'].join('\t')];
  for (const it of todoGroups(S.todos[ci], ci).flatMap(sec => sec.groups.flatMap(g => g.xs.map(z => ({ ...z, region: g.region }))))) lines.push([x.label, AREA_NAME[it.area], TIERS.find(t => t[0] === it.tier)[1], it.kind, it.ptype, it.region, it.name, it.series ? (it.seriesNo || it.series) + ' ' + typeName(it.seriesType) : typeName(it.seriesType || ''), it.param, it.mine,
    it.kind === 'Needs a decision' ? it.options.map(o => `${o.value} (${o.scanners.join(', ')})`).join(' | ') : it.target].map(v => String(v ?? '').replace(/[\t\n]/g, ' ')).join('\t'));
  try { await navigator.clipboard.writeText(lines.join('\n')); toast(`Copied ${lines.length - 1} items for ${x.label}. Paste into Excel.`); }
  catch (e) { toast('Copy was blocked by the browser.'); }
};


/* ---------- to-do export: printable / tickable HTML checklist + CSV ---------- */
/* Where each protocol sits on this scanner: its body-part group (e.g. Adult Head) and console position.
   Protocols the scanner lacks take their group from the other scanners and go at the end of it. */
function protoPlaces(ci) {
  const R = S.result, prep = R.preps[ci], at = new Map(), regionAt = new Map();
  for (const p of prep.protos) { at.set(p.rowKey, { region: p.region || p.ptype, ord: p.ei }); const g = p.region || p.ptype; if (!regionAt.has(g) || p.ei < regionAt.get(g)) regionAt.set(g, p.ei); }
  const rows = new Map(R.rows.map(r => [r.rowKey, r]));
  return rowKey => {
    const r = rows.get(rowKey);
    const pl = at.get(rowKey) || { region: (r && (r.region || r.ptype)) || 'Other', ord: Infinity };
    const pt = { Adult: 0, Child: 1, Trauma: 2 }[(String(pl.region).match(/^(Adult|Child|Trauma)/) || [, ''])[1]] ?? 3;
    const ro = regionAt.has(pl.region) ? regionAt.get(pl.region) : 1e6 + pt * 100 + regionRank(pl.region);
    return { ...pl, ro };
  };
}
function todoGroups(items, ci) {
  const out = [];
  const place = protoPlaces(ci);
  for (const [a, title, note] of activeAreas()) {
    const its = items.filter(x => x.area === a);
    const groups = new Map();
    its.forEach(x => { const g = (x.ptype ? x.ptype + ' · ' : '') + x.name + (x.occ > 1 ? ` (${ordinal(x.occ)} entry)` : ''); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(x); });
    const gl = [...groups.entries()].map(([g, xs]) => {
      const pl = a === 'protocol' ? place(xs[0].rowKey) : null;
      return { g, label: pl ? xs[0].name + (xs[0].occ > 1 ? ` (${ordinal(xs[0].occ)} entry)` : '') : g, region: pl ? pl.region : '', pl,
        xs: xs.sort((p, q) => TIER_ORDER[p.tier] - TIER_ORDER[q.tier] || (p.series || 0) - (q.series || 0)), top: Math.min(...xs.map(x => TIER_ORDER[x.tier])) };
    });
    // Protocols in the scanner's own order: body-part group, then console position. Presets: highest priority first.
    if (a === 'protocol') gl.sort((p, q) => p.pl.ro - q.pl.ro || p.pl.ord - q.pl.ord || p.g.localeCompare(q.g, 'en-GB'));
    else gl.sort((p, q) => p.top - q.top || p.g.localeCompare(q.g, 'en-GB'));
    out.push({ area: a, title, note, groups: gl, n: its.length });
  }
  return out;
}
function itemId(x) { const s = [x.area, x.ptype, x.name, x.occ, x.series, x.param, x.mine, x.target].join('|'); let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return 't' + h.toString(36); }
function checklistHTML(ci) {
  const R = S.result; const exp = R.preps[ci].exp; const items = S.todos[ci];
  const others = R.preps.filter((p, i) => i !== ci).map(p => p.exp.label);
  const opt = S.settings; const incl = [opt.excludeChild ? 'No paediatric' : null, opt.excludeTrauma ? null : 'Trauma', opt.excludeSubtraction ? 'No subtraction' : null, opt.excludeNonClinical ? null : 'QA / non-clinical', opt.includeScouts ? 'SPRs' : null, opt.includeBolus ? 'Monitoring scans' : null, opt.includeContrast ? 'Injector / contrast' : null, opt.reconKernel ? 'Recon kernel' : null, opt.reconIq ? 'Recon SureIQ / process / filter' : null, opt.reconSemar ? 'SEMAR' : null, opt.reconArtefact ? 'Recon BHC / OSR' : null, opt.reconSlices ? 'Recon slice thickness / interval' : null, opt.reconDfov ? 'Recon D-FOV' : null, opt.reconSpecial ? 'Recon cardiac / dynamic' : null, opt.includeTiming ? 'Scan timing' : null, opt.includeDirection ? 'Scan direction' : null, opt.includeCFOV ? 'CFOV' : null, opt.includeCardiac ? 'Cardiac / ECG' : null, opt.includePositions ? 'Start / end positions' : null, opt.includeVoice ? 'Voice prompts' : null, opt.includeStart ? 'Scan start (manual / auto)' : null, opt.excludeSE ? 'No SureExposure presets' : null, opt.includeSureIQ ? 'SureIQ' : null].filter(Boolean);
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const cnt = k => items.filter(x => x.tier === k).length;
  const val = (p, v) => v === '' ? '<span class="mut">Not set</span>' : esc(prettify(p, v));
  const sections = todoGroups(items, ci).map(sec => {
    if (!sec.n) return `<section><h2>${sec.title}</h2><p class="none">Nothing to change.</p></section>`;
    let lastRegion = null;
    const groups = sec.groups.map(({ label: g, region, xs }) => {
      const rh = region && region !== lastRegion ? (lastRegion = region, `<h4 class="region">${esc(region)}</h4>`) : '';
      const used = sec.area !== 'protocol' && xs[0].usedBy && xs[0].usedBy.length ? `<div class="used">Used by ${xs[0].usedBy.length}: ${esc(xs[0].usedBy.join(', '))}</div>` : '';
      const rows = xs.map(x => {
        const id = itemId(x);
        const where = sec.area === 'protocol' ? (x.series ? `Series ${x.seriesNo || x.series} · ${esc(typeName(x.seriesType))}` : 'Whole protocol') : '';
        const target = x.kind === 'Needs a decision'
          ? `<b class="dec">Needs a decision</b>${x.options.map(o => `<div>${val(x.param, o.value)} <span class="mut">(${esc(o.scanners.join(', '))})</span></div>`).join('')}`
          : x.target === '' ? '<span class="mut">Not set on most scanners</span>' : esc(prettify(x.param, x.target)) + (x.sdTarget ? ` <span class="mut">(SD ${esc(x.sdTarget)})</span>` : '');
        return `<li data-id="${id}"><label><input type="checkbox" data-id="${id}"><span class="box" aria-hidden="true"></span>
          <span class="body"><span class="top"><span class="pill ${x.tier}">${TIER_NAME[x.tier]}</span> <b>${esc(x.param || x.kind)}</b>${where ? ` <span class="mut">· ${where}</span>` : ''}</span>
          <span class="chg"><span class="from">${val(x.param, x.mine)}${x.sdMine ? ` <span class="mut">(SD ${esc(x.sdMine)})</span>` : ''}</span><span class="arr">→</span><span class="to">${target}</span></span>
          <span class="kind">${esc(x.kind)}</span></span></label></li>`;
      }).join('');
      return `<div class="grp">${rh}<h3>${esc(g)}</h3>${used}<ul>${rows}</ul></div>`;
    }).join('');
    const [g1, ...gr] = groups.split('<div class="grp">').filter(Boolean);
    return `<section><div class="keep"><h2>${sec.title} <span class="cnt">${sec.n}</span></h2><p class="note">${esc(sec.note)}</p><div class="grp">${g1}</div>${gr.map(x => '<div class="grp">' + x).join('')}</section>`;
  }).join('');
  const key = 'ctpc-check:' + exp.label + '|' + (exp.phase || '') + '|' + (exp.date || '');
  const SCRIPT = `(function(){var K=${JSON.stringify(key)};var st={};try{st=JSON.parse(localStorage.getItem(K)||'{}')}catch(e){}
var boxes=[].slice.call(document.querySelectorAll('input[type=checkbox][data-id]'));
function upd(){var d=boxes.filter(function(b){return b.checked}).length;document.getElementById('done').textContent=d;document.getElementById('bar').style.width=(boxes.length?100*d/boxes.length:0)+'%';
boxes.forEach(function(b){b.closest('li').classList.toggle('ticked',b.checked)});}
boxes.forEach(function(b){b.checked=!!st[b.dataset.id];b.addEventListener('change',function(){st[b.dataset.id]=b.checked;try{localStorage.setItem(K,JSON.stringify(st))}catch(e){}upd();});});
document.getElementById('hide').addEventListener('change',function(e){document.body.classList.toggle('hidedone',e.target.checked)});
upd();})();`;
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Harmonisation review list: ${esc(exp.label)}${exp.phase ? ' ' + esc(exp.phase) : ''}</title>
<style>${pageFontCss()}</style>
<style>
:root{--bg:#eef2f5;--card:#fff;--ink:#15212c;--mut:#586776;--line:#d5dde4;--acc:#0a6a86;--urg:#b3261e;--imp:#a86200;--ok:#1d7a4c;
--sans:"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",sans-serif;--cond:"IBM Plex Sans Condensed","Arial Narrow",system-ui,sans-serif;--mono:"IBM Plex Mono",ui-monospace,Menlo,monospace}
@media (prefers-color-scheme:dark){:root{--bg:#0e1418;--card:#151d23;--ink:#e2e9ee;--mut:#94a3b0;--line:#26323b;--acc:#52b6d3;--urg:#f0756b;--imp:#e3a33b;--ok:#4cc38a;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 var(--sans)}
.wrap{max-width:900px;margin:0 auto;padding:24px max(16px,env(safe-area-inset-left)) 60px}
header{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:18px 20px;display:grid;gap:10px}
.eyebrow{font-size:.72rem;letter-spacing:.09em;text-transform:uppercase;color:var(--mut)}
h1{font:600 1.7rem/1.15 var(--cond);margin:0}
.meta{font-size:.84rem;color:var(--mut)}
.counts{display:flex;flex-wrap:wrap;gap:8px}.counts span{border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:.84rem}
.counts b{font-family:var(--mono)}.counts .u b{color:var(--urg)}.counts .i b{color:var(--imp)}
.prog{display:flex;align-items:center;gap:10px;font-size:.9rem}.track{flex:1;height:8px;background:var(--bg);border:1px solid var(--line);border-radius:4px;overflow:hidden}#bar{height:100%;width:0;background:var(--ok)}
.tools{font-size:.88rem;color:var(--mut)}
section{margin-top:22px}h2{font:600 1.2rem/1.2 var(--cond);margin:0 0 2px;border-bottom:2px solid var(--line);padding-bottom:4px}
h2 .cnt{font:500 .8rem var(--mono);color:var(--mut)}.note{margin:4px 0 10px;font-size:.84rem;color:var(--mut)}.none{color:var(--mut)}
.grp{background:var(--card);border:1px solid var(--line);border-radius:8px;margin:10px 0;padding:10px 14px;break-inside:avoid}
h3{margin:0;font-size:.98rem}h4.region{margin:-10px -14px 8px;padding:6px 14px;background:var(--bg);border-bottom:1px solid var(--line);border-radius:8px 8px 0 0;font:600 .78rem/1.2 var(--sans);letter-spacing:.06em;text-transform:uppercase;color:var(--mut)}.used{font-size:.78rem;color:var(--mut);margin-top:2px}
ul{list-style:none;margin:6px 0 0;padding:0}li{border-top:1px solid var(--line)}li:first-child{border-top:0}
label{display:flex;gap:12px;padding:9px 0;cursor:pointer;align-items:flex-start}
input[type=checkbox]{position:absolute;opacity:0}
.box{flex:none;width:22px;height:22px;border:2px solid var(--mut);border-radius:5px;margin-top:1px;display:grid;place-items:center}
input:checked+.box{background:var(--ok);border-color:var(--ok)}input:checked+.box::after{content:"\\2713";color:#fff;font-weight:700;font-size:15px}
input:focus-visible+.box{outline:2px solid var(--acc);outline-offset:2px}
.body{display:grid;gap:3px;min-width:0}.top{font-size:.92rem}
.chg{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline;font:.84rem/1.4 var(--mono)}.from{color:var(--mut)}.arr{color:var(--mut)}.to{font-weight:500}
.kind{font-size:.74rem;color:var(--mut)}.mut{color:var(--mut)}.dec{color:var(--imp);font-family:var(--sans)}
.pill{display:inline-block;font:600 .68rem/1 var(--sans);padding:3px 7px;border-radius:999px;border:1px solid currentColor;vertical-align:1px}
.pill.urgent{color:var(--urg)}.pill.important{color:var(--imp)}.pill.tidy{color:var(--mut)}
li.ticked .body{opacity:.55}li.ticked .top b{text-decoration:line-through}
body.hidedone li.ticked{display:none}
footer{margin-top:28px;font-size:.78rem;color:var(--mut)}
@media print{@page{size:A4;margin:14mm}body{background:#fff;color:#000;font-size:10.5pt}.wrap{max-width:none;padding:0}
header,.grp{border-color:#bbb}.tools,.prog{display:none}.box{border-color:#444}.grp{page-break-inside:avoid}h2{page-break-after:avoid}
li.ticked .body{opacity:1}body.hidedone li.ticked{display:list-item}.keep{page-break-inside:avoid;break-inside:avoid}
.grp{margin:5px 0;padding:6px 10px;border-radius:4px}label{padding:4px 0;gap:9px}.box{width:15px;height:15px;border-width:1.5px;border-radius:3px}input:checked+.box::after{font-size:11px}h3{font-size:10pt}.chg{font-size:8.5pt}.kind,.used{font-size:7.5pt}header{padding:10px 12px}h1{font-size:18pt}section{margin-top:12px}}
</style></head><body><div class="wrap">
<header><div class="eyebrow">CT harmonisation review list · Canon Aquilion</div><h1>${esc(exp.label)}${exp.phase ? ' <span class="mut" style="font-size:.6em">' + esc(exp.phase) + '</span>' : ''}</h1>
<div class="meta">${esc(exp.model || '')}${exp.software ? ' · ' + esc(exp.software) : ''}${exp.date ? ' · export ' + esc(exp.date) : ''}<br>${refLabel() ? 'Compared with the reference scanner, ' + esc(refLabel()) : 'Compared with the majority of ' + others.length + ' other scanners: ' + esc(others.join(', '))}<br>Included: ${incl.length ? esc(incl.join(', ')) : 'standard (User protocols, diagnostic acquisition)'} · generated ${today} · CT Protocol Compare ${esc(APP_VERSION)}</div>
<div class="counts">${cnt('urgent') ? `<span class="u">Urgent <b>${cnt('urgent')}</b></span>` : ''}<span class="i">Important <b>${cnt('important')}</b></span><span>Tidy-up <b>${cnt('tidy')}</b></span><span>Total <b>${items.length}</b></span></div>
<div class="prog"><span><b id="done">0</b> of ${items.length} done</span><span class="track"><span id="bar" style="display:block"></span></span></div>
<label class="tools" style="padding:0"><input type="checkbox" id="hide" style="position:static;opacity:1"> Hide ticked items</label>
</header>
${sections}
<footer>${rulesOn().length ? 'Manual rules applied: ' + rulesOn().map(r => esc(ruleText(r))).join('; ') + '.<br>' : ''}${cnt('urgent') ? 'Urgent = SD more than 20% different from ' + esc(basisName()) + '. ' : ''}Ticks are saved in this browser on this device. Print or save as PDF from your browser for a paper copy.</footer>
</div><script>${SCRIPT}<` + `/script></body></html>`;
}
function fileStem(ci) { const x = S.result.preps[ci].exp; return ('CT harmonisation review ' + x.label + (x.phase ? ' ' + x.phase : '') + ' ' + new Date().toISOString().slice(0, 10)).replace(/[\\/:*?"<>|]+/g, '-'); }
// Asks where to save (starting in Downloads) in browsers that support it (Chrome, Edge); elsewhere, or if the
// dialog can't be used, falls back to an ordinary download.
async function offer(filename, data) {
  const csv = filename.toLowerCase().endsWith('.csv');
  const mime = csv ? 'text/csv;charset=utf-8' : 'text/html;charset=utf-8';
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename, startIn: 'downloads',
        types: [csv ? { description: 'CSV file', accept: { 'text/csv': ['.csv'] } } : { description: 'Web page', accept: { 'text/html': ['.html'] } }],
      });
      const w = await handle.createWritable(); await w.write(blob); await w.close();
      toast('Saved ' + handle.name);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // cancelled
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.hidden = true;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Downloaded ' + filename);
}
$('dlTodo').onclick = () => { if (!S.result) return; const ci = todoIdx(); offer(fileStem(ci) + '.html', checklistHTML(ci)); };
$('dlCsv').onclick = () => {
  if (!S.result) return; const ci = todoIdx(); const x = S.result.preps[ci].exp;
  const q = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const AN = { se: 'SureExposure preset', iq: 'SureIQ preset', protocol: 'Protocol' };
  const lines = [['Done', 'Scanner', 'Where', 'Priority', 'Issue', 'Patient type', 'Body part', 'Item', 'Series', 'Setting', 'This scanner', 'Most scanners / options'].join(',')];
  for (const sec of todoGroups(S.todos[ci], ci)) for (const { xs, region } of sec.groups) for (const it of xs)
    lines.push(['', x.label, AN[it.area], TIER_NAME[it.tier], it.kind, it.ptype, region, it.name, it.series ? (it.seriesNo || it.series) + ' ' + typeName(it.seriesType) : typeName(it.seriesType || ''), it.param, it.mine,
      it.kind === 'Needs a decision' ? it.options.map(o => `${o.value} (${o.scanners.join(', ')})`).join(' | ') : it.target].map(q).join(','));
  offer(fileStem(ci) + '.csv', '﻿' + lines.join('\r\n'));
};

/* ---------- protocol picker + stacked comparison ---------- */
function addPick(k) {
  if (!k) return;
  const p = S.settings.picks.filter(x => x !== k);
  p.push(k); while (p.length > 2) p.shift();
  S.settings.picks = p; saveSettings(); renderCompare(); markSel();
}
function removePick(k) { S.settings.picks = S.settings.picks.filter(x => x !== k); saveSettings(); renderCompare(); markSel(); }
function markSel() { document.querySelectorAll('table.matrix tbody tr').forEach(tr => tr.classList.toggle('sel', S.settings.picks.includes(tr.dataset.k))); }
let pickAct = 0, pickHits = [];
function renderPickList() {
  const R = S.result; const q = $('pick').value.trim().toLowerCase(); const list = $('pickList');
  if (!R || !q) { list.hidden = true; return; }
  const qn = q.replace(/[^a-z0-9+<>]/g, '');
  pickHits = R.rows.filter(r => r.variants.some(v => v.toLowerCase().includes(q)) || (qn && r.nkey.includes(qn))).slice(0, 40);
  if (!pickHits.length) { list.innerHTML = '<div class="grp">No matching protocols</div>'; list.hidden = false; return; }
  pickAct = Math.min(pickAct, pickHits.length - 1);
  let html = '', last = null;
  pickHits.forEach((r, i) => {
    if (r.ptype !== last) { html += `<div class="grp">${esc(r.ptype)}</div>`; last = r.ptype; }
    html += `<button type="button" role="option" data-k="${esc(r.rowKey)}" class="${i === pickAct ? 'act' : ''}">${esc(r.name)}${r.occ > 1 ? ` <span class="muted">(${ordinal(r.occ)} entry)</span>` : ''} <span class="muted" style="font-size:.78rem">· ${r.nPresent} of ${R.preps.length} scanners</span></button>`;
  });
  list.innerHTML = html; list.hidden = false;
}
$('pick').addEventListener('input', () => { pickAct = 0; renderPickList(); });
$('pick').addEventListener('keydown', e => {
  if ($('pickList').hidden) return;
  if (e.key === 'ArrowDown') { pickAct = Math.min(pickAct + 1, pickHits.length - 1); renderPickList(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { pickAct = Math.max(pickAct - 1, 0); renderPickList(); e.preventDefault(); }
  else if (e.key === 'Enter' && pickHits[pickAct]) { addPick(pickHits[pickAct].rowKey); $('pick').value = ''; $('pickList').hidden = true; e.preventDefault(); }
  else if (e.key === 'Escape') { $('pickList').hidden = true; }
});
$('pickList').addEventListener('mousedown', e => { const b = e.target.closest('button[data-k]'); if (!b) return; e.preventDefault(); addPick(b.dataset.k); $('pick').value = ''; $('pickList').hidden = true; });
$('pick').addEventListener('blur', () => setTimeout(() => { $('pickList').hidden = true; }, 150));
$('selChips').addEventListener('click', e => { const b = e.target.closest('button[data-k]'); if (b) removePick(b.dataset.k); });
$('showAll').onchange = e => { S.showAll = e.target.checked; renderCompare(); };

function rawParams(exp, c, s) { const ex = exp.exams[c.ei]; return (ex && ex.series[s.si] && ex.series[s.si].params) || {}; }
function prettify(f, v) {
  v = String(v ?? '');
  if (/AEC \/ mA/.test(f) || /^AEC /.test(v)) return v.split(' // ').map(p => p.replace(/^AEC /, '')).join('  //  ');
  return v;
}
function renderCompare() {
  const R = S.result;
  const show = R && R.preps.length >= 1;
  $('cmpPanel').hidden = !show;
  if (!show) return;
  $('showAll').checked = S.showAll;
  const rows = S.settings.picks.map(k => R.rows.find(r => r.rowKey === k)).filter(Boolean);
  $('selChips').innerHTML = rows.map(r => `<span class="chip sel">${esc(r.ptype)} · ${esc(r.name)}<button type="button" data-k="${esc(r.rowKey)}" aria-label="Remove ${esc(r.name)}">×</button></span>`).join('');
  $('cmpBody').innerHTML = rows.length ? rows.map(blockHtml).join('') : `<div class="empty"><strong>Pick a protocol to compare</strong><span>Type a name above, or select a row in the matrix. Every scanner's settings appear side by side, and rows where they disagree are highlighted.</span></div>`;
}
/* Download one protocol's side-by-side table, as shown (current options, focus and "Show every parameter"). */
function blockStem(b) { const t = b.querySelector('.block-head h3').textContent, pt = b.querySelector('.block-head .tag').textContent;
  return ('Protocol comparison ' + pt + ' ' + t + ' ' + new Date().toISOString().slice(0, 10)).replace(/[\\/:*?"<>|]+/g, '-'); }
function blockHTMLDoc(b) {
  const R = S.result, c = b.cloneNode(true); c.querySelectorAll('button, .blockdl').forEach(x => x.remove());
  const css = [...document.querySelectorAll('style')].map(s => s.textContent).join('\n');
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const scanners = R.preps.map(p => p.exp.label + (p.exp.phase ? ' (' + p.exp.phase + ')' : '') + (p.exp.date ? ' ' + p.exp.date : '')).join(', ');
  const list = (R.opts && R.opts.tree) === 'Service' ? 'Service protocols · ' : '';
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(blockStem(b))}</title>
<style>${css}
:root{padding:0}body{margin:0}
table.detail thead th,table.detail th.fld,table.detail tr.series th:first-child{position:static}
.tablebox{max-height:none;overflow:visible}
.exphead{display:grid;gap:4px;margin-bottom:12px}.exphead .meta{color:var(--muted);font-size:.85rem}
@media print{@page{size:A4 landscape;margin:10mm}body{background:#fff}.wrap{padding:0;max-width:none}table.detail{font-size:8.5pt}tr{page-break-inside:avoid}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="wrap">
<div class="exphead"><div class="eyebrow">Canon Aquilion · CT Protocol Compare</div><h1>Protocol comparison</h1>
<div class="meta">${esc(scanners)}<br>${esc(list)}Compared against ${esc(basisName())} · highlighted rows differ · generated ${today} · CT Protocol Compare ${esc(APP_VERSION)}</div></div>
<section class="panel" id="cmpPanel"><div id="cmpBody">${c.outerHTML}</div></section>
</div></body></html>`;
}
function blockCSV(b) {
  const q = v => { v = String(v ?? '').trim(); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const t = b.querySelector('table.detail'), head = [...t.tHead.rows[0].cells].map(x => x.firstChild ? x.firstChild.textContent : x.textContent);
  const lines = [[b.querySelector('.block-head .tag').textContent + ' · ' + b.querySelector('.block-head h3').textContent].map(q).join(','), ['Series', ...head, 'Differs'].map(q).join(',')];
  let ser = '';
  for (const tr of t.tBodies[0].rows) {
    if (tr.classList.contains('series')) { ser = tr.cells[0].textContent + ' · ' + tr.cells[1].firstChild.textContent.trim(); continue; }
    if (tr.cells.length < 2) continue;
    lines.push([ser, ...[...tr.cells].map(x => x.textContent.replace(/^≠\s*/, '')), tr.classList.contains('dis') ? 'yes' : ''].map(q).join(','));
  }
  return '﻿' + lines.join('\r\n');
}
$('cmpBody').addEventListener('click', e => {
  const btn = e.target.closest('button[data-dl]'); if (!btn || !S.result) return;
  const b = btn.closest('.block');
  if (btn.dataset.dl === 'csv') offer(blockStem(b) + '.csv', blockCSV(b)); else offer(blockStem(b) + '.html', blockHTMLDoc(b));
});
function ruleNotes(r, cols) {
  return rulesOn().filter(u => u.on !== 'preset' && ruleMatches(u, r.name, r.ptype, '', (r.regions || [])[0])).map(u => {
    const parts = cols.filter(x => !u.scanner || u.scanner.toLowerCase() === x.exp.label.toLowerCase()).map(x => { const rc = ruleCheck({ ...u, scanner: '' }, x.exp, x.c); const ok = rc.length ? rc.every(z => z.ok) : false;
      const free = u.allow || isTol(u);
      return `<span style="color:var(${free ? '--muted' : ok ? '--same' : '--miss'});font-weight:500">${free ? '' : ok ? '✓ ' : '✕ '}${esc(x.exp.label)} ${esc(rc.map(z => z.mine || '—').join('/') || 'none')}</span>`; });
    return `<div class="note"><b>Manual rule: ${esc(ruleText(u))}.</b> ${u.allow ? 'Differences in this setting are left off the review lists.' : isTol(u) ? 'Differences within ' + +u.tol + '% of ' + esc(basisName()) + ' are left off the review lists.' : 'Checked against the rule, not the majority.'} ${parts.join(' · ')}</div>`;
  }).join('');
}
// Recons with a changed slice thickness are lined up with the recon they replace, as in the review lists (slice toggle on).
const reconPairing = () => ((S.result && S.result.opts || {}).reconGroups || []).includes('slices');
function blockHtml(r) {
  const R = S.result;
  const cols = R.preps.map((p, i) => ({ exp: p.exp, i, c: r.cells[i] })).filter(x => x.c);
  const FO = focusOn(), dsel = FO ? cols.map((x, j) => (x.i === S.focus ? j : -1)).filter(j => j >= 0) : cols.map((x, j) => j);
  const dcols = dsel.map(j => cols[j]), ncol = dcols.length + (FO ? 1 : 0);
  const missing = R.preps.filter((p, i) => r.states[i] === 'missing' && vis().includes(i)).map(p => p.exp.label);
  const nS = Math.max(...cols.map(x => x.c.series.length));
  let nDis = 0, html = '';
  for (let si = 0; si < nS; si++) {
    const ss = alignRecons(cols.map(x => x.c.series[si]), { pair: reconPairing(), ref: cols.findIndex(x => x.i === R.refIdx) });
    const types = [...new Set(ss.filter(Boolean).map(s => typeName(s.type)))];
    const labels = [...new Set((FO && ss[dsel[0]] ? [ss[dsel[0]]] : ss).filter(Boolean).map(s => s.label).filter(Boolean))];
    // Console series numbers, as on the scanner and in the export: each SPR counts as its own series, and series left out
    // of the comparison still count. Shown per scanner when they differ.
    const noAt = k => [...new Set(dsel.map(j => ss[j] ? consoleSeriesNo(cols[j].exp.exams[cols[j].c.ei], ss[j].si) + k : null).filter(v => v != null))].join(' / ');
    const head = (k, ty) => `<tr class="series"><th>Series ${noAt(k)}</th><th colspan="${ncol}">${esc(ty || types.join(' / '))}${labels.length && !ty ? ' <span class="muted" style="font-weight:400">' + esc(labels.join(' / ')) + '</span>' : ''}${ss.some(s => !s) ? ' <span class="flag">≠ not on every scanner</span>' : ''}${types.length > 1 ? ' <span class="flag">≠ series type differs</span>' : ''}</th></tr>`;
    const spr = ss.some(s => s && s.type === 'Scanogram');
    if (!spr) html += head(0);
    const names = []; const seen = new Set();
    ss.forEach(s => s && s.fields.forEach(([f]) => { if (f !== 'type' && !seen.has(f)) { seen.add(f); names.push(f); } }));
    const rn = f => { const m = /^R(\d+) /.exec(f); return m ? +m[1] : 0; }; // recon slots in order, after the series fields
    names.splice(0, names.length, ...names.filter(f => !rn(f)), ...names.filter(f => rn(f)).map((f, k) => [f, k]).sort((x, y) => rn(x[0]) - rn(y[0]) || x[1] - y[1]).map(x => x[0]));
    const fieldRow = (f, get, compared, partial) => { // partial: a scanner without this row is not a difference
      const raw = cols.map((x, j) => (ss[j] ? get(x, ss[j]) : undefined));
      const vals = snapVals(f, raw); // close values (e.g. time resolution within 1 ms) count as the same
      const present = vals.filter(v => v !== undefined);
      const jr = cols.findIndex(x => x.i === R.refIdx);
      const maj = jr >= 0 && vals[jr] !== undefined ? vals[jr] : majorityValue(present);
      const fv = FO ? vals[dsel[0]] : undefined;
      const dis = FO ? (present.length > 0 && (fv === undefined ? compared && !partial : maj === null ? present.some(v => v !== present[0]) : fv !== maj))
        : present.some(v => v !== present[0]) || (compared && !partial && present.length < cols.length && present.length > 0);
      if (dis && compared) nDis++;
      const majTd = FO ? `<td class="muted">${maj === null ? (present.length ? 'no majority' : '\u2013') : esc(maj === '' ? '\u2014' : prettify(f, maj))}</td>` : '';
      const tds = dsel.map(j => {
        const v = vals[j], shown = raw[j];
        if (v === undefined) return '<td class="muted">–</td>';
        const odd = dis && (maj === null || v !== maj);
        return `<td class="${odd ? 'd' : ''}"${odd ? ` title="${maj === null ? 'No majority value' : (jr >= 0 && vals[jr] !== undefined ? esc(refLabel()) : 'Most scanners') + ': ' + esc(prettify(f, maj))}"` : ''}>${esc(shown === '' ? '—' : prettify(f, shown))}</td>`;
      }).join('') + majTd;
      return `<tr class="${dis ? 'dis' : ''} ${compared ? '' : 'other'}"><th class="fld" scope="row">${esc(f)}</th>${tds}</tr>`;
    };
    let lastSpr = 0;
    for (const f of names) {
      if (spr) { const m = /^SPR (\d+) /.exec(f), k = m ? +m[1] : lastSpr || 1; if (k !== lastSpr) { html += head(k - 1, typeName('Scanogram') + ' ' + k); lastSpr = k; } }
      // Recons are compared only between scanners that have that recon; an extra or missing one isn't a setting difference
      // (missing recon sets are listed in the review lists when the slice thickness / interval toggle is on).
      const slot = /^R\d+ /.exec(f), has = s => !slot || s.fields.some(z => z[0].startsWith(slot[0]));
      html += fieldRow(f, (x, s) => { if (!has(s)) return undefined; const m = s.fields.find(z => z[0] === f); return m ? (m[2] || m[1]) : ''; }, f !== 'Recons (n)', !!slot);
      if (f === 'AEC / mA') html += fieldRow('mA as set', (x, s) => { const p = rawParams(x.exp, x.c, s); return p.mA || p['mA Phase1/Phase2/Phase3'] || ''; }, false);
    }
    if (S.showAll) {
      const other = []; const so = new Set(names.concat(['mA']));
      ss.forEach((s, j) => s && Object.keys(rawParams(cols[j].exp, cols[j].c, s)).forEach(k => { if (!so.has(k) && k !== '__mismatch__') { so.add(k); other.push(k); } }));
      for (const f of other) html += fieldRow(f, (x, s) => String(rawParams(x.exp, x.c, s)[f] ?? ''), false);
    }
  }
  const fl = FO ? R.preps[S.focus].exp.label : '';
  const verdict = FO && !r.cells[S.focus] ? `<span class="flag">\u2715 Not on ${esc(fl)}</span>`
    : nDis ? `<span class="flag">≠ ${nDis} setting${nDis > 1 ? 's differ' : ' differs'} ${FO ? 'from most scanners' : 'between scanners'}</span>`
    : R.preps.length === 1 ? '' : `<span style="color:var(--same);font-weight:500">✓ ${FO ? 'Matches most scanners' : 'Identical on every scanner that has it'}</span>`;
  return `<div class="block"><div class="block-head"><span class="tag">${esc(r.ptype)}</span><h3>${esc(r.name)}</h3>${r.occ > 1 ? `<span class="muted">${ordinal(r.occ)} console entry</span>` : ''}${verdict}<span class="blockdl"><button class="btn small" type="button" data-dl="html" title="Save this comparison table as a web page (opens in any browser; print or save as PDF from there)">Download</button><button class="btn small" type="button" data-dl="csv" title="Save this comparison table as a CSV file for Excel">CSV</button></span></div>
    ${r.variants.length > 1 ? `<div class="note"><span class="flag">⚑</span> Spelt ${r.variants.length} ways: ${r.variants.map(v => '“' + esc(v) + '”').join(', ')}</div>` : ''}
    ${missing.length ? `<div class="note">Not on ${esc(missing.join(', '))}.</div>` : ''}
    ${ruleNotes(r, dcols)}
    <div class="tablebox"><table class="detail"><thead><tr><th>Parameter</th>${dcols.map(x => `<th>${esc(x.exp.label)}${x.i === R.refIdx ? ' <span class="refmark" title="Reference scanner">\u25c6</span>' : ''}${x.c.name !== r.name ? `<div class="muted" style="font-weight:400;font-size:.7rem">“${esc(x.c.name)}”</div>` : ''}</th>`).join('')}${FO ? `<th>Most scanners <span class="muted" style="font-weight:400">(${cols.length} have it)</span></th>` : ''}</tr></thead><tbody>${html}</tbody></table></div></div>`;
}

/* ---------- SureExposure preset comparison ---------- */
const NOHL = { dis: {}, majs: {} };
const SE_GROUP_ORDER = { Head: 0, Neck: 1, All: 2, ECG: 3 };
const PAED_RE = /pa?ediatric|\bpaed|\bchild/i;
/* Protocols using one SureExposure preset (row key k), per visible scanner. */
function seUseFor(k) {
  const R = S.result; const out = [];
  for (const i of vis()) { const c = normPresets(R.preps[i].exp, 'se').get(k); if (!c) continue;
    const set = seUsage(R.preps[i]).get((c.ptype === 'Child' ? 'Child' : 'Adult') + '|' + pkey(c.label));
    out.push({ i, label: R.preps[i].exp.label, protos: set ? [...set].sort((a, b) => a.localeCompare(b, 'en-GB')) : [] }); }
  return out;
}
function seUseMeta(k) { const n = new Set(seUseFor(k).flatMap(x => x.protos.map(pkey))).size; return `<span class="usemeta">${n ? `used by ${n} protocol${n > 1 ? 's' : ''}` : 'not used by any protocol'}</span>`; }
const seCellUse = (k, i) => { const u = seUseFor(k).find(x => x.i === i); return u ? (u.protos.length ? `Used by: ${u.protos.join(', ')}` : 'Not used by any protocol') : ''; };
function seUsePop(k, label) {
  const use = seUseFor(k), nS = use.length, by = new Map();
  use.forEach(u => u.protos.forEach(p => { const key = pkey(p); if (!by.has(key)) by.set(key, { name: p, sc: [] }); by.get(key).sc.push(u.label); }));
  const list = [...by.values()].sort((a, b) => b.sc.length - a.sc.length || a.name.localeCompare(b.name, 'en-GB'));
  const unused = use.filter(u => !u.protos.length).map(u => u.label);
  return `<div class="up-h">Protocols using ${esc(label)}</div>` + (list.length ? `<ul>${list.map(x => `<li><span>${esc(x.name)}</span><span class="up-s">${nS > 1 && x.sc.length === nS ? 'all ' + nS + ' scanners' : esc(x.sc.join(', '))}</span></li>`).join('')}</ul>` : '<div class="up-s">Not used by any protocol.</div>')
    + (unused.length && list.length ? `<div class="up-s" style="margin-top:6px">Not used on ${esc(unused.join(', '))}.</div>` : '');
}
function seRows() {
  const R = S.result;
  const maps = R.preps.map(p => normPresets(p.exp, 'se'));
  const keys = new Set(); maps.forEach(m => m.forEach((v, k) => keys.add(k)));
  const rows = [...keys].map(k => {
    const cells = maps.map(m => m.get(k) || null);
    const present = cells.filter(Boolean);
    const label = majorityValue(present.map(c => c.label)) || present[0].label;
    const group = cv(present[0].rec.group);
    const majs = {}; const dis = {};
    const rc = R.refIdx >= 0 ? cells[R.refIdx] : null;
    AEC_F.forEach(f => { const vals = present.map(c => cv(c.rec[f])); majs[f] = rc ? cv(rc.rec[f]) : majorityValue(vals); dis[f] = vals.some(v => v !== vals[0]); });
    const nameDiff = present.some(c => c.label !== label);
    const anyDiff = AEC_F.some(f => dis[f]) || nameDiff || present.length < cells.length;
    return { k, ptype: present[0].ptype, group, label, cells, majs, dis, nameDiff, anyDiff, settingDiff: AEC_F.some(f => dis[f]) };
  });
  if (S.settings.excludeChild) for (let i = rows.length - 1; i >= 0; i--) if (rows[i].ptype === 'Child') rows.splice(i, 1);
  const pto = { Adult: 0, Child: 1 };
  rows.sort((a, b) => (pto[a.ptype] ?? 9) - (pto[b.ptype] ?? 9) || (SE_GROUP_ORDER[a.group] ?? 9) - (SE_GROUP_ORDER[b.group] ?? 9) || a.group.localeCompare(b.group) || a.label.localeCompare(b.label, 'en-GB', { numeric: true }));
  return rows;
}
/* Names view: are presets named identically on every scanner? */
function charDiff(a, b) {
  // highlight the characters of a that differ from b (simple common prefix/suffix)
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const mid = a.slice(i, a.length - j);
  return esc(a.slice(0, i)) + (mid ? `<mark>${esc(mid)}</mark>` : (a.length !== b.length ? '<mark> </mark>' : '')) + esc(a.slice(a.length - j));
}
function seNameRows() {
  const R = S.result; const N = R.preps.length;
  const rows = seRows();
  // renames inferred from usage (same logic as the to-do list)
  const renTo = R.preps.map(() => new Map()), renFrom = R.preps.map(() => new Set());
  (S.seTodos || S.todos || []).forEach((t, i) => (t || []).forEach(x => { if (x.area === 'se' && x.kind === 'Rename preset') { const to = x.ptype + '|' + pkey(x.target), from = x.ptype + '|' + pkey(x.mine); renTo[i].set(to, x.mine); renFrom[i].add(from); } }));
  // likely matches: same patient type, group, first word and numbers (e.g. weight bands "14-22kg" vs "14kg - 22kg")
  const sig = r => { const n = (r.label.match(/\d+(\.\d+)?/g) || []).join(','); const w = (pkey(r.label.replace(new RegExp('^' + r.group.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i'), '')).match(/^[a-z]+/) || [''])[0]; return n ? r.ptype + '|' + r.group + '|' + w + '|' + n : null; };
  const commonRows = rows.filter(r => r.cells.filter(Boolean).length * 2 >= N);
  const fewRows = rows.filter(r => r.cells.filter(Boolean).length * 2 < N);
  const likely = R.preps.map(() => new Map());   // scanner -> commonKey -> {name, fromKey}
  for (const f of fewRows) { const s = sig(f); if (!s) continue;
    const tgt = commonRows.filter(c => sig(c) === s); if (tgt.length !== 1) continue;
    f.cells.forEach((c, i) => { if (c && !tgt[0].cells[i] && !renTo[i].has(tgt[0].k)) { likely[i].set(tgt[0].k, { name: c.label, from: f.k }); renFrom[i].add(f.k); } }); }
  const out = [];
  for (const r of rows) {
    const cells = r.cells.map((c, i) => {
      if (renFrom[i].has(r.k) && !renTo[i].has(r.k)) return { st: 'moved' };
      if (c && r.cells.filter(Boolean).length * 2 < N) return { st: 'few', name: c.label };
      if (c) return c.label === r.label ? { st: 'ok', name: c.label } : { st: 'sp', name: c.label };
      if (renTo[i].has(r.k)) return { st: 'rn', name: renTo[i].get(r.k) };
      if (likely[i].has(r.k)) return { st: 'lk', name: likely[i].get(r.k).name };
      return { st: 'mi' };
    });
    const live = cells.filter(c => c.st !== 'moved');
    if (!live.some(c => c.st === 'ok' || c.st === 'sp' || c.st === 'few')) continue;      // old name of a renamed preset: shown on its target row
    const present = live.filter(c => c.st !== 'mi').length;
    const problem = cells.some(c => c.st === 'sp' || c.st === 'rn' || c.st === 'lk') || (present * 2 < N) || (cells.some(c => c.st === 'mi') && present * 2 >= N);
    out.push({ ...r, ncells: cells, problem, present });
  }
  return out;
}
function renderSENames() {
  const R = S.result; const all = seNameRows(); const N = R.preps.length;
  const common = all.filter(r => r.present * 2 >= N);
  const identical = common.filter(r => r.ncells.every(c => c.st === 'ok'));
  const perScanner = R.preps.map((p, i) => ({ i, label: p.exp.label, n: common.filter(r => ['sp', 'rn', 'lk', 'mi'].includes(r.ncells[i].st)).length }));
  $('seSummary').innerHTML = `<div class="nsum"><div class="big"><b>${identical.length}<span style="font-size:.5em;color:var(--muted)"> / ${common.length}</span></b><span>presets named identically on every scanner (counting presets that at least half the scanners have)</span></div>
    <div><div class="lab" style="margin-bottom:6px">Names differing per scanner</div><div class="nchips">${perScanner.filter(s => vis().includes(s.i)).sort((a, b) => b.n - a.n).map(s => `<span class="nchip ${s.n ? 'bad' : 'ok'}">${esc(s.label)} <b>${s.n || '✓'}</b></span>`).join('')}</div></div></div>
    <div class="nlegend"><span><i class="sw st-same">✓</i>Identical name</span><span><i class="sw st-diff">≠</i>Spelt differently (difference highlighted)</span><span><i class="sw st-split">⇄</i>Same preset, different name (⇄? = probable match)</span><span><i class="sw st-extra">+</i>Only on a few scanners</span><span><i class="sw st-missing">✕</i>Missing</span></div>`;
  const q = pkey(S.settings.seQ || '');
  const rows = all.filter(r => (!S.settings.sePtype || r.ptype === S.settings.sePtype) && (!q || pkey(r.label).includes(q) || r.ncells.some(c => c.name && pkey(c.name).includes(q))) && (!S.settings.seNameOnly || r.problem));
  $('seCount').textContent = `Showing ${rows.length} of ${all.length} presets · ${all.filter(r => r.problem).length} with naming problems`;
  const head = vis().map(i => `<th scope="col">${esc(R.preps[i].exp.label)}${i === R.refIdx ? ' <span class="refmark" title="Reference scanner">\u25c6</span>' : ''}</th>`).join('');
  let body = '', last = '';
  for (const r of rows) {
    const g = `${r.ptype} · ${r.group}`;
    if (g !== last) { body += `<tr class="grp"><th>${esc(g)}</th><th colspan="${vis().length}"></th></tr>`; last = g; }
    const cells = vis().map(i => [r.ncells[i], i]).map(([c, i]) => {
      const who = esc(R.preps[i].exp.label);
      if (c.st === 'ok') return `<td class="nc ok" title="${who}: identical">✓</td>`;
      if (c.st === 'sp') return `<td class="nc sp" title="${who}: spelt “${esc(c.name)}”"><span class="ic">≠</span>${charDiff(c.name, r.label)}</td>`;
      if (c.st === 'lk') return `<td class="nc rn" title="${who}: probably the same preset (same group and numbers), named \u201c${esc(c.name)}\u201d"><span class="ic">\u21c4?</span>${esc(c.name)}</td>`;
      if (c.st === 'rn') return `<td class="nc rn" title="${who}: same preset named “${esc(c.name)}” (from how its protocols use it)"><span class="ic">⇄</span>${esc(c.name)}</td>`;
      if (c.st === 'few') return `<td class="nc few" title="${who}: only on ${r.present} of ${N} scanners"><span class="ic">+</span>${esc(c.name)}</td>`;
      if (c.st === 'moved') return '<td class="nc"></td>';
      if (r.present * 2 < N) return '<td class="nc"></td>';
      return `<td class="nc mi" title="${who}: not on this scanner">✕</td>`;
    }).join('');
    body += `<tr data-sek="${esc(r.k)}" class="${S.seFocus === r.k ? 'sel' : ''}"><td class="pn"><div class="pname">${esc(r.label)}</div><div class="pmeta">${r.present} of ${N} scanners \u00b7 ${seUseMeta(r.k)}</div></td>${cells}</tr>`;
  }
  $('seBody').innerHTML = rows.length ? `<div class="matrixbox"><table><thead><tr><th class="pn" scope="col">Preset (most common name)</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`
    : `<div class="empty"><strong>${S.settings.seNameOnly ? 'No naming problems' : 'No presets match'}</strong><span>${S.settings.seNameOnly ? 'Every preset matching these filters is named identically on all scanners.' : ''}</span></div>`;
}
function renderSE() {
  const R = S.result;
  const show = R && R.preps.length >= 2;
  $('sePanel').hidden = !show;
  if (!show) return;
  const all = seRows();
  const pts = [...new Set(all.map(r => r.ptype))];
  if (S.settings.sePtype && !pts.includes(S.settings.sePtype)) S.settings.sePtype = '';
  $('sePtype').innerHTML = `<option value="">All</option>` + pts.map(p => `<option ${S.settings.sePtype === p ? 'selected' : ''}>${esc(p)}</option>`).join('');
  const namesView = (S.settings.seView || 'names') === 'names';
  $('seViewNames').setAttribute('aria-pressed', namesView); $('seViewSettings').setAttribute('aria-pressed', !namesView);
  $('seSearch').value = S.settings.seQ || '';
  $('seDiffLabel').textContent = namesView ? 'Only naming problems' : 'Only differences';
  $('seDiff').checked = namesView ? S.settings.seNameOnly !== false : !!S.settings.seDiff;
  $('seNote').hidden = namesView;
  if (namesView) { if (S.settings.seNameOnly === undefined) S.settings.seNameOnly = true; return renderSENames(); }
  $('seSummary').innerHTML = '';
  const q = pkey(S.settings.seQ || '');
  const rows = all.filter(r => (!S.settings.sePtype || r.ptype === S.settings.sePtype) && (!q || pkey(r.label).includes(q)) && (!S.settings.seDiff || r.anyDiff));
  $('seCount').textContent = `${rows.length} of ${all.length} presets · ${all.filter(r => r.settingDiff).length} with differing settings`;
  const head = vis().map(i => `<th scope="col">${esc(R.preps[i].exp.label)}${i === R.refIdx ? ' <span class="refmark" title="Reference scanner">\u25c6</span>' : ''}</th>`).join('') + (focusOn() && !namesView ? '<th scope="col">Most scanners</th>' : '');
  let body = '', last = '';
  const show1 = (f, v, r) => { const t = v === '' ? '–' : v; return r.dis[f] && v !== r.majs[f] ? `<span class="d" title="${refLabel() ? esc(refLabel()) : 'Most scanners'}: ${esc(r.majs[f] ?? 'no majority')}">${esc(t)}</span>` : esc(t); };
  for (const r of rows) {
    const g = `${r.ptype} · ${r.group}`;
    if (g !== last) { body += `<tr class="grp"><th>${esc(g)}</th><th colspan="${vis().length + (focusOn() ? 1 : 0)}"></th></tr>`; last = g; }
    const vcols = vis();
    const cells = vcols.map(i => r.cells[i]).concat(focusOn() ? [{ rec: r.majs, label: r.label, maj: true }] : []).map((c, j) => {
      if (!c) return '<td class="sv muted">—</td>';
      const x = c.rec, rr = c.maj ? NOHL : r;
      return `<td class="sv"${c.maj ? '' : ` title="${esc(S.result.preps[vcols[j]].exp.label + ' \u2014 ' + seCellUse(r.k, vcols[j]))}"`}>SD ${show1('SD', cv(x.SD), rr)} · XY ${show1('XY-Modulation', cv(x['XY-Modulation']), rr)}<br>${show1('Min mA', cv(x['Min mA']), rr)}–${show1('Max mA', cv(x['Max mA']), rr)} mA · ${show1('Slice Thickness (mm)', cv(x['Slice Thickness (mm)']), rr)}<br>${show1('SUREIQ', cv(x.SUREIQ), rr)}${c.label !== r.label ? `<span class="nm">named “${esc(c.label)}”</span>` : ''}</td>`;
    }).join('');
    const miss = r.cells.filter(c => !c).length;
    body += `<tr data-sek="${esc(r.k)}" class="${r.settingDiff ? 'dis' : ''} ${S.seFocus === r.k ? 'sel' : ''}"><td class="pn"><div class="pname">${esc(r.label.replace(new RegExp('^' + r.group.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+'), ''))}</div><div class="pmeta">${r.nameDiff ? '<span class="flag">⚑ spelt more than one way</span> ' : ''}${miss ? `${miss} scanner${miss > 1 ? 's' : ''} without it` : ''}${seUseMeta(r.k)}</div></td>${cells}</tr>`;
  }
  $('seBody').innerHTML = rows.length ? `<div class="matrixbox"><table><thead><tr><th class="pn" scope="col">Preset</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`
    : `<div class="empty"><strong>No presets match these filters</strong></div>`;
}
function jumpToSE(key) {
  S.settings.sePtype = key.split('|')[0]; S.settings.seQ = ''; S.settings.seDiff = false; S.settings.seNameOnly = false; S.seFocus = key; saveSettings(); renderSE();
  const tr = document.querySelector(`#seBody tr[data-sek="${CSS.escape(key)}"]`);
  unfold('sePanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (tr) setTimeout(() => tr.scrollIntoView({ behavior: 'smooth', block: 'center' }), 350);
  else toast('That preset isn\u2019t in the comparison (it may only exist on one scanner).');
}
$('todoBody').addEventListener('click', e => { const a = e.target.closest('a.sejump'); if (a) jumpToSE(a.dataset.sek); });
$('todoBody').addEventListener('keydown', e => { if (e.key === 'Enter') { const a = e.target.closest('a.sejump'); if (a) jumpToSE(a.dataset.sek); } });
$('sePtype').onchange = e => { S.settings.sePtype = e.target.value; saveSettings(); renderSE(); };
let seT; $('seSearch').oninput = e => { clearTimeout(seT); seT = setTimeout(() => { S.settings.seQ = e.target.value; saveSettings(); renderSE(); }, 120); };
$('seDiff').onchange = e => { if ((S.settings.seView || 'names') === 'names') S.settings.seNameOnly = e.target.checked; else S.settings.seDiff = e.target.checked; saveSettings(); renderSE(); };
$('seViewNames').onclick = () => { S.settings.seView = 'names'; saveSettings(); renderSE(); };
$('seViewSettings').onclick = () => { S.settings.seView = 'settings'; saveSettings(); renderSE(); };


/* ---------- SureIQ preset comparison ---------- */
const IQ_GROUP_ORDER = { Head: 0, Neck: 1, Lung: 2, Body: 3, Bone: 4, CTA: 5, Cardiac: 6, Paediatric: 7, 'Target Dose': 8, 'Bolus Tracking': 9, Scano: 10, Service: 11 };
function iqRows() {
  const R = S.result; const N = R.preps.length;
  const maps = R.preps.map(p => normPresets(p.exp, 'iq'));
  const keys = new Set(); maps.forEach(m => m.forEach((v, k) => keys.add(k)));
  const renTo = R.preps.map(() => new Map()), renFrom = R.preps.map(() => new Set());
  (S.todos || []).forEach((t, i) => (t || []).forEach(x => { if (x.area === 'iq' && x.kind === 'Rename preset') { renTo[i].set(pkey(x.target), x.name); renFrom[i].add(pkey(x.name)); } }));
  const rows = [];
  for (const k of keys) {
    const cells = maps.map(m => m.get(k) || null);
    const present = cells.filter(Boolean);
    const label = majorityValue(present.map(c => c.label)) || present[0].label;
    const group = cv(present[0].rec.group);
    if (S.settings.excludeChild && PAED_RE.test(label + ' ' + group)) continue;
    const majs = {}, dis = {};
    const rc = S.result.refIdx >= 0 ? cells[S.result.refIdx] : null;
    IQ_F.forEach(f => { const vals = present.map(c => cv(c.rec[f])); majs[f] = rc ? cv(rc.rec[f]) : majorityValue(vals); dis[f] = vals.some(v => v !== vals[0]); });
    const few = present.length * 2 < N;
    const ncells = cells.map((c, i) => {
      if (renFrom[i].has(k) && !renTo[i].has(k)) return { st: 'moved' };
      if (c && few) return { st: 'few', name: c.label };
      if (c) return { st: c.label === label ? 'ok' : 'sp', name: c.label };
      if (renTo[i].has(k)) return { st: 'rn', name: renTo[i].get(k) };
      return { st: few ? 'blank' : 'mi' };
    });
    if (!ncells.some(c => ['ok', 'sp', 'few'].includes(c.st))) continue;
    const settingDiff = IQ_F.some(f => dis[f]);
    const problem = ncells.some(c => ['sp', 'rn', 'few', 'mi'].includes(c.st));
    rows.push({ k, group, label, cells, ncells, majs, dis, settingDiff, problem, present: present.length });
  }
  rows.sort((a, b) => (IQ_GROUP_ORDER[a.group] ?? 50) - (IQ_GROUP_ORDER[b.group] ?? 50) || a.group.localeCompare(b.group) || a.label.localeCompare(b.label, 'en-GB', { numeric: true }));
  return rows;
}
function renderIQ() {
  const R = S.result;
  const show = R && R.preps.length >= 2;
  $('iqPanel').hidden = !show;
  if (!show) return;
  const N = R.preps.length; const all = iqRows();
  const namesView = (S.settings.iqView || 'names') === 'names';
  $('iqViewNames').setAttribute('aria-pressed', namesView); $('iqViewSettings').setAttribute('aria-pressed', !namesView);
  const groups = [...new Set(all.map(r => r.group))];
  if (S.settings.iqGroup && !groups.includes(S.settings.iqGroup)) S.settings.iqGroup = '';
  $('iqGroup').innerHTML = `<option value="">All</option>` + groups.map(g => `<option ${S.settings.iqGroup === g ? 'selected' : ''}>${esc(g)}</option>`).join('');
  $('iqSearch').value = S.settings.iqQ || '';
  $('iqDiffLabel').textContent = namesView ? 'Only naming problems' : 'Only differences';
  const only = namesView ? S.settings.iqNameOnly !== false : !!S.settings.iqSetOnly;
  $('iqDiff').checked = only; $('iqNote').hidden = namesView;
  const q = pkey(S.settings.iqQ || '');
  const rows = all.filter(r => (!S.settings.iqGroup || r.group === S.settings.iqGroup) && (!q || pkey(r.label).includes(q)) && (!only || (namesView ? r.problem : r.settingDiff)));
  const common = all.filter(r => r.present * 2 >= N);
  if (namesView) {
    const identical = common.filter(r => r.ncells.every(c => c.st === 'ok'));
    const per = R.preps.map((p, i) => ({ i, label: p.exp.label, n: common.filter(r => ['sp', 'rn', 'mi'].includes(r.ncells[i].st)).length }));
    $('iqSummary').innerHTML = `<div class="nsum"><div class="big"><b>${identical.length}<span style="font-size:.5em;color:var(--muted)"> / ${common.length}</span></b><span>SureIQ presets named identically on every scanner (presets at least half the scanners have)</span></div>
      <div><div class="lab" style="margin-bottom:6px">Names differing per scanner</div><div class="nchips">${per.filter(s => vis().includes(s.i)).sort((a, b) => b.n - a.n).map(s => `<span class="nchip ${s.n ? 'bad' : 'ok'}">${esc(s.label)} <b>${s.n || '\u2713'}</b></span>`).join('')}</div></div></div>
      <div class="nlegend"><span><i class="sw st-same">\u2713</i>Identical name</span><span><i class="sw st-diff">\u2260</i>Spelt differently</span><span><i class="sw st-split">\u21c4</i>Same preset, different name</span><span><i class="sw st-extra">+</i>Only on a few scanners</span><span><i class="sw st-missing">\u2715</i>Missing</span></div>`;
  } else $('iqSummary').innerHTML = '';
  $('iqCount').textContent = `Showing ${rows.length} of ${all.length} presets \u00b7 ` + (namesView ? `${all.filter(r => r.problem).length} with naming problems` : `${all.filter(r => r.settingDiff).length} with differing settings`);
  const head = vis().map(i => `<th scope="col">${esc(R.preps[i].exp.label)}${i === R.refIdx ? ' <span class="refmark" title="Reference scanner">\u25c6</span>' : ''}</th>`).join('') + (focusOn() && !namesView ? '<th scope="col">Most scanners</th>' : '');
  const show1 = (f, v, r) => { const t = v === '' ? '\u2013' : v; return r.dis[f] && v !== r.majs[f] ? `<span class="d" title="${refLabel() ? esc(refLabel()) : 'Most scanners'}: ${esc(r.majs[f] ?? 'no majority')}">${esc(t)}</span>` : esc(t); };
  let body = '', last = '';
  for (const r of rows) {
    if (r.group !== last) { body += `<tr class="grp"><th>${esc(r.group)}</th><th colspan="${vis().length + (focusOn() && !namesView ? 1 : 0)}"></th></tr>`; last = r.group; }
    const cells = namesView ? vis().map(i => [r.ncells[i], i]).map(([c, i]) => {
      const who = esc(R.preps[i].exp.label);
      if (c.st === 'ok') return `<td class="nc ok" title="${who}: identical">\u2713</td>`;
      if (c.st === 'sp') return `<td class="nc sp" title="${who}: spelt \u201c${esc(c.name)}\u201d"><span class="ic">\u2260</span>${charDiff(c.name, r.label)}</td>`;
      if (c.st === 'rn') return `<td class="nc rn" title="${who}: same preset named \u201c${esc(c.name)}\u201d"><span class="ic">\u21c4</span>${esc(c.name)}</td>`;
      if (c.st === 'few') return `<td class="nc few" title="${who}: only on ${r.present} of ${N} scanners"><span class="ic">+</span>${esc(c.name)}</td>`;
      if (c.st === 'mi') return `<td class="nc mi" title="${who}: not on this scanner">\u2715</td>`;
      return '<td class="nc"></td>';
    }).join('') : vis().map(i => r.cells[i]).concat(focusOn() ? [{ rec: r.majs, label: r.label, maj: true }] : []).map(c => {
      if (!c) return '<td class="sv muted">\u2014</td>';
      const x = c.rec, rr = c.maj ? NOHL : r;
      return `<td class="sv">${show1('FC', cv(x.FC), rr)} \u00b7 ${show1('Recon Process', cv(x['Recon Process']), rr)}<br>Boost3D ${show1('Boost3D', cv(x.Boost3D), rr)} \u00b7 OSR ${show1('OSR', cv(x.OSR), rr)}<br>Filter ${show1('Filter', cv(x.Filter), rr)} \u00b7 BHC ${show1('BHC', cv(x.BHC), rr)}<br><span class="muted">WW/WL</span> ${['WW1/WL1', 'WW2/WL2', 'WW3/WL3'].map(f => show1(f, cv(x[f]), r)).join(' ')}${c.label !== r.label ? `<span class="nm">named \u201c${esc(c.label)}\u201d</span>` : ''}</td>`;
    }).join('');
    const sel = r.label.replace(new RegExp('^' + r.group.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\u00b7\\s*'), '');
    body += `<tr class="${!namesView && r.settingDiff ? 'dis' : ''}"><td class="pn"><div class="pname">${esc(sel)}</div><div class="pmeta">${r.present} of ${N} scanners</div></td>${cells}</tr>`;
  }
  $('iqBody').innerHTML = rows.length ? `<div class="matrixbox"><table><thead><tr><th class="pn" scope="col">${namesView ? 'Preset (most common name)' : 'Preset'}</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`
    : `<div class="empty"><strong>${only ? (namesView ? 'No naming problems' : 'No differing settings') : 'No presets match'}</strong></div>`;
}
/* hover a preset name: which protocols use it */
{ const pop = document.createElement('div'); pop.id = 'usePop'; pop.hidden = true; document.body.appendChild(pop);
  let cur = null;
  const show = td => { const tr = td.closest('tr[data-sek]'); if (!tr || !S.result) return; cur = td;
    pop.innerHTML = seUsePop(tr.dataset.sek, td.querySelector('.pname').textContent); pop.hidden = false;
    const b = td.getBoundingClientRect(), w = Math.min(460, window.innerWidth - 24);
    pop.style.width = w + 'px'; pop.style.left = Math.max(12, Math.min(b.right + 8, window.innerWidth - w - 12)) + 'px';
    const h = pop.offsetHeight; pop.style.top = Math.max(12, Math.min(b.top, window.innerHeight - h - 12)) + 'px'; };
  const hide = () => { cur = null; pop.hidden = true; };
  $('seBody').addEventListener('mouseover', e => { const td = e.target.closest('td.pn'); if (td && td !== cur) show(td); else if (!td) hide(); });
  $('seBody').addEventListener('mouseleave', e => { if (!pop.contains(e.relatedTarget)) hide(); });
  pop.addEventListener('mouseleave', e => { if (!$('seBody').contains(e.relatedTarget)) hide(); });
  window.addEventListener('scroll', hide, { passive: true });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
}
$('iqGroup').onchange = e => { S.settings.iqGroup = e.target.value; saveSettings(); renderIQ(); };
let iqT; $('iqSearch').oninput = e => { clearTimeout(iqT); iqT = setTimeout(() => { S.settings.iqQ = e.target.value; saveSettings(); renderIQ(); }, 120); };
$('iqDiff').onchange = e => { if ((S.settings.iqView || 'names') === 'names') S.settings.iqNameOnly = e.target.checked; else S.settings.iqSetOnly = e.target.checked; saveSettings(); renderIQ(); };
$('iqViewNames').onclick = () => { S.settings.iqView = 'names'; saveSettings(); renderIQ(); };
$('iqViewSettings').onclick = () => { S.settings.iqView = 'settings'; saveSettings(); renderIQ(); };

/* ---------- SureExposure grid export ---------- */
function seGridHTML() {
  const R = S.result; const keepView = S.settings.seView || 'names';
  const grab = view => { S.settings.seView = view; renderSE(); return { sum: $('seSummary').innerHTML, count: $('seCount').textContent, body: $('seBody').innerHTML }; };
  const names = grab('names'), sett = grab('settings');
  S.settings.seView = keepView; renderSE();
  const css = [...document.querySelectorAll('style')].map(s => s.textContent).join('\n');
  const f = [S.settings.sePtype ? 'Patient type: ' + S.settings.sePtype : 'All patient types', S.settings.seQ ? 'search “' + S.settings.seQ + '”' : '', S.settings.seNameOnly !== false ? 'Names view: only naming problems' : '', S.settings.seDiff ? 'Settings view: only differences' : ''].filter(Boolean).join(' · ');
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const scanners = R.preps.map(p => p.exp.label + (p.exp.phase ? ' (' + p.exp.phase + ')' : '') + (p.exp.date ? ' ' + p.exp.date : '')).join(', ');
  const strip = s => s.replace(/<button[\s\S]*?<\/button>/g, '');
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SureExposure comparison ${today}</title>
<style>${css}
:root{padding:0}body{margin:0}
#seBody .matrixbox{max-height:none;overflow:visible}
#seBody thead th{position:static}#seBody th.pn,#seBody td.pn{position:static}
.exphead{display:grid;gap:4px}.exphead .meta{color:var(--muted);font-size:.85rem}
@media print{@page{size:A4 landscape;margin:10mm}body{background:#fff}.panel{border:0;padding:0}.wrap{padding:0;max-width:none}
#seBody table{font-size:9pt}#seBody td.nc,#seBody td.sv{font-size:7.5pt}tr{page-break-inside:avoid}.pb{page-break-before:always}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="wrap">
<div class="exphead"><div class="eyebrow">Canon Aquilion · CT Protocol Compare</div><h1>SureExposure presets across scanners</h1>
<div class="meta">${esc(scanners)}<br>${esc(f)} · generated ${today} · CT Protocol Compare ${esc(APP_VERSION)}</div></div>
<section class="panel" id="sePanel"><h2>Names</h2><div id="seSummary">${strip(names.sum)}</div><div class="countline">${esc(names.count)}</div><div id="seBody">${names.body}</div></section>
<section class="panel pb" id="sePanel2"><h2>Settings</h2><p class="note" style="margin:0">Each cell: SD · XY modulation · min–max mA · reference thickness · SureIQ target. Highlighted values differ from most scanners that have the preset.</p><div class="countline">${esc(sett.count)}</div><div id="seBody">${sett.body}</div></section>
</div></body></html>`;
}
function seGridCSV() {
  const R = S.result; const N = R.preps.length;
  const q = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = seNameRows(); const set = new Map(seRows().map(r => [r.k, r]));
  const head = ['Patient type', 'Group', 'Preset (most common name)', 'On scanners'];
  R.preps.forEach(p => head.push(p.exp.label + ' name', p.exp.label + ' status', p.exp.label + ' SD', p.exp.label + ' XY', p.exp.label + ' min mA', p.exp.label + ' max mA', p.exp.label + ' thickness', p.exp.label + ' SureIQ target'));
  const ST = { ok: 'Identical', sp: 'Spelt differently', rn: 'Renamed', lk: 'Probably renamed', few: 'Only on a few scanners', mi: 'Missing', moved: '' };
  const lines = [head.map(q).join(',')];
  for (const r of rows) {
    const sr = set.get(r.k);
    const line = [r.ptype, r.group, r.label, `${r.present} of ${N}`];
    r.ncells.forEach((c, i) => {
      let rec = sr && sr.cells[i] ? sr.cells[i].rec : null;
      if (!rec && c.name) { const alt = normPresets(R.preps[i].exp, 'se').get(r.ptype + '|' + pkey(c.name)); if (alt) rec = alt.rec; }
      line.push(c.name || '', ST[c.st] ?? '', ...(rec ? ['SD', 'XY-Modulation', 'Min mA', 'Max mA', 'Slice Thickness (mm)', 'SUREIQ'].map(k => cv(rec[k])) : ['', '', '', '', '', '']));
    });
    lines.push(line.map(q).join(','));
  }
  return '﻿' + lines.join('\r\n');
}
const seStem = () => 'SureExposure comparison ' + new Date().toISOString().slice(0, 10);
$('dlSeGrid').onclick = () => { if (S.result) offer(seStem() + '.html', seGridHTML()); };
$('dlSeCsv').onclick = () => { if (S.result) offer(seStem() + '.csv', seGridCSV()); };

/* ---------- matrix ---------- */
const ICON = { same: '✓', diff: '≠', split: '?', missing: '✕', extra: '+', na: '·', ref: '◆' };
const STATE_TXT = { same: 'Matches the majority', diff: 'Differs from the majority', split: 'No majority setting: scanners are split, needs a decision', missing: 'Missing (most scanners have it)', extra: 'On fewer than half the scanners', na: 'Not on this scanner: uncommon protocol, nothing to do', ref: 'Reference' };
const stateTxt = st => { const rl = refLabel(); if (!rl) return STATE_TXT[st]; return ({ same: 'Matches ' + rl, diff: 'Differs from ' + rl, missing: 'Missing (' + rl + ' has it)', extra: 'Not on ' + rl, na: 'Not on this scanner or ' + rl + ', nothing to do', ref: 'Reference scanner' })[st] || STATE_TXT[st]; };
// Volume versions of helical protocols on Aquilion ONE scanners (e.g. "Knee Volume", "Extremity 16 - 35kg Vol")
const VOL_RE = /\s*\bvol(ume)?\b\.?/i;
function volVariants() {
  const R = S.result; const out = new Set(); if (!R) return out;
  out.base = new Map();   // base rowKey -> Map(scanner index -> vol protocol name)
  const isOne = i => /\bONE\b/i.test(R.preps[i].exp.model || (R.preps[i].exp.meta || {})['System Type'] || '');
  const keys = new Map(R.rows.map(r => [r.ptype + ' | ' + nkeyName(r.name), r]));
  for (const r of R.rows) {
    if (!VOL_RE.test(r.name)) continue;
    const base = r.name.replace(VOL_RE, ' ').replace(/\s+/g, ' ').trim();
    const br = keys.get(r.ptype + ' | ' + nkeyName(base));
    if (!br) continue;
    if (!r.cells.every((c, i) => !c || isOne(i))) continue;
    out.add(r.rowKey);
    r.cells.forEach((c, i) => { if (c && !br.cells[i]) { if (!out.base.has(br.rowKey)) out.base.set(br.rowKey, new Map()); out.base.get(br.rowKey).set(i, c.name); } });
  }
  return out;
}
let VOLS = new Set(); VOLS.base = new Map();
function filteredRows() {
  const R = S.result; if (!R) return [];
  const vol = VOLS;
  $('fVolN').textContent = vol.size ? `(${vol.size})` : '';
  $('fVol').closest('label').hidden = !vol.size;
  const q = S.settings.q.trim().toLowerCase();
  const qn = q.replace(/[^a-z0-9+<>]/g, '');
  return R.rows.filter(r => (!S.settings.ptype || r.ptype === S.settings.ptype) && (!S.settings.region || r.regions.includes(S.settings.region))
    && (!q || r.variants.some(v => v.toLowerCase().includes(q)) || (qn && r.nkey.includes(qn))) && (!S.settings.onlyDiff || (focusOn() ? !['same', 'na'].includes(r.states[S.focus]) || (r.cells[S.focus] && r.cells[S.focus].name !== r.name) : r.anyDiff)) && !(S.settings.hideVol && vol.has(r.rowKey)));
}
const ordinal = n => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
/* Very short summary of how one scanner's protocol differs from the majority (or the reference): for the matrix hover. */
function diffBrief(R, r, i) {
  const me = r.cells[i]; if (!me) return '';
  const others = r.cells.map((c, j) => (c && j !== i ? c : null)).filter(Boolean);
  const ref = R.refIdx >= 0 && R.refIdx !== i ? r.cells[R.refIdx] : null;
  const basis = ref ? R.preps[R.refIdx].exp.label : 'most';
  const nMaj = ref ? ref.series.length : majorityValue(others.map(c => String(c.series.length)));
  if (nMaj !== null && +nMaj !== me.series.length) return `${me.series.length} series (${basis}: ${nMaj})`;
  const peers = ref ? [ref] : others.filter(c => c.series.length === me.series.length);
  const short = v => { v = String(v ?? ''); return v === '' ? '—' : v.length > 28 ? v.slice(0, 27) + '…' : v; };
  const out = [];
  me.series.forEach((s0, si) => {
    const [s, ...ps] = alignRecons([s0, ...peers.map(c => c.series[si])], { pair: reconPairing(), ref: ref ? 1 : -1 }); // recons lined up by content, not order
    const pk = peers.map((c, k) => ({ series: { [si]: ps[k] } }));
    const mine = new Map(s.fields.map(x => [x[0], x])), names = new Set(s.fields.map(x => x[0]));
    pk.forEach(c => (c.series[si] ? c.series[si].fields : []).forEach(x => names.add(x[0])));
    for (const f of names) {
      if (f === 'Recons (n)') continue;
      const slot = /^R\d+ /.exec(f), has = x => !slot || (x && x.fields.some(z => z[0].startsWith(slot[0])));
      if (!has(s)) continue; // recons only compared between scanners that have them
      const pv0 = pk.filter(c => has(c.series[si])).map(c => { const x = c.series[si] && c.series[si].fields.find(y => y[0] === f); return x ? x[1] : ''; });
      if (!pv0.length) continue;
      const mx = mine.get(f), sn = snapVals(f, [mx ? mx[1] : '', ...pv0]), mv = sn[0], pv = sn.slice(1); // within tolerance = the same
      const maj = ref ? pv[0] : majorityValue(pv);
      if (maj === null || mv === maj) continue;
      const px = pk.map(c => c.series[si] && c.series[si].fields.find(y => y[0] === f)).find(x => x && x[1] === maj);
      let a1 = mx && mx[2] ? mx[2] : prettify(f, mv), b1 = px && px[2] ? px[2] : prettify(f, maj);
      const ta = String(a1).split(/\s*(?:\||\/\/)\s*/), tb = String(b1).split(/\s*(?:\||\/\/)\s*/);
      if (ta.length > 1 && ta.length === tb.length) { const d = ta.map((t, k) => t !== tb[k] ? k : -1).filter(k => k >= 0); if (d.length) { a1 = d.map(k => ta[k]).join(', '); b1 = d.map(k => tb[k]).join(', '); } }
      out.push(`${me.series.length > 1 ? 'S' + (si + 1) + ' ' : ''}${f}: ${short(a1)} (${basis}: ${short(b1)})`);
    }
  });
  return out.length ? out.slice(0, 3).join('; ') + (out.length > 3 ? `; +${out.length - 3} more` : '') : '';
}
/* One export loaded: a readable card per protocol instead of a one-column matrix. Uses the same filters and options. */
function aecBrief(v) {
  // resolved AEC string: 'SD 10 | XY On | 50-500 mA | 5 | preset' (one per phase, joined by ' // ')
  return String(v).split(' // ').map(p => { const a = p.replace(/^AEC /, '').split(' | '); return a.length >= 3 ? [a[0], a[2].replace('-', '\u2013')].filter(x => x && !/nan/.test(x)).join(' \u00b7 ') : p; }).join(' / ');
}
function maCell(exp, c, s) {
  const raw = rawParams(exp, c, s), f = s.fields.find(z => z[0] === 'AEC / mA'); const v = f ? (f[2] || f[1]) : '';
  const set = raw.mA || raw['mA Phase1/Phase2/Phase3'] || raw['mA Phase1/Phase2'] || '';
  if (/^fixed /.test(v)) return `<b>${esc(v.replace(/^fixed /, ''))}</b>`;
  if (/^AEC /.test(v) || / \/\/ AEC /.test(v)) return `<b>${esc(set || 'SureExposure')}</b><span class="sub" title="${esc(prettify('AEC / mA', v))}">${esc(aecBrief(v))}</span>`;
  return esc(String(v).replace(/^raw:/, '') || set || '\u2014');
}
function renderSingle(R, rows, bodySort, PTR) {
  const exp = R.preps[0].exp;
  if (bodySort) rows.sort((a, b) => (PTR[a.ptype] ?? 9) - (PTR[b.ptype] ?? 9) || regionRank(a.region) - regionRank(b.region) || String(a.region).localeCompare(String(b.region), 'en-GB') || a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base' }) || a.occ - b.occ);
  else rows.sort((a, b) => a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base' }) || a.occ - b.occ);
  $('countLine').textContent = `Showing ${int(rows.length)} of ${int(R.rows.length)} protocols. Click a protocol for every parameter.`;
  const g = (s, k) => { const f = s.fields.find(z => z[0] === k); return f ? (f[2] || f[1]) : ''; };
  const card = r => {
    const c = r.cells[0]; if (!c) return '';
    const trs = c.series.map(s => {
      const ty = typeName(s.type);
      const ex0 = exp.exams[c.ei], n0 = consoleSeriesNo(ex0, s.si), n1 = consoleSeriesNo(ex0, s.si + 1) - 1; const no = n1 > n0 ? n0 + '\u2013' + n1 : n0; // console series number (each SPR counts)
      if (s.type === 'Scanogram') {
        const sc = ((exp.exams[c.ei] || {}).series || [])[s.si]; const list = (sc && sc.scanogram) || [];
        return list.map((q, k) => `<tr><td class="num">${n0 + k}</td><td>${esc(ty)}</td><td colspan="5">${[q].map(q => `${esc(cv(q['Scano angle']))}\u00b0 (${esc(scanoView(q['Scano angle'], isDecub(c.name)).replace(' (decub)', ', decub'))}): ${esc(cv(q.kV))} kV, ${esc(cv(q.mA))} mA`).join('')}</td><td></td></tr>`).join('') || `<tr><td class="num">${no}</td><td>${esc(ty)}</td><td colspan="5"></td><td></td></tr>`;
      }
      if (s.type === 'ContrastPreset') return `<tr><td class="num">${no}</td><td>Injector</td><td colspan="5">${esc(g(s, 'Name') || '\u2014')}${g(s, 'Flow Rate (mL/s)') ? ` <span class="muted">${esc(g(s, 'Flow Rate (mL/s)'))} mL/s, ${esc(g(s, 'Volume (mL)'))} mL</span>` : ''}</td><td></td></tr>`;
      const n = g(s, 'Recons (n)');
      return `<tr><td class="num">${no}</td><td>${esc(ty)}${s.label ? `<span class="sub">${esc(s.label)}</span>` : ''}</td><td class="num">${esc(g(s, 'kV') || '\u2014')}</td><td>${maCell(exp, c, s)}</td><td>${esc(g(s, 'Collimation') || '\u2014')}</td><td class="num">${esc(g(s, 'Pitch') || '\u2014')}</td><td class="num">${esc(g(s, 'Rotation time (s)') || '\u2014')}</td><td class="num">${esc(n)}</td></tr>`;
    }).join('');
    const hasRecon = c.series.some(s => g(s, 'Recons (n)') !== '');
    return `<article class="pcard" data-k="${esc(r.rowKey)}" tabindex="0" role="button" aria-label="Open ${esc(c.name)}">
      <header><h3>${esc(c.name)}</h3><span class="tag">${esc(r.ptype)}</span>${r.occ > 1 ? `<span class="muted">${ordinal(r.occ)} console entry</span>` : ''}</header>
      <table class="ptab"><colgroup><col class="c-n"><col class="c-s"><col class="c-kv"><col class="c-ma"><col class="c-col"><col class="c-p"><col class="c-r"><col class="c-rc"></colgroup><thead><tr><th class="num">#</th><th>Series</th><th class="num">kV</th><th>mA / SureExposure</th><th>Collimation</th><th class="num">Pitch</th><th class="num">Rotation (s)</th><th class="num">${hasRecon ? 'Recons' : ''}</th></tr></thead><tbody>${trs}</tbody></table></article>`;
  };
  let html = '', last = null, open = false;
  for (const r of rows) {
    const grp = bodySort ? (r.region || r.ptype) : '';
    if (grp !== last) { if (open) html += '</div></section>'; html += `<section class="pgroup">${grp ? `<h3 class="pgh">${esc(grp)}</h3>` : ''}<div class="pcards">`; open = true; last = grp; }
    html += card(r);
  }
  if (open) html += '</div></section>';
  $('matrix').innerHTML = rows.length ? html : `<div class="empty"><strong>No protocols match these filters</strong><span>Clear the search or change the patient type or region.</span></div>`;
}
function renderMatrix() {
  { const rl = refLabel(); $('legendBasis').outerHTML = '<span id="legendBasis" style="display:contents">' + (rl
      ? `<span><i class="sw st-ref">\u25c6</i>Reference (${esc(rl)})</span><span><i class="sw st-same">\u2713</i>Matches reference</span><span><i class="sw st-diff">\u2260</i>Differs</span><span><i class="sw st-missing">\u2715</i>Missing (reference has it)</span><span><i class="sw st-extra">+</i>Not on reference</span><span><i class="sw st-na">\u00b7</i>Not here or on reference (nothing to do)</span>`
      : `<span><i class="sw st-same">\u2713</i>Matches majority</span><span><i class="sw st-diff">\u2260</i>Differs</span><span><i class="sw st-split">?</i>No majority (needs a decision)</span><span><i class="sw st-missing">\u2715</i>Missing (most scanners have it)</span><span><i class="sw st-extra">+</i>On fewer than half</span><span><i class="sw st-na">\u00b7</i>Not here, uncommon (nothing to do)</span>`) + '</span>'; }
  const R = S.result;
  const has = R && R.preps.length;
  if (!has) $('h-matrix').textContent = 'Protocol matrix';
  $('matrixControls').hidden = !has;
  if (!has) {
    $('countLine').textContent = '';
    $('matrix').innerHTML = S.exports.some(x => x.status === 'parsing') ? `<div class="empty"><strong>Parsing exports…</strong><span>Large exports take a second or two each.</span></div>` :
      `<div class="empty"><strong>No exports loaded yet</strong><span>Once loaded, every User protocol (rows) is shown against every scanner (columns).</span>
      <ol><li>On each scanner, run EP Export and copy the export folder off.</li><li>Add the folders above, or one parent folder holding them all.</li><li>Check the scanner names; edit them below if required.</li></ol></div>`;
    return;
  }
  const single = R.preps.length === 1;
  $('h-matrix').textContent = single ? 'Protocols on ' + R.preps[0].exp.label : 'Protocol matrix';
  ['fDiff', 'fSplit', 'fVol'].forEach(id => { $(id).closest('label').hidden = single || (id === 'fSplit' && focusOn()); });
  $('matrixControls').querySelector('.legend').hidden = single;
  const pts = [...new Set(R.rows.map(r => r.ptype))];
  $('fPtype').innerHTML = `<option value="">All</option>` + pts.map(p => `<option ${S.settings.ptype === p ? 'selected' : ''}>${esc(p)}</option>`).join('');
  const PTR = { Adult: 0, Child: 1, Trauma: 2 }, ptOf = g => (String(g).match(/^(Adult|Child|Trauma)/) || [, ''])[1];
  const regs = [...new Set(R.rows.flatMap(r => r.regions))].filter(Boolean).sort((a, b) => (PTR[ptOf(a)] ?? 9) - (PTR[ptOf(b)] ?? 9) || regionRank(a) - regionRank(b) || a.localeCompare(b, 'en-GB'));
  if (S.settings.region && !regs.includes(S.settings.region)) S.settings.region = '';
  $('fRegion').innerHTML = `<option value="">All</option>` + regs.map(p => `<option ${S.settings.region === p ? 'selected' : ''}>${esc(p)}</option>`).join('');
  $('fSearch').value = S.settings.q; $('fDiff').checked = S.settings.onlyDiff; $('fVol').checked = !!S.settings.hideVol; $('fSplit').checked = S.settings.splitVariants !== false;
  const bodySort = (S.settings.mSort || 'body') === 'body'; $('fSort').value = bodySort ? 'body' : 'az';
  const rows = filteredRows().slice();
  if (single) { $('fVol').closest('label').hidden = true; return renderSingle(R, rows, bodySort, PTR); }
  if (bodySort) rows.sort((a, b) => (PTR[a.ptype] ?? 9) - (PTR[b.ptype] ?? 9) || regionRank(a.region) - regionRank(b.region) || String(a.region).localeCompare(String(b.region), 'en-GB') || a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base' }) || a.occ - b.occ);
  let lastGrp = null;
  const grpRow = r => { if (!bodySort) return ''; const g = r.ptype + '|' + r.region; if (g === lastGrp) return ''; lastGrp = g;
    return `<tr class="grp"><th colspan="${1 + vis().length + (focusOn() ? 1 : 0)}">${esc(r.region || r.ptype)}</th></tr>`; };
  $('countLine').textContent = `Showing ${int(rows.length)} of ${int(R.rows.length)} protocols.`;
  const head = vis().map(i => { const p = R.preps[i]; return `<th scope="col">${esc(p.exp.label)}${i === R.refIdx ? ' <span class="refmark" title="Reference scanner">\u25c6</span>' : ''}<span class="ph">${esc(p.exp.phase || '')}</span></th>`; }).join('') + (focusOn() ? '<th scope="col">Scanners with it</th>' : '');
  const withIt = r => focusOn() ? `<td class="muted" style="font-size:.8rem;white-space:nowrap">${r.cells.filter(Boolean).length} of ${R.preps.length}</td>` : '';
  const split = S.settings.splitVariants !== false && !focusOn();
  const cellHtml = (r, i, st) => { const vb = VOLS.base.get(r.rowKey);
    if (focusOn() && i === S.focus && r.cells[i] && r.cells[i].name !== r.name && !(vb && vb.has(i)))
      return `<td title="${esc(R.preps[i].exp.label)}: ${stateTxt(st)}. Spelt \u201c${esc(r.cells[i].name)}\u201d; most scanners spell it \u201c${esc(r.name)}\u201d${st === 'diff' ? esc(' \u2014 ' + diffBrief(R, r, i)) : ''}"><span class="cell st-${st}">${ICON[st]}</span><span class="flag spellflag">\u2691</span></td>`;
    return vb && vb.has(i) ? `<td title="${esc(R.preps[i].exp.label)}: has the volume version \u201c${esc(vb.get(i))}\u201d instead"><span class="cell st-vol">Vol</span></td>`
      : `<td title="${esc(R.preps[i].exp.label)}: ${stateTxt(st)}${r.cells[i] && r.cells[i].name !== r.name ? ' (named \u201c' + esc(r.cells[i].name) + '\u201d)' : ''}${st === 'diff' ? esc(' \u2014 ' + diffBrief(R, r, i)) : ''}"><span class="cell st-${st}">${ICON[st]}</span></td>`; };
  const metaHtml = r => { const meta = [`<span class="tag">${esc(r.ptype)}</span>`];
    if (r.regions.length) meta.push(esc(r.regions.join(' / ')));
    if (r.occ > 1) meta.push(`${ordinal(r.occ)} console entry`); return meta; };
  const body = rows.map(r => grpRow(r) + (() => {
    const sel = S.settings.picks.includes(r.rowKey) ? 'sel' : '';
    if (!split || r.variants.length < 2) {
      const meta = metaHtml(r);
      const fc = focusOn() ? r.cells[S.focus] : null, fl = focusOn() ? esc(R.preps[S.focus].exp.label) : '';
      if (fc && fc.name !== r.name) meta.push(`<div class="spellnote"><span class="flag">\u2691 ${fl} spells it</span> \u201c${charDiff(fc.name, r.name)}\u201d</div>`);
      else if (fc && r.variants.length > 1) meta.push(`<span class="muted" title="${esc(r.variants.join(' | '))}">${fl} uses the most common spelling; other scanners spell it ${r.variants.length - 1} other way${r.variants.length > 2 ? 's' : ''}</span>`);
      else if (r.variants.length > 1) meta.push(`<span class="flag" title="${esc(r.variants.join(' | '))}">\u2691 spelt ${r.variants.length} ways</span>`);
      return `<tr data-k="${esc(r.rowKey)}" class="${sel}" tabindex="0"><td class="proto"><div class="pname">${esc(r.name)}</div><div class="pmeta">${meta.join(' ')}</div></td>${vis().map(i => cellHtml(r, i, r.states[i])).join('')}${withIt(r)}</tr>`;
    }
    // one row per spelling, most common first; scanners without the protocol show on the first row
    const counts = new Map(); r.cells.forEach(c => c && counts.set(c.name, (counts.get(c.name) || 0) + 1));
    const vs = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return vs.map(([v, n], vi) => {
      const meta = vi === 0 ? metaHtml(r) : [];
      meta.push(`<span class="flag">\u2691 spelling ${vi + 1} of ${vs.length}</span> \u00b7 ${n} scanner${n > 1 ? 's' : ''}${vi === 0 && vs[0][1] > (vs[1] ? vs[1][1] : 0) ? ' \u00b7 most common' : ''}`);
      const cells = vis().map(i => {
        const st = r.states[i], c = r.cells[i];
        if (c && c.name === v) return cellHtml(r, i, st);
        if (!c && vi === 0) return cellHtml(r, i, st);
        return '<td class="vblank"></td>';
      }).join('') + (vi === 0 ? withIt(r) : (focusOn() ? '<td class="vblank"></td>' : ''));
      return `<tr data-k="${esc(r.rowKey)}" class="${sel} vrow ${vi === 0 ? 'vfirst' : ''} ${vi === vs.length - 1 ? 'vlast' : ''}" tabindex="0"><td class="proto"><div class="pname">${esc(v)}</div><div class="pmeta">${meta.join(' ')}</div></td>${cells}</tr>`;
    }).join('');
  })()).join('');
  $('matrix').innerHTML = rows.length ? `<div class="matrixbox"><table class="matrix"><thead><tr><th class="proto" scope="col">Protocol</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`
    : `<div class="empty"><strong>No protocols match these filters</strong><span>Clear the search or untick “Only differences”.</span></div>`;
}
$('fPtype').onchange = e => { S.settings.ptype = e.target.value; saveSettings(); renderMatrix(); };
$('fRegion').onchange = e => { S.settings.region = e.target.value; saveSettings(); renderMatrix(); };
let qT; $('fSearch').oninput = e => { clearTimeout(qT); qT = setTimeout(() => { S.settings.q = e.target.value; saveSettings(); renderMatrix(); }, 120); };
$('fDiff').onchange = e => { S.settings.onlyDiff = e.target.checked; saveSettings(); renderMatrix(); };
$('fSort').onchange = e => { S.settings.mSort = e.target.value; saveSettings(); renderMatrix(); };
$('fSplit').onchange = e => { S.settings.splitVariants = e.target.checked; saveSettings(); renderMatrix(); };
$('fVol').onchange = e => { S.settings.hideVol = e.target.checked; saveSettings(); renderMatrix(); };
const goPick = k => { addPick(k); unfold('cmpPanel').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
$('matrix').addEventListener('click', e => { const tr = e.target.closest('[data-k]'); if (tr) goPick(tr.dataset.k); });
$('matrix').addEventListener('keydown', e => { if (e.key === 'Enter' || (e.key === ' ' && e.target.matches('.pcard'))) { const tr = e.target.closest('[data-k]'); if (tr) { e.preventDefault(); goPick(tr.dataset.k); } } });

function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(() => { t.hidden = true; }, 3200); }

/* ---------- manual rules ---------- */
const rulesOn = () => (S.settings.rules || []).filter(ruleValid);
function ruleHits(r) {
  const R = S.result; if (!R) return '';
  let n = 0, sc = 0;
  R.preps.forEach(p => { if (r.scanner && r.scanner.toLowerCase() !== p.exp.label.toLowerCase()) return; let k = 0;
    if (r.on === 'preset') { for (const [, v] of aecPresets(p.exp)) if (ruleMatches(r, (v.group + ' ' + v.name).trim(), v.ptype, p.exp.label)) k++; }
    else for (const q of p.protos) if (ruleMatches(r, q.name, q.ptype, p.exp.label, q.region)) k++;
    n += k; if (k) sc++; });
  return n ? `Matches ${n} ${r.on === 'preset' ? 'preset' : 'protocol'}${n > 1 ? 's' : ''} on ${sc} scanner${sc > 1 ? 's' : ''}` : 'Matches nothing on the loaded scanners';
}
function formRule() {
  const mode = $('rMode').value, v = $('rValue').value.trim().replace(/%$/, '').trim();
  const r = { on: $('rOn').value, match: $('rMatch').value.trim(), ptype: $('rPtype').value, setting: $('rSetting').value, value: mode === 'value' ? v : '', allow: mode === 'allow', scanner: $('rScanner').value, note: $('rNote').value.trim() };
  if (mode === 'tol') r.tol = v === '' ? '' : +v;
  return r;
}
function fillRuleSettings() { const cur = $('rSetting').value; $('rSetting').innerHTML = RULE_SETTINGS[$('rOn').value].map(([k, t]) => `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(t)}</option>`).join(''); }
function rulePreview() {
  const r = formRule(), mode = $('rMode').value; $('rValue').disabled = r.allow;
  $('rValueLab').textContent = mode === 'tol' ? 'Allowed difference (%)' : 'Value or condition';
  $('rValue').placeholder = mode === 'tol' ? 'e.g. 10' : 'e.g. 43, >100, 80-100';
  $('rAdd').disabled = !ruleValid(r);
  $('rPreview').textContent = ruleValid(r) ? ruleText(r) + ' — ' + ruleHits(r) + '.'
    : mode === 'tol' ? 'Enter how far (in %) the setting may differ from most scanners, or from the reference scanner in reference mode, before it is listed.'
    : mode === 'allow' ? '' : 'Enter a value, or a condition such as >100, <=300, 80-100 or 100 or 120.';
}
function renderRules() {
  const rs = S.settings.rules || [];
  $('rulesCount').textContent = rs.length ? `(${rs.length})` : '';
  $('rulesList').innerHTML = rs.map((r, i) => `<li><span>${esc(ruleText(r))}</span><span class="hit">${esc(ruleHits(r))}</span><button class="btn ghost small" type="button" data-i="${i}">Remove</button></li>`).join('');
  const labs = [...new Set(ready().map(x => x.label))].sort((a, b) => a.localeCompare(b, 'en-GB'));
  const cur = $('rScanner').value; $('rScanner').innerHTML = `<option value="">All scanners</option>` + labs.map(l => `<option ${l === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
  if (!$('rSetting').options.length) fillRuleSettings();
  rulePreview();
}
$('rOn').onchange = () => { fillRuleSettings(); rulePreview(); };
['rMatch', 'rValue', 'rNote'].forEach(id => { $(id).oninput = rulePreview; });
['rPtype', 'rSetting', 'rMode', 'rScanner'].forEach(id => { $(id).onchange = rulePreview; });
$('rAdd').onclick = () => { const r = formRule(); if (!ruleValid(r)) return; S.settings.rules = (S.settings.rules || []).concat([r]); ['rMatch', 'rValue', 'rNote'].forEach(id => { $(id).value = ''; }); $('rMode').value = 'value'; $('rPtype').value = ''; $('rScanner').value = ''; changed(); toast('Rule added'); };
$('rulesList').addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (!b) return; S.settings.rules.splice(+b.dataset.i, 1); changed(); });
$('ruleForm').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && !$('rAdd').disabled) $('rAdd').click(); });

function renderAll() {
  compute();
  S.todos = S.result && S.result.preps.length >= 2 ? S.result.preps.map((p, i) => todoVsRef(i, S.result, rulesOn(), S.opts)) : [];
  if (S.settings.excludeChild) S.todos = S.todos.map(t => t.filter(x => x.ptype !== 'Child' && !(x.area === 'iq' && PAED_RE.test((x.name || '') + ' ' + (x.target || ''))))); // paediatric toggled out
  if (!S.settings.includeSureIQ) S.todos = S.todos.map(t => t.filter(x => x.area !== 'iq' && !/: SureIQ$/.test(x.param || ''))); // SureIQ toggled out
  S.seTodos = S.todos; // the SureExposure table lines renamed presets up from these, whether or not the review list shows them
  if (S.settings.excludeSE) S.todos = S.todos.map(t => t.filter(x => x.area !== 'se')); // SureExposure toggled out
  VOLS = volVariants();
  // a scanner that has the volume version doesn't need the plain one: drop that 'Missing protocol' item
  S.todos.forEach((t, i) => { for (let j = t.length - 1; j >= 0; j--) { const x = t[j]; if ((x.kind === 'Missing protocol' && x.rowKey && VOLS.base.has(x.rowKey) && VOLS.base.get(x.rowKey).has(i)) || (x.kind === 'Uncommon protocol' && VOLS.has(x.rowKey))) t.splice(j, 1); } });
  renderExports(); renderSettings(); renderDash(); renderTodo(); renderCompare(); renderSE(); renderIQ(); renderMatrix();
  const anyOk = ready().length > 0;
  if (anyOk && !S._collapsed && !S.exports.some(x => x.status === 'parsing')) { $('exportsPanel').open = false; S._collapsed = true; }
}

/* ---------- boot ---------- */
(async () => {
  setupFolds();
  renderAll();
  const saved = $('savedSet');
  if (saved) {
    try {
      const d = JSON.parse(saved.textContent);
      viewingSaved = true;
      S.settings = { ...DEFAULTS, ...d.settings };
      if (!('reconIq' in S.settings)) S.settings.reconIq = !!S.settings.reconKernel;
      S.exports = d.exports.map(x => ({ ...x, status: 'ok' }));
      $('savedNote').textContent = `Saved comparison, ${new Date(d.savedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}. Changes are not kept unless you save again.`;
      $('savedNote').hidden = false;
      renderAll();
    } catch (e) { toast('This saved comparison could not be read.'); }
  }
  // Exports are never kept in the browser: the app always opens empty. Older versions stored them in IndexedDB,
  // so remove that copy.
  try { indexedDB.deleteDatabase('ct-protocol-compare'); } catch (e) { /* ignore */ }
})();
window.__ctpc = S;
})();

/* ---------- light / dark theme ---------- */
{
  const btn = document.getElementById('themeBtn'), root = document.documentElement, mq = matchMedia('(prefers-color-scheme: dark)');
  const cur = () => root.dataset.theme || (mq.matches ? 'dark' : 'light');
  const label = () => { const d = cur() === 'dark'; btn.textContent = d ? '\u2600 Light mode' : '\u263e Dark mode'; btn.setAttribute('aria-label', d ? 'Switch to light mode' : 'Switch to dark mode'); };
  btn.onclick = () => { const t = cur() === 'dark' ? 'light' : 'dark'; root.dataset.theme = t; try { localStorage.setItem('ct-theme', t); } catch (e) { /* ignore */ } label(); };
  mq.addEventListener('change', label);
  label();
}
