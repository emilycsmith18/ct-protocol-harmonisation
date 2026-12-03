/* Comparison model: protocol matching, comparison fields and per-scanner summaries. */

const PANDAS_NA = new Set(['', '#N/A', '#N/A N/A', '#NA', '-1.#IND', '-1.#QNAN', '-NaN', '-nan', '1.#IND', '1.#QNAN', '<NA>', 'N/A', 'NA', 'NULL', 'NaN', 'None', 'n/a', 'nan', 'null']);
const isNA = v => v == null || PANDAS_NA.has(v);
const cv = v => (isNA(v) ? '' : String(v));      // pandas fillna('')
const fv = v => (isNA(v) ? 'nan' : String(v));   // '{}'.format(NaN)

const NON_DIAG = new Set(['Scanogram', 'SandV', 'SureStart', 'SandS', 'ContrastPreset']);
const EXCL_NAME = /\bQA\b|phantom|calibration|research|service|\btest\b|backup/i;
const TRAUMA_NAME = /trauma|bastion/i;
const SUBTRACTION_NAME = /subtract/i;
const AEC_F = ['SD', 'XY-Modulation', 'Min mA', 'Max mA', 'Slice Thickness (mm)', 'SUREIQ'];
const CORE = ['kV', 'AEC / mA', 'Collimation', 'Pitch', 'Rotation time (s)'];
const SCOUT_EXTRA = { SureStart: ['Mode', 'Intermittent Interval', 'Intermittent Start ROI1', 'Threshold Start ROI1', 'Threshold Start ROI2', 'ROI Mode'],
  ContrastPreset: ['Name', 'Phase', 'Flow Rate (mL/s)', 'Volume (mL)', 'Concentration (mgI/mL)', 'Duration (s)', 'Ratio', 'Formula'] };
/* Optional per-series scan settings, each switched on by its own toggle. Breath-hold and total scan time are deliberately
   never compared: they follow from range, pitch and rotation time. Voice prompts don't change the scan, so they are Tidy-up. Start and
   end positions are usually set per patient, so their toggle is off by default. Scan range (including vHP per-phase range) is
   never compared: it is calculated from start and end. */
const POSITION_F = ['Start Position (mm)', 'End Position (mm)'];
const START_F = 'Scan start (P manual / A auto)';
const VOICE_F = ['Prescan Voice', 'Postscan Voice', 'Voice Timing'];
const SCAN_OPTS = { includeVoice: VOICE_F, includeTiming: ['Start time (s)', 'Wait time (s)', 'Start Time (s)', 'End Time (s)', '# of scan'],
  includeDirection: ['Direction'], includeCFOV: ['CFOV'], includeContrast: ['Contrast Protocol Name'],
  includeCardiac: ['ECG Mode', 'Phase', 'Heart Rate(bpm)', 'Beat', 'Time Resolution(ms)', 'Recon Mode'], includePositions: POSITION_F };
// Cardiac phase is set on each recon; with the cardiac toggle on it is compared per series as the set of phases reconstructed.
const RECON_CARDIAC_F = 'Recon cardiac phase';
const SCAN_OPT_FIELDS = new Set(Object.values(SCAN_OPTS).flat().concat(RECON_CARDIAC_F));
// vHP scans export one pitch per phase (e.g. Standard/Detail) under their own field name; it is their Pitch.
const pitchOf = p => [p.Pitch, p['Pitch Phase1/Phase2/Phase3'], p['Pitch Phase1/Phase2']].find(v => !isNA(v));
const SCANO_POSITION_F = ['Start Position (mm)', 'End Position (mm)']; // SPR range is calculated from start and end: never compared
const isPositionField = f => POSITION_F.some(k => f === k || f.endsWith(' ' + k));
const RECON_CORE = ['Reconstruction', 'Slice Thickness (mm)', 'Slice interval (mm)', 'FC', 'SUREIQ', 'Recon Process', 'OSR', 'Filter', 'SEMAR', 'BHC', 'D-FOV', 'Start Position (mm)', 'End Position (mm)'];
// Recon settings are switched on in groups. Recon type and slice thickness are always kept: they're how recons are matched.
const RECON_ID = ['Reconstruction', 'Slice Thickness (mm)'];
// Kernel = FC. SureIQ / process = the SureIQ preset, recon process and the recon filter (e.g. UE0), which comes from the SureIQ preset.
const RECON_GROUPS = { kernel: ['FC'], iq: ['SUREIQ', 'Recon Process', 'Filter'], artefact: ['SEMAR', 'BHC', 'OSR'], slices: ['Slice interval (mm)'], dfov: ['D-FOV'] };
// Recon start/end positions go with the start / end positions toggle (off by default: usually set per patient). Recon range
// is not compared: it follows from start and end.
const RECON_POSITION_F = ['Start Position (mm)', 'End Position (mm)'];
const reconKeys = o => { const g = o.reconGroups || (o.includeRecon ? Object.keys(RECON_GROUPS) : []); const s = new Set(RECON_ID); g.forEach(k => (RECON_GROUPS[k] || []).forEach(f => s.add(f))); if (o.includePositions) RECON_POSITION_F.forEach(f => s.add(f)); return g.length || o.includePositions ? s : null; };
const SCANO_CORE = ['kV', 'mA'];

function nkeyName(n) { return n.toLowerCase().split(' with ').join('+').replace(/[^a-z0-9+<>]/g, ''); }

function aecStr(r) { return 'SD ' + fv(r[AEC_F[0]]) + ' | XY ' + fv(r[AEC_F[1]]) + ' | ' + fv(r[AEC_F[2]]) + '-' + fv(r[AEC_F[3]]) + ' mA | ' + fv(r[AEC_F[4]]) + ' | ' + fv(r[AEC_F[5]]); }

/* SureExposure lookup for one export: (ptype|label) -> record, last wins. */
function seLookup(exp) {
  const m = new Map();
  for (const r of exp.sure.se) if (r.tree === 'User') m.set(r.ptype + '|' + cv(r.group) + ' ' + cv(r.Name), r);
  return m;
}

/* Per-phase values ('All Angio / ECG TAVI'). The export puts spaces round the phase separator, so a slash inside a
   SureExposure preset name ('All Large Pt/Chest', 'All Colon/KUB') is not a phase break. Unspaced numbers ('150/200') still split. */
const phaseParts = v => { const s = String(v || '').trim(); if (!s) return [];
  return (/\s\/\s/.test(s) ? s.split(/\s+\/\s+/) : /^[\d.*\s/]+$/.test(s) ? s.split('/') : [s]).map(t => t.trim()).filter(Boolean); };
function resolveMA(params, ptype, lookup) {
  const ma = isNA(params.mA) ? '' : params.mA;
  const ph3 = params['mA Phase1/Phase2/Phase3'];
  const ph = !isNA(ph3) ? ph3 : params['mA Phase1/Phase2'];
  if (!ma && !isNA(ph)) return phaseParts(ph).map(x => resolveMA({ ...params, mA: x }, ptype, lookup)).join(' // ');
  if (ma === '' || ma === '***' || ma === 'P ***') return 'raw:' + ma;
  if (/^[\d.]+$/.test(ma)) return 'fixed ' + ma + ' mA';
  if (ma.endsWith('Manual')) return 'AEC ' + aecStr(params);
  const r = lookup.get((ptype === 'Child' ? 'Child' : 'Adult') + '|' + ma);
  return r ? 'AEC ' + aecStr(r) : ma + ' (unresolved)';
}

// View named by patient anatomy. In decubitus (patient on their side) the 0 deg tube gives a lateral and 90/270 an AP/PA.
const isDecub = name => /decub/i.test(name || '');
function scanoView(angle, decub) {
  const a = parseFloat(angle);
  if (a === 0) return decub ? 'Lateral (decub)' : 'AP';
  if (a === 180) return decub ? 'Lateral (decub)' : 'PA';
  if (a === 90 || a === 270) return decub ? 'AP/PA (decub)' : 'Lateral'; // 90 and 270 are the same view
  return 'Angle ' + cv(angle);
}

/* Build the per-export protocol list under the given options. */
function buildProtocols(exp, o) {
  const lookup = seLookup(exp);
  const protos = [], excluded = [];
  const RK = reconKeys(o);
  const occ = new Map();
  exp.exams.forEach((e, ei) => {
    if (e.tree !== 'User') return;
    const ptype = e.ptype || '';
    if (o.excludeChild && ptype === 'Child') { excluded.push({ ptype, name: e.name, region: e.region || '', why: 'Paediatric' }); return; }
    if (o.excludeTrauma && (ptype === 'Trauma' || TRAUMA_NAME.test(e.name))) { excluded.push({ ptype, name: e.name, region: e.region || '', why: 'Trauma' }); return; }
    if (o.excludeSubtraction && SUBTRACTION_NAME.test(e.name)) { excluded.push({ ptype, name: e.name, region: e.region || '', why: 'Subtraction' }); return; }
    if (o.excludeNonClinical && EXCL_NAME.test(e.name)) { excluded.push({ ptype, name: e.name, region: e.region || '', why: 'QA / non-clinical' }); return; }
    const series = [];
    let nDiag = 0;
    e.series.forEach((s, si) => {
      const type = s.type.replace(/^GG_/, '');
      const scout = NON_DIAG.has(type);
      if (scout && !(type === 'Scanogram' ? o.includeScouts : type === 'SandV' ? (o.includeSandV ?? o.includeScouts) : type === 'ContrastPreset' ? !!o.includeContrast : (o.includeBolus ?? o.includeScouts))) return;
      if (!scout) nDiag++;
      const f = [['type', type]];
      const add = (name, v) => f.push([name, cv(v)]);
      if (type === 'Scanogram') {
        // Scout-for-scout in scan order (SPR 1 with SPR 1...). The tube angle is compared as the view, so 90 and 270 deg
        // (both lateral) count as the same; the angle as set is what is shown.
        s.scanogram.forEach((r, k) => {
          const p = 'SPR ' + (k + 1) + ' ';
          f.push([p + 'Tube angle', scanoView(r['Scano angle'], isDecub(e.name)), cv(r['Scano angle']) ? cv(r['Scano angle']) + '\u00b0' : '']);
          for (const q of SCANO_CORE) add(p + q, r[q]);
          if (o.includeDirection) add(p + 'Direction', r.Direction);
          if (o.includePositions) for (const q of SCANO_POSITION_F) add(p + q, r[q]);
          if (o.includeVoice) for (const q of VOICE_F) if (q in r) add(p + q, r[q]);
        });
      } else if (type === 'ContrastPreset') {
        for (const k of SCOUT_EXTRA.ContrastPreset) add(k, s.params[k]);
      } else {
        add('kV', s.params.kV);
        add('AEC / mA', resolveMA(s.params, ptype, lookup));
        add('Collimation', s.params.Collimation);
        add('Pitch', pitchOf(s.params));
        add('Rotation time (s)', s.params['Rotation time (s)']);
        if (SCOUT_EXTRA[type]) for (const k of SCOUT_EXTRA[type]) add(k, s.params[k]);
        for (const [opt, keys] of Object.entries(SCAN_OPTS)) if (o[opt]) for (const k of keys) if (k in s.params) add(k, s.params[k]);
        // Scan start: the export's Start field, P (manual button press) or A (automatic). Tidy-up.
        if (o.includeStart && 'Start' in s.params) add(START_F, s.params.Start);
        if ((o.reconGroups || []).includes('slices') && !NON_DIAG.has(type)) add('Reformats (MultiView)', mvText(s.multiview));
        if (o.includeCardiac && s.recons.some(r => 'Cardiac Phase' in r)) add(RECON_CARDIAC_F, [...new Set(s.recons.map(r => cv(r['Cardiac Phase'])).filter(v => v && v !== '***'))].sort().join(' / ') || '***');
      }
      let reconsOut = null;
      if (RK && type !== 'Scanogram') {
        // Reconstructions are matched by content, not console order: normalise, then sort by settings.
        const recs = s.recons.map(r => {
          const rf = [];
          for (const k of RECON_CORE) if (k in r && RK.has(k)) rf.push(k === 'SUREIQ' ? iqField(exp, r[k]) : [k === 'Reconstruction' ? 'Recon type' : k, k === 'Reconstruction' ? cv(r[k]).replace(/\d+$/, '') : cv(r[k])]);
          return { fields: rf, desc: JSON.stringify(rf.filter(x => x[1] !== '').map(x => [x[0], x[1]])), name: cv(r.Reconstruction), match: { FC: cv(r.FC), SUREIQ: iqField(exp, r.SUREIQ)[1], 'Recon Process': cv(r['Recon Process']) } };
        }).map(r => { const m = new Map(r.fields); r.sortKey = JSON.stringify(['Recon type', 'Slice Thickness (mm)', 'FC', 'SUREIQ', 'Recon Process', 'SEMAR'].map(k => m.get(k) || '')) + r.desc; return r; })
          .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0)); // line up by what the recon is, not console order
        reconsOut = recs;
        add('Recons (n)', String(recs.length));
        recs.forEach((r, ri) => r.fields.forEach(([k, ...v]) => f.push(['R' + (ri + 1) + ' ' + k, ...v])));
      }
      series.push({ si, type, rawType: s.type, label: s.label, fields: f, recons: reconsOut });
    });
    if (nDiag === 0) { excluded.push({ ptype, name: e.name, region: e.region || '', why: 'No diagnostic series' }); return; }
    const nk = ptype + ' | ' + nkeyName(e.name);
    const n = (occ.get(nk) || 0) + 1; occ.set(nk, n);
    const sig = JSON.stringify(series.map(s => s.fields.filter(x => x[1] !== '').map(x => [x[0], x[1]])));
    protos.push({ ei, ptype, name: e.name, region: e.region || '', key: ptype + ' | ' + e.name, nkey: nk, occ: n, rowKey: nk + '#' + n, series, sig });
  });
  return { protos, excluded };
}

/* MultiView reformats on a series, as one comparable value. Export columns: name, then thickness and interval for Axial,
   Coronal and Sagittal ('***' = plane off), then Rendering Average / MIP / MinIP. Only the planes and their thickness / interval
   are compared: rendering (MIP / MinIP), order and MultiView numbering are ignored. Identical MultiViews are counted, not
   merged: each is made from a different volume (e.g. soft tissue and bone), which the export does not name, so two identical
   MultiViews are not the same as one. Planes sharing a thickness / interval are written together ('Axial + Coronal 2.0/2.0 mm'). */
function mvOne(v) {
  const mm = x => cv(x).replace(/\s*mm$/, '');
  const p = [['Axial', 1], ['Coronal', 3], ['Sagittal', 5]].filter(([, i]) => cv(v[i]) && cv(v[i]) !== '***').map(([n, i]) => [n, `${mm(v[i])}/${mm(v[i + 1])} mm`]);
  const by = new Map(); p.forEach(([n, t]) => { if (!by.has(t)) by.set(t, []); by.get(t).push(n); });
  return [...by].map(([t, ns]) => ns.join(' + ') + ' ' + t).join(', ');
}
function mvText(rows) {
  const n = new Map(); (rows || []).map(mvOne).filter(Boolean).forEach(r => n.set(r, (n.get(r) || 0) + 1));
  const out = [...n.keys()].sort().map(r => (n.get(r) > 1 ? n.get(r) + ' × ' : '') + r);
  return out.length ? out.join('; ') : 'None';
}
/* What to do about a MultiView difference, from the two values mvText gives: which MultiViews to change, add or remove. */
function mvList(v) { return v === 'None' || !v ? [] : v.split('; ').flatMap(t => { const m = t.match(/^(\d+) × (.*)$/); return m ? Array(+m[1]).fill(m[2]) : [t]; }); }
function mvChange(mine, target) {
  const a = mvList(mine), b = mvList(target);
  const onlyA = [...a], onlyB = [];
  b.forEach(t => { const i = onlyA.indexOf(t); if (i >= 0) onlyA.splice(i, 1); else onlyB.push(t); });
  const out = [], k = Math.min(onlyA.length, onlyB.length);
  for (let i = 0; i < k; i++) out.push(`change a MultiView from ${onlyA[i]} to ${onlyB[i]}`);
  onlyB.slice(k).forEach(t => out.push('add a MultiView: ' + t));
  onlyA.slice(k).forEach(t => out.push('remove the MultiView ' + t));
  return out.length ? out.join('; ').replace(/^./, c => c.toUpperCase()) : '';
}
const mvKinds = items => { items.forEach(x => { if (x.param === 'Reformats (MultiView)' && x.kind !== 'Needs a decision' && x.target !== '') { const c = mvChange(x.mine, x.target); if (c) x.kind = c; } }); return items; };
/* A recon's SureIQ is compared by what the preset does, not what it's called: scanners name the same preset differently
   (e.g. 'AiCE Body' vs 'Body Volume AiCE'). Field = ['SUREIQ', settings key, name shown]. Names are handled in the SureIQ section. */
const IQ_SET = ['FC', 'Recon Process', 'Boost3D', 'OSR', 'Filter', 'BHC'];
function iqField(exp, raw) {
  const name = cv(raw);
  if (!name || name === '***') return ['SUREIQ', name];
  const p = normPresets(exp, 'iq').get(pkey(name));
  return ['SUREIQ', p ? 'IQ{' + IQ_SET.map(k => cv(p.rec[k])).join('/') + '}' : name, name];
}
/* Field-level diff of two protocols: null if series count differs, else list of {si, field} that differ. */
function diffProtos(a, b) {
  if (a.series.length !== b.series.length) return null;
  const out = [];
  a.series.forEach((sa, i) => {
    const sb = b.series[i];
    const ma = new Map(sa.fields), mb = new Map(sb.fields);
    const names = new Set([...ma.keys(), ...mb.keys()]);
    for (const k of names) if ((ma.get(k) || '') !== (mb.get(k) || '')) out.push({ i, field: k });
  });
  return out;
}

/* AEC preset settings for an export (User tree), keep-first per (ptype,label) as drop_duplicates. */
function aecPresets(exp) {
  const m = new Map();
  for (const r of exp.sure.se) {
    if (r.tree !== 'User') continue;
    const k = r.ptype + ' | ' + cv(r.group) + ' ' + cv(r.Name);
    if (!m.has(k)) m.set(k, { ptype: r.ptype, group: cv(r.group), name: cv(r.Name), setting: AEC_F.map(f => cv(r[f])).join(' | '), rec: r });
  }
  return m;
}

/* Main comparison. exps: [{id, label, phase, ...parsed}], ref: export id or 'majority'. */
/* Body-part order used by the EP export: Head, Neck, Chest, Abdomen, Pelvis, Leg, Other, then anything else. */
const REGION_RANK = ['head', 'neck', 'chest', 'abdomen', 'pelvis', 'arm', 'leg', 'other'];
function regionRank(region) { const s = String(region || '').toLowerCase().replace(/^(adult|child|trauma)\s+/, '').trim(); const i = REGION_RANK.indexOf(s); return i < 0 ? REGION_RANK.length : i; }
function compareAll(exps, o, ref, noPairwise) {
  const preps = exps.map(e => ({ exp: e, ...buildProtocols(e, o), aec: aecPresets(e) }));
  const N = preps.length;
  const rowsMap = new Map();
  preps.forEach((p, ci) => {
    for (const pr of p.protos) {
      let r = rowsMap.get(pr.rowKey);
      if (!r) { r = { rowKey: pr.rowKey, nkey: pr.nkey, occ: pr.occ, ptype: pr.ptype, cells: new Array(N).fill(null) }; rowsMap.set(pr.rowKey, r); }
      r.cells[ci] = pr;
    }
  });
  const refIdx = ref === 'majority' ? -1 : preps.findIndex(p => p.exp.id === ref);
  const rows = [...rowsMap.values()];
  for (const r of rows) {
    const present = r.cells.filter(Boolean);
    const names = new Map();
    present.forEach(c => names.set(c.name, (names.get(c.name) || 0) + 1));
    r.variants = [...names.keys()];
    r.name = refIdx >= 0 && r.cells[refIdx] ? r.cells[refIdx].name : [...names.entries()].sort((a, b) => b[1] - a[1])[0][0];
    r.regions = [...new Set(present.map(c => c.region))];
    r.region = majorityValue(present.map(c => c.region || '')) || present[0].region || '';
    r.nPresent = present.length;
    r.states = new Array(N).fill('na');
    // Provisional: 'diff' = to be compared; settled below from what the review lists would contain.
    if (refIdx >= 0) {
      const rc = r.cells[refIdx];
      r.cells.forEach((c, i) => {
        if (i === refIdx) r.states[i] = c ? 'ref' : 'na';
        else if (!rc) r.states[i] = c ? 'extra' : 'na';
        else r.states[i] = !c ? 'missing' : 'diff';
      });
    } else {
      const common = present.length * 2 >= N;
      r.cells.forEach((c, i) => { r.states[i] = !common ? (c ? 'extra' : 'na') : !c ? 'missing' : 'diff'; });
    }
  }
  // Matrix states and agreement figures come from the review-list comparison itself, so they only count what can be listed.
  // A protocol differs when its review list would have something on it (names, missing / uncommon protocols aside; manual
  // rules are not applied). Majority: against all scanners; reference: against the reference counted twice (as todoVsRef);
  // pairwise: each pair of scanners compared on their own, both ways.
  const sub = (idxs, pair) => ({ preps: idxs.map(i => preps[i]), opts: o, refIdx: -1, pair: pair ? { rows: new Map(rows.map(r => [r.rowKey, r.cells])), refIdx } : null,
    rows: rows.map(r => ({ ...r, cells: idxs.map(i => r.cells[i]), states: idxs.map(i => (r.cells[i] ? 'diff' : 'na')) })) });
  const settle = (r, i, kinds) => { if (r.states[i] === 'diff') r.states[i] = !kinds ? 'same' : kinds.every(k => k === 'Needs a decision') ? 'split' : 'diff'; };
  if (refIdx >= 0) {
    for (let i = 0; i < N; i++) if (i !== refIdx) { const d = rowDiffs(sub([i, refIdx, refIdx]), 0); for (const r of rows) settle(r, i, d.get(r.rowKey)); }
  } else {
    const R0 = { preps, rows, opts: o, refIdx: -1 };
    const ds = preps.map((_, i) => rowDiffs(R0, i));
    for (const r of rows) for (let i = 0; i < N; i++) settle(r, i, ds[i].get(r.rowKey));
  }
  for (const r of rows) r.anyDiff = r.states.some(s => s === 'diff' || s === 'split' || s === 'missing' || s === 'extra') || r.variants.length > 1;
  const ptOrder = { Adult: 0, Child: 1, Trauma: 2 };
  rows.sort((a, b) => (ptOrder[a.ptype] ?? 9) - (ptOrder[b.ptype] ?? 9) || a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base' }) || a.occ - b.occ);

  // pairwise scanner-to-scanner identical acquisition (first occurrence only)
  let pairN = 0, pairSame = 0, pairStruct = 0;
  if (!noPairwise) for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
    const S2 = sub([i, j], true), di = rowDiffs(S2, 0), dj = rowDiffs(S2, 1);
    for (const r of rows) {
      const a = r.cells[i], b = r.cells[j];
      if (r.occ !== 1 || !a || !b) continue;
      pairN++;
      if (a.series.length === b.series.length) pairStruct++;
      if (!di.has(r.rowKey) && !dj.has(r.rowKey)) pairSame++;
    }
  }
  // pairwise AEC presets
  let aecN = 0, aecSame = 0;
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
    for (const [k, v] of preps[i].aec) { const w = preps[j].aec.get(k); if (w) { aecN++; if (w.setting === v.setting) aecSame++; } }
  }

  // per-export summary vs reference
  const exactCount = new Map();
  preps.forEach(p => new Set(p.protos.map(x => x.key)).forEach(k => exactCount.set(k, (exactCount.get(k) || 0) + 1)));
  const refExact = refIdx >= 0 ? new Set(preps[refIdx].protos.map(x => x.key)) : new Set([...exactCount].filter(([, c]) => c * 2 >= N).map(([k]) => k));
  const aecRef = new Map();
  if (refIdx >= 0) for (const [k, v] of preps[refIdx].aec) aecRef.set(k, v.setting);
  else {
    const all = new Map();
    preps.forEach(p => { for (const [k, v] of p.aec) { if (!all.has(k)) all.set(k, new Map()); const g = all.get(k); g.set(v.setting, (g.get(v.setting) || 0) + 1); } });
    for (const [k, g] of all) {
      const tot = [...g.values()].reduce((a, b) => a + b, 0);
      if (tot * 2 < N) continue;
      const s = [...g.entries()].sort((a, b) => b[1] - a[1]);
      if (s.length === 1 || s[0][1] > s[1][1]) aecRef.set(k, s[0][0]);
    }
  }
  const summary = preps.map((p, ci) => {
    const keys = new Set(p.protos.map(x => x.key));
    const nkeys = new Set(p.protos.map(x => x.nkey));
    let shared = 0, same = 0, missing = 0, extra = 0, diff = 0;
    for (const r of rows) {
      const st = r.states[ci];
      if (st === 'missing') missing++;
      else if (st === 'extra') extra++;
      if (r.occ === 1 && (st === 'same' || st === 'diff')) { shared++; if (st === 'same') same++; }
      if (st === 'diff' || st === 'split') diff++;
    }
    let aShared = 0, aSame = 0; const aecDiffs = [];
    for (const [k, v] of p.aec) { if (!aecRef.has(k)) continue; aShared++; if (aecRef.get(k) === v.setting) aSame++; else aecDiffs.push(k); }
    return {
      id: p.exp.id, isRef: ci === refIdx, protocols: nkeys.size, excluded: p.excluded.length,
      pctNames: keys.size ? (100 * [...keys].filter(k => refExact.has(k)).length / keys.size) : null,
      shared, same, pctSame: shared ? 100 * same / shared : null, missing, extra, diff,
      aecShared: aShared, aecSame: aSame, aecDiffs,
    };
  });
  return { preps, rows, summary, pairwise: { n: pairN, same: pairSame, pct: pairN ? 100 * pairSame / pairN : null, structPct: pairN ? 100 * pairStruct / pairN : null },
    aecPairwise: { n: aecN, same: aecSame, pct: aecN ? 100 * aecSame / aecN : null }, refIdx, opts: o };
}


/* ---- v2: majority helpers and per-scanner to-do list (does not change the maths above) ---- */
/* Settings where a small difference is not a difference: time resolution within 1 ms, wait time within 1 s. */
const TOL_F = { 'Time Resolution(ms)': 1, 'Wait time (s)': 1 };
/* Values of field f with those within its tolerance of each other replaced by one of them (the most common, so the target
   shown is a value a scanner actually has). Values are grouped around the most common first, so a chain of small steps
   (1.0, 1.8, 2.6) doesn't all become one. Other fields, and values that aren't a plain number, are returned unchanged;
   undefined entries stay undefined. */
function snapVals(f, values) {
  const tol = TOL_F[f]; if (tol === undefined) return values;
  const num = v => (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? +v : null);
  const cnt = new Map(); values.forEach(v => { if (num(v) !== null) cnt.set(v, (cnt.get(v) || 0) + 1); });
  const order = [...cnt.keys()].sort((a, b) => cnt.get(b) - cnt.get(a) || num(a) - num(b));
  const anchors = [], to = new Map();
  for (const v of order) { const a = anchors.find(x => Math.abs(num(x) - num(v)) <= tol + 1e-9); if (a !== undefined) to.set(v, a); else { anchors.push(v); to.set(v, v); } }
  return values.map(v => (to.has(v) ? to.get(v) : v));
}
/* The series number the scanner console shows for exam series examSi: the console numbers every SPR (scout) as its own
   series, and counts series the comparison leaves out (e.g. SPRs and monitoring scans when those toggles are off). */
function consoleSeriesNo(exam, examSi) {
  let n = 1; ((exam && exam.series) || []).slice(0, examSi).forEach(s => { n += s.type === 'Scanogram' ? Math.max(1, (s.scanogram || []).length) : 1; });
  return n;
}
function majorityValue(values) {
  const m = new Map();
  values.forEach(v => m.set(v, (m.get(v) || 0) + 1));
  const s = [...m.entries()].sort((a, b) => b[1] - a[1]);
  if (!s.length) return null;
  return s.length === 1 || s[0][1] > s[1][1] ? s[0][0] : null;
}
const URGENT_RE = /(^|\s)(kV|mA)$|AEC \/ mA|Collimation|Pitch|Rotation time|SUREIQ|^SD$|XY-Modulation|Min mA|Max mA|Slice Thickness \(mm\)$/;
/* Priority (set 28 Oct): Urgent = kV / mA / AEC on a helical scan (incl. the AEC settings in SureExposure presets);
   Important = other dose-related settings; Tidy-up = everything else. */
const isHelical = t => /Helical|vHP/.test(t || '');
function tierFor(f, type) {
  if (type === 'Scanogram' || isPositionField(f) || VOICE_F.includes(f)) return 'tidy';
  if (/(^|\s)kV$/.test(f) || f === 'AEC / mA' || f === 'mA / AEC preset') return isHelical(type) ? 'urgent' : 'important';
  if (f === 'Collimation' || f === 'Pitch' || f === 'Rotation time (s)' || f === 'type' || SCAN_OPT_FIELDS.has(f)) return NON_DIAG.has(type) ? 'tidy' : 'important';
  return 'tidy';
}
function seTier(f) { return ['SD', 'XY-Modulation', 'Min mA', 'Max mA'].includes(f) ? 'urgent' : 'important'; }
function fieldTier(f) {
  const base = f.replace(/^R\d+ /, '').replace(/^SPR \d+ /, '');
  if (/^R\d+ /.test(f) && base === 'SUREIQ') return 'urgent';
  if (/^R\d+ /.test(f) && base === 'Slice Thickness (mm)') return 'important';
  if (URGENT_RE.test(f) && !/^R\d+ /.test(f)) return 'urgent';
  return 'important';
}
const TIER_ORDER = { urgent: 0, important: 1, tidy: 2 };

const IQ_F = ['FC', 'Recon Process', 'Boost3D', 'OSR', 'Filter', 'BHC', 'WW1/WL1', 'WW2/WL2', 'WW3/WL3'];
const _iqCache = new WeakMap();
function iqPresets(exp) {
  if (_iqCache.has(exp)) return _iqCache.get(exp);
  const m = new Map();
  for (const r of (exp.sure && exp.sure.iq) || []) { if (r.tree !== 'User') continue; const k = cv(r.group) + ' | ' + cv(r.Selection); if (!m.has(k)) m.set(k, r); }
  _iqCache.set(exp, m); return m;
}
// Preset names matched ignoring case, spaces and punctuation (like protocol names), so spelling variants still pair up.
const pkey = t => String(t || '').toLowerCase().replace(/[^a-z0-9+<>]/g, '');
const _nCache = new WeakMap();
function normPresets(exp, kind) {
  let c = _nCache.get(exp); if (!c) { c = {}; _nCache.set(exp, c); }
  if (c[kind]) return c[kind];
  const m = new Map();
  if (kind === 'se') { for (const [, v] of aecPresets(exp)) { const k = v.ptype + '|' + pkey(v.group + ' ' + v.name); if (!m.has(k)) m.set(k, { label: `${v.group} ${v.name}`.trim(), ptype: v.ptype, rec: v.rec }); } }
  else { for (const [, r] of iqPresets(exp)) { const k = pkey(cv(r.group) + ' ' + cv(r.Selection)); if (!m.has(k)) m.set(k, { label: `${cv(r.group)} \u00b7 ${cv(r.Selection)}`, ptype: '', rec: r }); } }
  c[kind] = m; return m;
}
function presetNameItem(items, area, v, peers, labelOf, seriesType) {
  const names = peers.map(([x]) => x.label);
  if (names.every(n => n === v.label)) return;
  const maj = majorityValue(names);
  const base = { area, ptype: v.ptype, name: v.label, occ: 1, rowKey: null, tier: 'tidy', series: '', seriesType, param: 'Preset name', mine: v.label };
  if (maj === null) {
    const g = new Map(); peers.forEach(([x, i]) => { if (!g.has(x.label)) g.set(x.label, []); g.get(x.label).push(labelOf(i)); });
    items.push({ ...base, kind: 'Needs a decision', target: '', options: [...g.entries()].map(([value, scanners]) => ({ value, scanners })) });
  } else if (maj !== v.label) items.push({ ...base, kind: 'Spelling differs', target: maj });
}
// Reconstruction settings that change the image; the only ones listed on to-do lists.
const RECON_SIG = ['FC', 'SUREIQ', 'Recon Process', 'SEMAR'];
const RECON_LISTED = RECON_SIG.concat('Filter', 'BHC', 'OSR', 'Slice interval (mm)', 'D-FOV', ...RECON_POSITION_F); // each only present when its toggle is on
/* Which protocols use each SureExposure preset on one scanner: every User protocol, whatever is being compared.
   Map 'Adult|<preset key>' -> Set of protocol names. */
const _seUse = new WeakMap();
function seUsage(prep) {
  const exp = prep.exp || prep;
  if (_seUse.has(exp)) return _seUse.get(exp);
  const used = new Map();
  for (const ex of exp.exams) {
    if (ex.tree !== 'User') continue;
    const pt = ex.ptype === 'Child' ? 'Child' : 'Adult';
    for (const sr of ex.series) {
      const q = sr.params || {};
      const raw = cv(q.mA) || cv(q['mA Phase1/Phase2/Phase3']) || cv(q['mA Phase1/Phase2']);
      phaseParts(raw).forEach(t => { const k = pt + '|' + pkey(t); if (!used.has(k)) used.set(k, new Set()); used.get(k).add(ex.name); });
    }
  }
  _seUse.set(exp, used);
  return used;
}
/* ---------- Manual rules: typed by the user, override the majority on the review lists (agreement figures unchanged). ----------
   rule = { on: 'preset' | 'series' | 'scout', match: 'name, alternative', ptype: '' | 'Adult' | 'Child', setting, value, allow: bool,
            tol: number | undefined, scanner: '' | label, note }
   value: an exact value, or a condition: >x, >=x, <x, <=x, x-y / x to y (inclusive range), or alternatives joined by "or" / ",".
   tol: allowed % difference from the comparison target (majority or reference); differences within it leave the review list. */
const RULE_SETTINGS = {
  preset: [['SD', 'SD'], ['XY-Modulation', 'XY-Modulation'], ['Min mA', 'Min mA'], ['Max mA', 'Max mA'], ['Slice Thickness (mm)', 'Slice thickness (mm)'], ['SUREIQ', 'SureIQ target']],
  series: [['kV', 'kV'], ['mA', 'mA / SureExposure preset'], ['Collimation', 'Collimation'], ['Pitch', 'Pitch'], ['Rotation time (s)', 'Rotation time (s)']],
  scout: [['mA', 'mA (every SPR)'], ['kV', 'kV (every SPR)']] };
const RULE_ON = { preset: 'SureExposure presets', series: 'Protocol series', scout: 'Protocol SPRs' };
const NUM = '(-?\\d+(?:\\.\\d+)?|-?\\.\\d+)';
const numOf = v => { const m = String(v ?? '').trim().match(new RegExp('^' + NUM + '\\s*[a-zA-Z%]*$')); return m ? parseFloat(m[1]) : null; };
/* A rule value -> list of tests (any one passing satisfies the rule), or null if it can't be read. */
function ruleConds(value) {
  const terms = String(value ?? '').split(/\s*(?:,|\bor\b|\|)\s*/i).map(t => t.trim()).filter(Boolean);
  if (!terms.length) return null;
  const conds = terms.map(t => {
    t = t.replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/\s+/g, ' ');
    let m = t.match(new RegExp('^(>=|<=|>|<|=)\\s*' + NUM + '$'));
    if (m) { const op = m[1], y = parseFloat(m[2]); return { op, y, f: x => x !== null && (op === '>' ? x > y + 1e-9 : op === '<' ? x < y - 1e-9 : op === '>=' ? x >= y - 1e-9 : op === '<=' ? x <= y + 1e-9 : Math.abs(x - y) < 1e-6) }; }
    m = t.match(new RegExp('^(?:between )?' + NUM + ' ?(?:-|–|to|and) ?' + NUM + '$', 'i'));
    if (m) { const lo = Math.min(+m[1], +m[2]), hi = Math.max(+m[1], +m[2]); return { op: 'range', lo, hi, f: x => x !== null && x >= lo - 1e-9 && x <= hi + 1e-9 }; }
    return /^[<>=]/.test(t) ? null : { op: 'eq', v: t };
  });
  return conds.every(Boolean) ? conds : null;
}
const tolOK = t => t !== '' && t !== null && t !== undefined && isFinite(+t) && +t >= 0;
const ruleValid = r => r && RULE_SETTINGS[r.on] && RULE_SETTINGS[r.on].some(([k]) => k === r.setting) && (r.allow || (r.tol != null && r.tol !== '' ? tolOK(r.tol) : !!ruleConds(r.value)));
const isTol = r => !r.allow && r.tol != null && r.tol !== '' && tolOK(r.tol);
/* How a rule's required value reads, e.g. "≥ 100", "80–100", "100 or 120". */
const ruleTarget = r => (ruleConds(r.value) || []).map(c => c.op === 'eq' ? c.v : c.op === 'range' ? c.lo + '–' + c.hi : (c.op === '>=' ? '≥' : c.op === '<=' ? '≤' : c.op === '=' ? '' : c.op + ' ') + (c.op === '>=' || c.op === '<=' ? ' ' : '') + c.y).join(' or ');
/* Does a value meet a rule's required value? Numeric conditions need a number (units such as "mm" are ignored). */
const ruleMeets = (r, v) => (ruleConds(r.value) || []).some(c => c.op === 'eq' ? ruleEq(v, c.v) : c.f(numOf(v)));
/* Are two listed values (e.g. "fixed 210 mA" and "fixed 200 mA") the same apart from one number within pct % of the target? */
function withinPct(mine, target, pct) {
  const re = new RegExp(NUM), a = String(mine ?? '').trim(), b = String(target ?? '').trim();
  const ma = a.match(re), mb = b.match(re); if (!ma || !mb) return false;
  if (a.replace(re, '#').toLowerCase() !== b.replace(re, '#').toLowerCase() || re.test(a.replace(re, '#'))) return false;
  const x = parseFloat(ma[1]), y = parseFloat(mb[1]);
  return y === 0 ? x === 0 : Math.abs(x - y) / Math.abs(y) <= +pct / 100 + 1e-9;
}
const ruleSetName = r => (RULE_SETTINGS[r.on].find(([k]) => k === r.setting) || [, r.setting])[1].replace(/ \(every (scout|SPR)\)$/, '');
const ruleTerms = r => String(r.match || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
function ruleMatches(r, name, ptype, label, region) {
  if (r.scanner && String(r.scanner).toLowerCase() !== String(label || '').toLowerCase()) return false;
  if (r.ptype && r.ptype !== (ptype === 'Child' ? 'Child' : 'Adult')) return false;
  const n = String(name || '').toLowerCase(), g = String(region || '').toLowerCase(), t = ruleTerms(r);
  return !t.length || t.some(x => n.includes(x) || (g && g.includes(x)));
}
function ruleText(r) {
  const what = RULE_ON[r.on] + (ruleTerms(r).length ? ' matching ' + String(r.match).split(',').map(t => t.trim()).filter(Boolean).map(t => '“' + t + '”').join(' or ') : ' (all)') + (r.ptype ? ' · ' + r.ptype : '') + (r.scanner ? ' · ' + r.scanner + ' only' : '');
  return what + ': ' + (r.allow ? 'any ' + ruleSetName(r) + ' allowed' : isTol(r) ? ruleSetName(r) + ' within ' + +r.tol + '% of the comparison target' : ruleSetName(r) + ' must be ' + ruleTarget(r)) + (r.note ? ' (' + r.note + ')' : '');
}
const ruleEq = (a, b) => { a = String(a ?? '').trim(); b = String(b ?? '').trim(); const x = parseFloat(a), y = parseFloat(b);
  if (/^-?[\d.]+$/.test(a) && /^-?[\d.]+$/.test(b)) return Math.abs(x - y) < 1e-6; return a.toLowerCase() === b.toLowerCase(); };
const seriesRaw = (params, setting) => setting === 'mA' ? (cv(params.mA) || cv(params['mA Phase1/Phase2/Phase3']) || cv(params['mA Phase1/Phase2'])) : setting === 'Pitch' ? cv(pitchOf(params)) : cv(params[setting]);
/* What a rule finds on one protocol of one export: [{where, mine, ok}] (series and scout rules only). */
function ruleCheck(r, exp, proto) {
  const ex = exp.exams[proto.ei]; const out = []; if (!ex) return out;
  ex.series.forEach((s, si) => {
    const type = s.type.replace(/^GG_/, '');
    if (r.on === 'scout') { if (type === 'Scanogram') s.scanogram.forEach(q => { const v = cv(q[r.setting]); out.push({ si, angle: cv(q['Scano angle']), where: 'SPR at ' + cv(q['Scano angle']) + '°', mine: v, ok: r.allow || isTol(r) || ruleMeets(r, v) }); }); }
    else if (r.on === 'series' && !NON_DIAG.has(type)) { const v = seriesRaw(s.params, r.setting); if (v === '' && r.setting !== 'kV' && r.setting !== 'mA') return; out.push({ si, type, where: type, mine: v, ok: r.allow || isTol(r) || ruleMeets(r, v) }); }
  });
  return out;
}
const ruleKind = r => 'Manual rule' + (r.note ? ': ' + r.note : r.allow ? ': any value allowed' : isTol(r) ? ': within ' + +r.tol + '%' : '');
function applyRules(items, ci, R, rules, on) {
  const exp = R.preps[ci].exp, label = exp.label;
  for (const r of rules) {
    if (r.on !== on) continue;
    if (r.scanner && String(r.scanner).toLowerCase() !== String(label || '').toLowerCase()) continue;
    const tol = isTol(r);
    if (on === 'preset') {
      const isSet = p => r.setting === 'SUREIQ' ? (p === 'SUREIQ' || p === 'SureIQ target') : p === r.setting;
      for (const [, v] of normPresets(exp, 'se')) {
        if (!ruleMatches(r, v.label, v.ptype, label)) continue;
        for (let i = items.length - 1; i >= 0; i--) { const x = items[i]; if (x.area === 'se' && x.ptype === v.ptype && pkey(x.name) === pkey(v.label) && isSet(x.param || '') && (!tol || withinPct(x.mine, x.target, r.tol))) items.splice(i, 1); }
        const mine = cv(v.rec[r.setting]);
        if (!r.allow && !tol && !ruleMeets(r, mine)) items.push({ area: 'se', ptype: v.ptype, name: v.label, occ: 1, rowKey: null, series: '', seriesType: 'AEC preset', tier: 'important', kind: ruleKind(r), rule: true, param: r.setting === 'SUREIQ' ? 'SureIQ target' : r.setting, mine: mine || '(blank)', target: ruleTarget(r) });
      }
      continue;
    }
    for (const p of R.preps[ci].protos) {
      if (!ruleMatches(r, p.name, p.ptype, label, p.region)) continue;
      if (on === 'series') {
        const hit = x => x.seriesType !== 'Scanogram' && !NON_DIAG.has(x.seriesType) && (r.setting === 'kV' ? /(^|\s)kV$/.test(x.param || '') : r.setting === 'mA' ? /AEC \/ mA|mA \/ AEC preset/.test(x.param || '') : x.param === r.setting);
        for (let i = items.length - 1; i >= 0; i--) { const x = items[i]; if (x.rowKey === p.rowKey && x.area !== 'se' && x.area !== 'iq' && hit(x) && (!tol || withinPct(x.mine, x.target, r.tol))) items.splice(i, 1); }
        if (!r.allow && !tol) ruleCheck(r, exp, p).filter(z => !z.ok).forEach(z => items.push({ area: 'protocol', ptype: p.ptype, name: p.name, occ: p.occ, rowKey: p.rowKey, tier: 'important', kind: ruleKind(r), rule: true, series: (p.series.findIndex(q => q.si === z.si) + 1) || z.si + 1, seriesNo: consoleSeriesNo(exp.exams[p.ei], z.si), seriesType: z.type, param: ruleSetName(r), mine: z.mine || '(blank)', target: ruleTarget(r) }));
      } else {
        for (let i = items.length - 1; i >= 0; i--) { const x = items[i]; if (x.rowKey === p.rowKey && x.seriesType === 'Scanogram' && new RegExp('(^|\\s)' + r.setting + '$').test(x.param || '') && (!tol || withinPct(x.mine, x.target, r.tol))) items.splice(i, 1); }
        if (!r.allow && !tol) ruleCheck(r, exp, p).filter(z => !z.ok).forEach(z => items.push({ area: 'protocol', ptype: p.ptype, name: p.name, occ: p.occ, rowKey: p.rowKey, tier: 'tidy', kind: ruleKind(r), series: '', seriesType: 'Scanogram', param: 'SPR at ' + z.angle + '°: ' + r.setting, mine: z.mine || '(blank)', target: ruleTarget(r) + ' (rule)' }));
      }
    }
  }
}
const SD_URGENT = 0.2; // Urgent if SD differs from most scanners by more than 20%
/* Build the to-do list for export index ci from a compareAll(..., 'majority') result. */
/* What scanner ci's review list would hold per protocol row (rowKey -> kinds), without manual rules. Names and
   missing / uncommon protocols are not acquisition differences; 'covered' = the difference is listed under its
   SureExposure preset instead. */
const NOT_ACQ = new Set(['Missing protocol', 'Uncommon protocol', 'Name differs', 'Different AEC preset name (same settings)']);
function rowDiffs(R, ci) {
  const covered = new Map(), out = new Map();
  const add = (k, kind) => { if (!out.has(k)) out.set(k, []); out.get(k).push(kind); };
  for (const x of todoFor(ci, R, [], covered)) if (x.rowKey && x.area === 'protocol' && !NOT_ACQ.has(x.kind)) add(x.rowKey, x.kind);
  covered.forEach((kind, k) => add(k, kind));
  return out;
}
function todoFor(ci, R, rules, probe) {
  rules = (rules || []).filter(ruleValid);
  const items = [];
  const N = R.preps.length;
  const labelOf = i => R.preps[i].exp.label;
  for (const r of R.rows) {
    const st = r.states[ci], c = r.cells[ci];
    const proto = { ptype: r.ptype, name: r.name, occ: r.occ, rowKey: r.rowKey };
    if (st === 'missing') { items.push({ ...proto, tier: 'tidy', kind: 'Missing protocol', param: '', mine: 'Not on this scanner', target: `On ${r.nPresent} of ${N} scanners` }); continue; }
    if (!c) continue;
    if (st === 'extra') items.push({ ...proto, tier: 'tidy', kind: 'Uncommon protocol', param: '', mine: c.name, target: `Only on ${r.nPresent} of ${N} scanners: keep, rename or remove` });
    if (r.variants.length > 1 && c.name !== r.name) items.push({ ...proto, tier: 'tidy', kind: 'Name differs', param: 'Name', mine: c.name, target: r.name });
    if (st !== 'diff' && st !== 'split') continue;
    const present = r.cells.map((x, i) => [x, i]).filter(([x]) => x);
    const lenMaj = majorityValue(present.map(([x]) => x.series.length));
    let found = 0;
    if (lenMaj !== null && c.series.length !== lenMaj) {
      items.push({ ...proto, tier: 'important', kind: 'Series structure', param: 'Number of series', mine: `${c.series.length} (${c.series.map(s => s.type).join(', ')})`, target: String(lenMaj) }); found++;
    } else if (lenMaj === null && present.some(([x]) => x.series.length !== c.series.length)) {
      const groups = new Map(); present.forEach(([x, i]) => { const v = String(x.series.length); if (!groups.has(v)) groups.set(v, []); groups.get(v).push(labelOf(i)); });
      items.push({ ...proto, tier: 'important', kind: 'Needs a decision', param: 'Number of series', mine: `${c.series.length} (${c.series.map(s => s.type).join(', ')})`, target: '', options: [...groups.entries()].map(([value, scanners]) => ({ value, scanners })) }); found++;
    }
    c.series.forEach((s, si) => {
      const peers = present.filter(([x]) => x.series[si]);
      if (peers.length < 2) return;
      const names = new Set(); peers.forEach(([x]) => x.series[si].fields.forEach(([f]) => names.add(f)));
      for (const f of names) {
        if (/^R\d+ |^Recons \(n\)$/.test(f)) continue;
        const val = x => { const m = x.series[si].fields.find(z => z[0] === f); return m ? m[1] : ''; };
        // Settings with a tolerance (e.g. time resolution within 1 ms) are compared with close values counted as the same;
        // this scanner's own value is still what is shown.
        const vals = snapVals(f, peers.map(([x]) => val(x)));
        const ownAt = peers.findIndex(([x]) => x === c), mineShown = val(c);
        const mine = ownAt >= 0 ? vals[ownAt] : snapVals(f, [mineShown, ...vals])[0];
        if (f === 'AEC / mA') {
          // Same preset name as most scanners -> the difference lives in the SureExposure preset (listed there), not the protocol.
          const raw = (x, i) => { const p = ((R.preps[i].exp.exams[x.ei] || {}).series || [])[x.series[si].si]; const q = (p && p.params) || {}; return cv(q.mA) || cv(q['mA Phase1/Phase2/Phase3']) || cv(q['mA Phase1/Phase2']); };
          const rawVals = peers.map(([x, i]) => raw(x, i)); const rawMine = raw(c, ci); const rawMaj = majorityValue(rawVals);
          const isPreset = rawMine && !/^[\d.\/ ]+$/.test(rawMine) && !/Manual/.test(rawMine) && !/\*\*\*/.test(rawMine);
          const sameSettings = vals.every(v => v === mine);
          // For the matrix / agreement: this protocol only differs if its preset's settings differ from most scanners'.
          const coveredBy = () => { if (!probe) return; const m = majorityValue(vals); if (m !== mine && !probe.has(r.rowKey)) probe.set(r.rowKey, m === null ? 'Needs a decision' : 'covered'); else if (m !== null && m !== mine) probe.set(r.rowKey, 'covered'); };
          // Same preset spelt differently -> a preset naming fix (SureExposure section), not a protocol change.
          const rawMajN = majorityValue(rawVals.map(pkey));
          if (isPreset && rawMajN !== null && rawMajN === pkey(rawMine)) { found++; coveredBy(); continue; } // covered by the SureExposure section
          if (isPreset && rawMaj !== null && rawMaj !== rawMine && sameSettings) {
            items.push({ ...proto, tier: 'tidy', kind: 'Different AEC preset name (same settings)', series: si + 1, seriesType: s.type, param: 'mA / AEC preset', mine: rawMine, target: rawMaj }); found++; continue;
          }
          if (sameSettings) continue;
          if (isPreset && rawMaj === rawMine) { found++; coveredBy(); continue; }
          if (isPreset && rawMajN !== null && rawMajN !== pkey(rawMine)) {
            const tgt = majorityValue(rawVals.filter(v => pkey(v) === rawMajN)) || rawVals.find(v => pkey(v) === rawMajN);
            items.push({ ...proto, tier: tierFor('mA / AEC preset', s.type), kind: 'Different AEC preset', series: si + 1, seriesType: s.type, param: 'mA / AEC preset', mine: rawMine, target: tgt }); found++; continue;
          }
        if (vals.every(v => v === mine)) continue;
        }
        const maj = majorityValue(vals);
        const tier = tierFor(f, s.type);
        const param = f === 'type' ? 'Series type' : f;
        if (maj === null) {
          const groups = new Map(); peers.forEach(([x, i], k) => { const v = vals[k]; if (!groups.has(v)) groups.set(v, []); groups.get(v).push(labelOf(i)); });
          items.push({ ...proto, tier, kind: 'Needs a decision', series: si + 1, seriesType: s.type, param, mine: mineShown, target: '', options: [...groups.entries()].map(([v, who]) => ({ value: v, scanners: who })) });
          found++;
        } else if (maj !== mine) {
          items.push({ ...proto, tier, kind: 'Differs from majority', series: si + 1, seriesType: s.type, param, mine: mineShown, target: maj }); found++;
        }
      }
    });
    // reconstructions: compare each recon only with equivalent recons (same type + slice thickness) on other scanners,
    // and only on settings that change the image. Extra recons are not listed; missing ones only with the slices toggle on.
    c.series.forEach((s, si) => {
      if (!s.recons) return;
      const peers = present.filter(([x]) => x.series[si] && x.series[si].recons && x !== c);
      if (!peers.length) return;
      const fm = r => new Map(r.fields);
      const eqKey = r => { const m = fm(r); return (m.get('Recon type') || '') + '|' + (m.get('Slice Thickness (mm)') || ''); };
      const shown = (r, k) => { const z = r.fields.find(q => q[0] === k); return z ? (z[2] || z[1]) : ''; };
      const mmT = v => (v && !/mm$/.test(v) ? v + ' mm' : v); // exports give thickness as '1.0 mm'
      const summ = r => { const m = fm(r); return [r.name || m.get('Recon type'), mmT(m.get('Slice Thickness (mm)')), m.get('FC') !== '***' && m.get('FC'), shown(r, 'SUREIQ')].filter(Boolean).join(' \u00b7 '); };
      const score = (a, b) => ['FC', 'SUREIQ', 'Recon Process'].filter(k => ((a.match || {})[k] || '') === ((b.match || {})[k] || '')).length * 2 + RECON_LISTED.filter(k => (fm(a).get(k) || '') === (fm(b).get(k) || '')).length;
      const repair = new Map(); // recon on this scanner -> the recon set (type|thickness) it is compared as
      if (((R.opts || {}).reconGroups || []).includes('slices')) {
        // Recon sets (type + slice thickness) that at least half the scanners with this series have, but this one doesn't.
        // Comparing two scanners directly, the sets that count are the ones most of all the scanners with this series
        // have (or the reference has, in reference mode), so an extra recon on one of the pair isn't a difference.
        const all = [c, ...peers.map(([x]) => x)];
        const withS = x => x && x.series[si] && x.series[si].recons;
        const pc = R.pair && (R.pair.rows.get(r.rowKey) || []);
        const pool = !pc ? all : R.pair.refIdx >= 0 ? [pc[R.pair.refIdx]].filter(withS) : pc.filter(withS);
        // Counted, so a scanner with one 0.5 mm Volume recon where most have two (e.g. one changed to 0.5 SR mm) is listed.
        const cnt = (recs, k) => recs.filter(q => eqKey(q) === k).length;
        const keys = new Set(); pool.forEach(x => x.series[si].recons.forEach(q => keys.add(eqKey(q))));
        const needOf = k => pool.map(x => cnt(x.series[si].recons, k)).sort((a, b) => b - a)[Math.ceil(pool.length / 2) - 1] || 0; // at least half have this many
        // A recon whose slice thickness was changed leaves its set short and adds a recon at a thickness most scanners don't have.
        // Such a spare recon (same type, in a set this scanner has more of than at least half the pool) is paired with the short
        // set and compared as that recon, so the thickness change (and any other change) is listed directly, not as missing.
        const excess = new Map(); s.recons.forEach(q => { const k = eqKey(q); if (!excess.has(k)) excess.set(k, cnt(s.recons, k) - needOf(k)); });
        for (const k of keys) {
          if (!peers.some(([x]) => x.series[si].recons.some(q => eqKey(q) === k))) continue;
          const need = needOf(k);
          let mineN = cnt(s.recons, k);
          if (mineN >= need) continue;
          const [rt, th] = k.split('|');
          const rep = pool.flatMap(x => x === c ? [] : x.series[si].recons).find(q => eqKey(q) === k);
          while (mineN < need) {
            const spare = s.recons.filter(q => !repair.has(q) && (excess.get(eqKey(q)) || 0) > 0 && (fm(q).get('Recon type') || '') === rt)
              .reduce((b, q) => (!b || score(rep, q) > score(rep, b) ? q : b), null);
            if (!spare) break;
            repair.set(spare, k); excess.set(eqKey(spare), excess.get(eqKey(spare)) - 1); mineN++;
          }
          if (mineN >= need) continue;
          const same = s.recons.filter(r => (fm(r).get('Recon type') || '') === rt).map(r => `${r.name || rt} (${mmT(fm(r).get('Slice Thickness (mm)') || '?')})`);
          items.push({ ...proto, series: si + 1, seriesType: s.type, tier: 'tidy', kind: 'Missing recon', param: `Recon ${[rt, mmT(th)].filter(Boolean).join(' \u00b7 ')}`,
            mine: same.length ? same.join(', ') : 'None', target: mineN ? `${need} \u00d7 ${mmT(th)} ${rt} (this scanner has ${mineN})` : `${mmT(th)} ${rt}`.trim() }); found++;
        }
      }
      // Each recon set (type + thickness) is paired one to one with the same set on each other scanner, so recons that are
      // all there but in a different order pair up as they should.
      const sets = new Map(); s.recons.forEach(mr => { const k = repair.get(mr) || eqKey(mr); if (!sets.has(k)) sets.set(k, []); sets.get(k).push(mr); });
      const partner = new Map(); // recon here -> [[its partner, scanner index], ...]
      peers.forEach(([x, i]) => {
        for (const [k, mine] of sets) {
          const cands = x.series[si].recons.filter(r => eqKey(r) === k);
          pairRecons(mine, cands, (a, b) => score(b, a)).forEach((r, n) => { if (r) { if (!partner.has(mine[n])) partner.set(mine[n], []); partner.get(mine[n]).push([r, i]); } });
        }
      });
      for (const mr of s.recons) {
        const others = partner.get(mr) || [];
        if (!others.length) continue;
        const mm = fm(mr);
        for (const k of repair.has(mr) ? ['Slice Thickness (mm)', ...RECON_LISTED] : RECON_LISTED) {
          const mine = mm.get(k) || '';
          const vals = [mine, ...others.map(([r]) => fm(r).get(k) || '')];
          if (vals.every(v => v === mine)) continue;
          const maj = majorityValue(vals);
          const tier = 'tidy';
          const base = { ...proto, series: si + 1, seriesType: s.type, tier, param: `Recon ${summ(mr)}: ${k === 'SUREIQ' ? 'SureIQ' : k}`, mine: k === 'SUREIQ' ? shown(mr, k) : mine };
          const nameOf = v => { if (k !== 'SUREIQ') return v; const hit = [mr, ...others.map(([r]) => r)].find(r => (fm(r).get(k) || '') === v); return hit ? shown(hit, k) : v; };
          if (maj === null) {
            const g = new Map(); g.set(mine, [labelOf(ci)]);
            others.forEach(([r, i]) => { const v = fm(r).get(k) || ''; if (!g.has(v)) g.set(v, []); g.get(v).push(labelOf(i)); });
            items.push({ ...base, kind: 'Needs a decision', target: '', options: [...g.entries()].map(([value, scanners]) => ({ value: nameOf(value), scanners })) }); found++;
          } else if (maj !== mine) { items.push({ ...base, kind: 'Reconstruction differs', target: nameOf(maj) }); found++; }
        }
      }
    });
  }
  // AEC presets (SureExposure tables), same-named presets on 2+ scanners
  for (const [k, v] of normPresets(R.preps[ci].exp, 'se')) {
    const peers = R.preps.map((p, i) => [normPresets(p.exp, 'se').get(k), i]).filter(([x]) => x);
    if (peers.length < 2) continue;
    presetNameItem(items, 'se', v, peers, labelOf, 'AEC preset');
    AEC_F.forEach(f => {
      const vals = peers.map(([x]) => cv(x.rec[f]));
      const mine = cv(v.rec[f]);
      if (vals.every(x => x === mine)) return;
      const maj = majorityValue(vals);
      const base = { area: 'se', ptype: v.ptype, name: v.label, occ: 1, rowKey: null, tier: seTier(f), series: '', seriesType: 'AEC preset', param: f === 'SUREIQ' ? 'SureIQ target' : f, mine };
      if (maj === null) {
        const groups = new Map(); peers.forEach(([x, i]) => { const val = cv(x.rec[f]); if (!groups.has(val)) groups.set(val, []); groups.get(val).push(labelOf(i)); });
        items.push({ ...base, kind: 'Needs a decision', target: '', options: [...groups.entries()].map(([val, who]) => ({ value: val, scanners: who })) });
      } else if (maj !== mine) items.push({ ...base, kind: 'SureExposure preset differs', target: maj });
    });
  }
  // SureIQ presets (SureIQ tables), same-named selection in the same group on 2+ scanners
  for (const [k, vv] of normPresets(R.preps[ci].exp, 'iq')) {
    const peers = R.preps.map((p, i) => [normPresets(p.exp, 'iq').get(k), i]).filter(([x]) => x);
    if (peers.length < 2) continue;
    presetNameItem(items, 'iq', vv, peers, labelOf, 'SureIQ preset');
    const v = vv.rec;
    IQ_F.forEach(f => {
      const vals = peers.map(([x]) => cv(x.rec[f]));
      const mine = cv(v[f]);
      if (vals.every(x => x === mine)) return;
      const maj = majorityValue(vals);
      const base = { area: 'iq', ptype: '', name: `${cv(v.group)} \u00b7 ${cv(v.Selection)}`, occ: 1, rowKey: null, tier: 'tidy', series: '', seriesType: 'SureIQ preset', param: f, mine };
      if (maj === null) {
        const groups = new Map(); peers.forEach(([x, i]) => { const val = cv(x.rec[f]); if (!groups.has(val)) groups.set(val, []); groups.get(val).push(labelOf(i)); });
        items.push({ ...base, kind: 'Needs a decision', target: '', options: [...groups.entries()].map(([val, who]) => ({ value: val, scanners: who })) });
      } else if (maj !== mine) items.push({ ...base, kind: 'SureIQ preset differs', target: maj });
    });
  }
  // ---- Presets most scanners have that this one lacks, and presets only (or mostly) here. Names are never paired up as renames.
  {
    const myN = normPresets(R.preps[ci].exp, 'se');
    const allN = R.preps.map(p => normPresets(p.exp, 'se'));
    // presets most scanners have that this one lacks, and presets only (or mostly) here
    const N = R.preps.length, cnt = new Map(), lab = new Map();
    allN.forEach(m => m.forEach((v, k) => { cnt.set(k, (cnt.get(k) || 0) + 1); if (!lab.has(k)) lab.set(k, []); lab.get(k).push(v.label); }));
    for (const [k, c] of cnt) {
      const pt = k.split('|')[0];
      if (!myN.has(k) && c * 2 >= N) items.push({ area: 'se', ptype: pt, name: majorityValue(lab.get(k)) || lab.get(k)[0], occ: 1, rowKey: null, series: '', seriesType: 'AEC preset', tier: 'tidy', kind: 'Missing preset', param: 'Preset', mine: 'Not on this scanner', target: `On ${c} of ${N} scanners` });
      else if (myN.has(k) && c * 2 < N) items.push({ area: 'se', ptype: pt, name: myN.get(k).label, occ: 1, rowKey: null, series: '', seriesType: 'AEC preset', tier: 'tidy', kind: 'Uncommon preset', param: 'Preset', mine: myN.get(k).label, target: `Only on ${c} of ${N} scanners: keep, rename or remove` });
    }
  }
  // ---- SureIQ naming: list once under SureIQ presets, never repeated on every protocol / AEC preset that uses it.
  {
    const myIQ = new Map(); for (const [, r] of iqPresets(R.preps[ci].exp)) { const k = pkey(cv(r.group) + ' ' + cv(r.Selection)); if (!myIQ.has(k)) myIQ.set(k, r); } // recon SUREIQ = group + selection
    const usedIQ = new Map();
    for (const p of R.preps[ci].protos) { const ex = R.preps[ci].exp.exams[p.ei]; if (!ex) continue; for (const se of ex.series) for (const r of se.recons || []) { const k = pkey(cv(r.SUREIQ)); if (!k) continue; if (!usedIQ.has(k)) usedIQ.set(k, new Set()); usedIQ.get(k).add(p.name); } }
    const renames = new Map(), drop = new Set();
    items.forEach((x, i) => {
      const recIQ = !x.area && /: SureIQ$/.test(x.param || '');
      const seIQ = x.seriesType === 'AEC preset' && x.param === 'SureIQ target';
      if (!recIQ && !seIQ) return;
      if (x.kind === 'Needs a decision') { if (new Set(x.options.map(o => pkey(o.value))).size === 1) drop.add(i); return; }
      if (pkey(x.mine) === pkey(x.target)) { drop.add(i); return; }               // spelling / capitalisation only
    });
    for (let i = items.length - 1; i >= 0; i--) if (drop.has(i)) items.splice(i, 1);
    items.forEach(x => { if (x.area === 'iq') x.usedBy = [...(usedIQ.get(pkey(x.renameTo || x.name)) || usedIQ.get(pkey(x.name)) || [])].sort(); });
  }
  items.forEach(x => { if (!x.area) x.area = x.seriesType === 'AEC preset' ? 'se' : 'protocol'; });
  const used = seUsage(R.preps[ci]);
  items.forEach(x => { if (x.area === 'se') x.usedBy = [...(used.get(x.ptype + '|' + pkey(x.name)) || [])].sort(); });
  // ---- Manual scout rules (before the scout tasks are merged into one per protocol).
  applyRules(items, ci, R, rules, 'scout');
  // ---- Scout tasks: one instruction per protocol SPR series. Scouts are compared scout-for-scout in scan order; when this
  // scanner has exactly the same scouts as most scanners (angle and every compared setting) but scanned in a different
  // order, that is one swap task rather than a list of changes.
  {
    const SPR_RE = /^SPR (\d+) (.+)$/;
    const scoutsOf = s => { const out = []; s.fields.forEach(([f, v, shown]) => { const m = f.match(SPR_RE); if (!m) return; const k = +m[1] - 1; (out[k] = out[k] || {})[m[2]] = { v, shown: shown || v }; }); return out; };
    const scoutKey = sc => JSON.stringify(Object.keys(sc).sort().map(k => [k, sc[k].v]));
    const groups = new Map();
    items.forEach((x, i) => { if (x.seriesType !== 'Scanogram' || !x.rowKey || x.kind === 'Needs a decision') return;
      if (!(SPR_RE.test(x.param || '') || /^SPR at /.test(x.param || ''))) return;
      const g = x.rowKey + '|' + (x.series || ''); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i); });
    const drop = new Set(), add = [];
    for (const idxs of groups.values()) {
      const its = idxs.map(i => items[i]); const first = its[0];
      const row = R.rows.find(r => r.rowKey === first.rowKey); const c = row && row.cells[ci]; if (!c) continue;
      const sis = first.series ? [first.series - 1] : c.series.map((z, k) => (z.type === 'Scanogram' ? k : -1)).filter(k => k >= 0);
      const si = sis[0]; const s = c.series[si]; if (!s || s.type !== 'Scanogram') continue;
      const raw = (((R.preps[ci].exp.exams[c.ei] || {}).series || [])[s.si] || {}).scanogram || [];
      const now = raw.map(r => ({ ang: cv(r['Scano angle']), kV: cv(r.kV), mA: cv(r.mA) }));
      const fmt = arr => arr.map(z => `${z.ang}\u00b0 ${z.kV ? z.kV + ' kV ' : ''}${z.mA} mA`).join(', then ');
      const peers = row.cells.map((x, i) => [x, i]).filter(([x]) => x && x.series[si] && x.series[si].type === 'Scanogram');
      const mine = scoutsOf(s);
      const seqOf = x => JSON.stringify(scoutsOf(x.series[si]).map(scoutKey));
      const majSeq = majorityValue(peers.map(([x]) => seqOf(x)));
      let task;
      const rules = its.some(x => /\(rule\)$/.test(x.target || ''));
      // Swap test: the same views in a different order. Pair each of this scanner's scouts with the majority's scout of the
      // same view; if "swap the order, then fix what's left" is fewer steps than listing the changes SPR-for-SPR, it's a swap.
      let swap = null;
      if (!rules && majSeq !== null && majSeq !== seqOf(c)) {
        const [px, pi] = peers.find(([x, i]) => i !== ci && seqOf(x) === majSeq) || [];
        const ref = px ? scoutsOf(px.series[si]) : [];
        const vw = arr => arr.map(z => (z['Tube angle'] || {}).v);
        const mv = vw(mine), rv = vw(ref);
        if (px && mv.length === rv.length && new Set(mv).size === mv.length && JSON.stringify(mv) !== JSON.stringify(rv) && JSON.stringify([...mv].sort()) === JSON.stringify([...rv].sort())) {
          const left = [];
          mine.forEach((sc, k) => { const r = ref[rv.indexOf(mv[k])]; new Set([...Object.keys(sc), ...Object.keys(r)]).forEach(set => { if (set === 'Tube angle') return;
            const a = (sc[set] || {}).v || '', b = (r[set] || {}).v || ''; if (a !== b) left.push(`SPR at ${(sc['Tube angle'] || {}).shown || '?'}: ${set} ${(sc[set] || {}).shown || '\u2014'} \u2192 ${(r[set] || {}).shown || '\u2014'}`); }); });
          const plain = its.length;
          if (1 + left.length < plain) {
            const want = ((((R.preps[pi].exp.exams[px.ei] || {}).series || [])[px.series[si].si] || {}).scanogram || []).map(r => ({ ang: cv(r['Scano angle']), kV: cv(r.kV), mA: cv(r.mA) }));
            swap = { left, want };
          }
        }
      }
      if (swap) {
        const { left, want } = swap;
        task = { kind: left.length ? 'Swap SPR order, then change settings' : 'Swap SPR order (same scouts, different scan order)',
          param: 'Swap the SPR order: scan ' + want.map(z => z.ang + '\u00b0').join(' first, then ') + (left.length ? '; then ' + left.join('; ') : ' (each scout keeps its settings)'),
          mine: 'Now: ' + fmt(now), target: 'Change to: ' + fmt(want) };
      } else {
        const want = now.map(z => ({ ...z })); const chg = new Map(); // k -> [text]
        const shownFor = (k, set, v) => { for (const [x] of peers) { const z = (scoutsOf(x.series[si])[k] || {})[set]; if (z && z.v === v) return z.shown; } return v; };
        const note = (k, txt) => { if (!chg.has(k)) chg.set(k, []); chg.get(k).push(txt); };
        for (const x of its) {
          const rm = (x.param || '').match(/^SPR at (-?\d+(?:\.\d+)?)\u00b0: (kV|mA)$/);
          if (rm) { const tv = String(x.target).replace(/ \(rule\)$/, ''); now.forEach((w, k) => { if (w.ang === rm[1] && w[rm[2]] !== tv) { want[k][rm[2]] = tv; note(k, `${rm[2]} ${w[rm[2]]} \u2192 ${tv}`); } }); continue; }
          const m = (x.param || '').match(SPR_RE); if (!m || !x.target && x.target !== '') continue;
          const k = +m[1] - 1, set = m[2], from = (mine[k] || {})[set], to = shownFor(k, set, x.target);
          const tv = String(to).replace(/ \(rule\)$/, '');
          if (want[k] && set === 'Tube angle') want[k].ang = tv.replace(/\u00b0$/, '');
          if (want[k] && (set === 'kV' || set === 'mA')) want[k][set] = tv;
          note(k, `${set === 'Tube angle' ? 'tube angle' : set} ${from ? from.shown || '\u2014' : '\u2014'} \u2192 ${tv || '\u2014'}`);
        }
        if (!chg.size) { idxs.forEach(i => drop.add(i)); continue; }
        const param = [...chg.keys()].sort((p, q) => p - q).map(k => `SPR ${k + 1}${now[k] ? ` (${now[k].ang}\u00b0)` : ' (not on this scanner)'}: ${chg.get(k).join(', ')}`).join('; ');
        const rule = its.find(x => /\(rule\)$/.test(x.target || ''));
        task = { kind: rule ? rule.kind : 'SPR settings differ from most scanners', rule: !!rule, param, mine: 'Now: ' + fmt(now), target: 'Change to: ' + fmt(want) };
      }
      idxs.forEach(i => drop.add(i));
      add.push({ area: 'protocol', ptype: first.ptype, name: first.name, occ: first.occ, rowKey: first.rowKey, tier: 'tidy', series: '', seriesType: 'Scanogram', ...task });
    }
    for (let i = items.length - 1; i >= 0; i--) if (drop.has(i)) items.splice(i, 1);
    items.push(...add);
  }
  // ---- SureStart / bolus tracking and other monitoring scans: every compared setting is listed (as the side-by-side view
  // shows), but none is Urgent.
  {
    const BOLUS_T = new Set(['SureStart', 'SandV', 'SandS']);
    for (const x of items) if (x.area !== 'se' && x.area !== 'iq' && BOLUS_T.has(x.seriesType) && x.tier === 'urgent') x.tier = 'important';
  }
  items.forEach(x => { if (!x.area) x.area = x.seriesType === 'AEC preset' ? 'se' : 'protocol'; }); // items added by later passes
  // ---- Urgent = SD (noise target) differing from most scanners by more than SD_URGENT; everything else at most Important.
  {
    const sds = v => (String(v || '').match(/SD\s*([\d.]+)/g) || []).map(t => parseFloat(t.replace(/SD\s*/, '')));
    const num = v => { const n = parseFloat(String(v || '').replace(/[^\d.]/g, '')); return isFinite(n) ? [n] : []; };
    // A value that names SureExposure presets (e.g. 'All Angio', or 'All Angio / ECG TAVI' per phase) is judged by the SD those presets give:
    // this scanner's own preset for its value, and the SD most scanners have for a target preset.
    const myExp = R.preps[ci].exp;
    const presetSD = (exp, pt, name) => { const v = normPresets(exp, 'se').get(pt + '|' + pkey(name)); const n = v ? parseFloat(cv(v.rec.SD)) : NaN; return isFinite(n) ? n : null; };
    const majSD = (pt, name) => { const m = majorityValue(R.preps.map(p => presetSD(p.exp, pt, name)).filter(v => v !== null).map(String)); return m === null ? null : +m; };
    const viaPresets = (v, pt, own) => { const t = phaseParts(v); if (!t.length) return [];
      const out = t.map(z => (own ? presetSD(myExp, pt, z) : null) ?? majSD(pt, z)); return out.some(n => n === null) ? [] : out; };
    const vals = (x, v, own) => { if (x.param === 'SD') return num(v); const a = sds(v); if (a.length) return a;
      return /AEC preset|AEC \/ mA/.test(x.param || '') ? viaPresets(v, x.ptype === 'Child' ? 'Child' : 'Adult', own) : []; };
    const far = (a, b) => a.some((p, i) => b[i] !== undefined && b[i] > 0 && Math.abs(p - b[i]) / b[i] > SD_URGENT);
    const sdAdd = [];
    items.forEach(x => {
      const sdish = x.param === 'SD' || /AEC \/ mA|mA \/ AEC preset/.test(x.param || '');
      let major = false;
      if (sdish) {
        const presetSwap = x.param !== 'SD' && x.kind !== 'Needs a decision' && !sds(x.mine).length && !sds(x.target).length;
        if (presetSwap) {
          // The SD and the choice of preset are separate data points: the preset task stays a preset task (never Urgent),
          // and a separate SD task is added when the SDs the two presets give differ.
          const a = vals(x, x.mine, true), b2 = vals(x, x.target, false);
          if (a.length && b2.length) { x.sdMine = a.join('/'); x.sdTarget = b2.join('/');
            if (x.sdMine !== x.sdTarget) sdAdd.push({ ...x, kind: 'SD differs (set by the SureExposure preset)', param: 'SD', mine: x.sdMine, target: x.sdTarget, sdMine: undefined, sdTarget: undefined, tier: far(a, b2) ? 'urgent' : 'important' }); }
        }
        else if (x.kind === 'Needs a decision' && x.options) { const o = x.options.map(z => vals(x, z.value, false)); major = o.some(a => o.some(b => far(a, b))); }
        else major = far(vals(x, x.mine, true), vals(x, x.target, false));
      }
      if (major) x.tier = 'urgent';
      else if (x.tier === 'urgent') x.tier = 'important';
    });
    items.push(...sdAdd);
  }
  // SureExposure and SureIQ preset items always matter: never below Important.
  items.forEach(x => { if ((x.area === 'se' || x.area === 'iq') && x.tier === 'tidy' && x.param !== 'Preset name') x.tier = 'important'; }); // names / renames stay Tidy-up
  // ---- Manual preset and series rules: override the majority, applied last.
  applyRules(items, ci, R, rules, 'preset'); applyRules(items, ci, R, rules, 'series');
  // Series as numbered on the console (each SPR is a series; left-out series still count). `series` stays the position
  // in the compared protocol, which keys the item.
  { const cell = new Map(R.rows.map(r => [r.rowKey, r.cells[ci]])), exams = R.preps[ci].exp.exams;
    items.forEach(x => { if (x.area !== 'protocol' || !x.series || x.seriesNo) return; const c = cell.get(x.rowKey), s = c && c.series[x.series - 1];
      if (s) x.seriesNo = consoleSeriesNo(exams[c.ei], s.si); }); }
  // Exact duplicates (same thing, same setting, same values) listed once.
  { const seen = new Set(); for (let i = 0; i < items.length; i++) { const x = items[i]; const k = [x.area, x.ptype, pkey(x.name), x.series, x.param, x.mine, x.target].join('\u0001'); if (seen.has(k)) items.splice(i--, 1); else seen.add(k); } }
  items.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || (a.kind === 'Needs a decision') - (b.kind === 'Needs a decision') || a.ptype.localeCompare(b.ptype) || a.name.localeCompare(b.name, 'en-GB') || (a.series || 0) - (b.series || 0));
  return items;
}

/* Review list against a reference scanner: the scanner is compared with the reference counted twice, so the reference
   always outweighs it and every target is the reference's value. o = the comparison options used for R. */
function todoVsRef(ci, R, rules, o) {
  const ri = R.refIdx; if (ri < 0) return mvKinds(todoFor(ci, R, rules));
  if (ci === ri) return [];
  const me = R.preps[ci].exp, ref = R.preps[ri].exp, rl = ref.label;
  const R2 = compareAll([me, ref, { ...ref, id: ref.id + '#ref2' }], o, 'majority', true);
  const items = todoFor(0, R2, rules);
  items.forEach(x => {
    if (x.kind === 'Missing protocol' || x.kind === 'Missing preset') x.target = 'On ' + rl;
    else if (x.kind === 'Uncommon protocol' || x.kind === 'Uncommon preset') { x.kind = x.kind.replace('Uncommon', 'Not on reference:'); x.target = 'Not on ' + rl + ': keep, rename or remove'; }
    else if (x.kind === 'Differs from majority') x.kind = 'Differs from ' + rl;
  });
  return mvKinds(items);
}

/* Pair recons one to one (each recon in `as` with a different recon in `bs`) so the pairs agree on as many settings as
   possible, whatever order either scanner has them in. Matching each recon separately to its closest could pair two recons
   with the same one and leave the other unmatched, missing a change or listing extra ones. Returns, for each of `as`, its
   partner in `bs`; when `as` has more recons than `bs`, the extras get their closest. Groups are small (a few recons with the
   same type and thickness); larger ones fall back to closest-first. Ties keep the order given (recons are sorted by content). */
function pairRecons(as, bs, score) {
  const out = new Array(as.length).fill(null);
  if (!as.length || !bs.length) return out;
  const flip = as.length > bs.length, A = flip ? bs : as, B = flip ? as : bs; // A is the smaller side; each A gets a distinct B
  const sc = A.map(a => B.map(b => (flip ? score(b, a) : score(a, b))));
  let best = null, bestS = -1;
  if (B.length <= 7) {
    const used = new Array(B.length).fill(false), cur = [];
    const go = (i, tot) => {
      if (i === A.length) { if (tot > bestS) { bestS = tot; best = cur.slice(); } return; }
      for (let j = 0; j < B.length; j++) if (!used[j]) { used[j] = true; cur.push(j); go(i + 1, tot + sc[i][j]); cur.pop(); used[j] = false; }
    };
    go(0, 0);
  } else {
    const used = new Set(); best = A.map((a, i) => { let bj = -1; B.forEach((b, j) => { if (!used.has(j) && (bj < 0 || sc[i][j] > sc[i][bj])) bj = j; }); used.add(bj); return bj; });
  }
  if (!flip) best.forEach((j, i) => { out[i] = B[j]; });
  else {
    best.forEach((j, i) => { out[j] = A[i]; }); // A = bs here
    as.forEach((a, i) => { if (!out[i]) out[i] = bs.reduce((b, r) => (score(a, r) > score(a, b) ? r : b)); });
  }
  return out;
}

/* Line up one series' recons across scanners by what they are (type + slice thickness, then the closest settings), not by
   console order, for side-by-side display. Returns each series with its recon fields renumbered to the shared slots.
   pair (the slice thickness / interval toggle): as in the review lists, a scanner lacking a recon that at least half the
   scanners with this series have (or the reference has; ref = its index in list) has a spare recon of the same type, at a
   thickness few others have, lined up with it, so a changed slice thickness shows on one row. */
function alignRecons(list, { pair = false, ref = -1 } = {}) {
  const fm = r => new Map(r.fields);
  const ek = r => { const m = fm(r); return (m.get('Recon type') || '') + '|' + (m.get('Slice Thickness (mm)') || ''); };
  const score = (a, b) => ['FC', 'SUREIQ', 'Recon Process'].filter(k => ((a.match || {})[k] || '') === ((b.match || {})[k] || '')).length * 2 + RECON_LISTED.filter(k => (fm(a).get(k) || '') === (fm(b).get(k) || '')).length;
  const slots = [];
  list.forEach((s, j) => {
    if (!s || !s.recons) return;
    const sets = new Map(); s.recons.forEach(r => { const k = ek(r); if (!sets.has(k)) sets.set(k, []); sets.get(k).push(r); });
    for (const [k, rs] of sets) { // one to one with the rows already there for this set, as in the review lists
      const open = slots.filter(sl => sl.ek === k), took = new Set();
      if (rs.length <= open.length) pairRecons(rs, open, (r, sl) => score(sl.rep, r)).forEach((sl, n) => { sl.by.set(j, rs[n]); took.add(rs[n]); });
      else pairRecons(open, rs, (sl, r) => score(sl.rep, r)).forEach((r, n) => { open[n].by.set(j, r); took.add(r); });
      rs.forEach(r => { if (!took.has(r)) slots.push({ ek: k, rep: r, by: new Map([[j, r]]) }); });
    }
  });
  if (pair) {
    const half = Math.ceil(list.filter(s => s && s.recons).length / 2);
    const common = sl => (ref >= 0 ? sl.by.has(ref) : sl.by.size >= half);
    const type = sl => sl.ek.split('|')[0];
    for (const tgt of slots.filter(common)) {
      list.forEach((s, j) => {
        if (!s || !s.recons || tgt.by.has(j) || j === ref) return;
        const spare = slots.filter(sl => sl !== tgt && !common(sl) && sl.by.has(j) && type(sl) === type(tgt))
          .reduce((b, sl) => (!b || score(tgt.rep, sl.by.get(j)) > score(tgt.rep, b.by.get(j)) ? sl : b), null);
        if (spare) { tgt.by.set(j, spare.by.get(j)); spare.by.delete(j); }
      });
    }
    for (let n = slots.length - 1; n >= 0; n--) if (!slots[n].by.size) slots.splice(n, 1);
  }
  slots.sort((a, b) => (a.rep.sortKey < b.rep.sortKey ? -1 : a.rep.sortKey > b.rep.sortKey ? 1 : 0));
  return list.map((s, j) => {
    if (!s || !s.recons) return s;
    const f = s.fields.filter(x => !/^R\d+ /.test(x[0]));
    slots.forEach((sl, n) => { const r = sl.by.get(j); if (r) r.fields.forEach(([k, ...v]) => f.push(['R' + (n + 1) + ' ' + k, ...v])); });
    return { ...s, fields: f };
  });
}

export { consoleSeriesNo, snapVals, alignRecons, regionRank, normPresets, compareAll, todoFor, todoVsRef, seUsage, RULE_SETTINGS, ruleValid, ruleText, isTol, ruleMatches, ruleCheck, majorityValue, fieldTier, buildProtocols, diffProtos, nkeyName, resolveMA, aecPresets, NON_DIAG, AEC_F, IQ_F, TIER_ORDER, cv, fv, isDecub, pkey, scanoView };
