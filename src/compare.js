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
/* Optional per-series scan settings, each switched on by its own toggle. Voice prompts, breath-hold and total scan time
   are deliberately never compared: they don't change the scan, or follow from range, pitch and rotation time. Scan range
   and positions are usually set per patient, so their toggle is off by default. */
const POSITION_F = ['Start Position (mm)', 'End Position (mm)', 'Range (mm)', 'Range(mm) Phase1/Phase2', 'Range(mm) Phase1/Phase2/Phase3'];
const SCAN_OPTS = { includeTiming: ['Start time (s)', 'Wait time (s)', 'Start Time (s)', 'End Time (s)', '# of scan'],
  includeDirection: ['Direction'], includeCFOV: ['CFOV'], includeContrast: ['Contrast Protocol Name'],
  includeCardiac: ['ECG Mode', 'Phase', 'Heart Rate(bpm)', 'Beat', 'Time Resolution(ms)', 'Recon Mode'], includePositions: POSITION_F };
// Cardiac phase is set on each recon; with the cardiac toggle on it is compared per series as the set of phases reconstructed.
const RECON_CARDIAC_F = 'Recon cardiac phase';
const SCAN_OPT_FIELDS = new Set(Object.values(SCAN_OPTS).flat().concat(RECON_CARDIAC_F));
// vHP scans export one pitch per phase (e.g. Standard/Detail) under their own field name; it is their Pitch.
const pitchOf = p => [p.Pitch, p['Pitch Phase1/Phase2/Phase3'], p['Pitch Phase1/Phase2']].find(v => !isNA(v));
const SCANO_POSITION_F = ['Start Position (mm)', 'End Position (mm)', 'Range (mm)'];
const isPositionField = f => POSITION_F.some(k => f === k || f.endsWith(' ' + k));
const RECON_CORE = ['Reconstruction', 'Slice Thickness (mm)', 'Slice interval (mm)', 'FC', 'SUREIQ', 'Recon Process', 'OSR', 'Filter', 'SEMAR', 'BHC', 'D-FOV'];
// Recon settings are switched on in groups. Recon type and slice thickness are always kept: they're how recons are matched.
const RECON_ID = ['Reconstruction', 'Slice Thickness (mm)'];
const RECON_GROUPS = { kernel: ['FC', 'SUREIQ', 'Recon Process'], artefact: ['SEMAR', 'BHC', 'OSR'], slices: ['Slice interval (mm)'], dfov: ['D-FOV'] };
const reconKeys = o => { const g = o.reconGroups || (o.includeRecon ? Object.keys(RECON_GROUPS) : []); const s = new Set(RECON_ID); g.forEach(k => (RECON_GROUPS[k] || []).forEach(f => s.add(f))); return g.length ? s : null; };
const SCANO_CORE = ['kV', 'mA'];

function nkeyName(n) { return n.toLowerCase().split(' with ').join('+').replace(/[^a-z0-9+<>]/g, ''); }

function aecStr(r) { return 'SD ' + fv(r[AEC_F[0]]) + ' | XY ' + fv(r[AEC_F[1]]) + ' | ' + fv(r[AEC_F[2]]) + '-' + fv(r[AEC_F[3]]) + ' mA | ' + fv(r[AEC_F[4]]) + ' | ' + fv(r[AEC_F[5]]); }

/* SureExposure lookup for one export: (ptype|label) -> record, last wins. */
function seLookup(exp) {
  const m = new Map();
  for (const r of exp.sure.se) if (r.tree === 'User') m.set(r.ptype + '|' + cv(r.group) + ' ' + cv(r.Name), r);
  return m;
}

function resolveMA(params, ptype, lookup) {
  const ma = isNA(params.mA) ? '' : params.mA;
  const ph3 = params['mA Phase1/Phase2/Phase3'];
  const ph = !isNA(ph3) ? ph3 : params['mA Phase1/Phase2'];
  if (!ma && !isNA(ph)) return ph.split('/').map(x => resolveMA({ ...params, mA: x.trim() }, ptype, lookup)).join(' // ');
  if (ma === '' || ma === '***' || ma === 'P ***') return 'raw:' + ma;
  if (/^[\d.]+$/.test(ma)) return 'fixed ' + ma + ' mA';
  if (ma.endsWith('Manual')) return 'AEC ' + aecStr(params);
  const r = lookup.get((ptype === 'Child' ? 'Child' : 'Adult') + '|' + ma);
  return r ? 'AEC ' + aecStr(r) : ma + ' (unresolved)';
}

// SPR tube angles: as a set (scan order ignored) for matching, and in scan order for the instruction.
const SPR_ANGLES_F = 'SPR tube angles';
const sprAngleSeq = rows => rows.map(r => cv(r['Scano angle']));
// The set is of views, so 90 and 270 deg (both lateral) count as the same.
const sprAngleSet = (rows, decub) => sprAngleSeq(rows).map(a => scanoView(a, decub)).sort().join(' + ');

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
        const rows = s.scanogram.slice().sort((a, b) => (parseFloat(a['Scano angle']) || 0) - (parseFloat(b['Scano angle']) || 0));
        add(SPR_ANGLES_F, sprAngleSet(s.scanogram, isDecub(e.name))); // compared first: scouts are only paired by view when the angles agree
        for (const r of rows) {
          const v = scanoView(r['Scano angle'], isDecub(e.name));
          for (const k of SCANO_CORE) add(v + ' ' + k, r[k]);
          if (o.includeDirection) add(v + ' Direction', r.Direction);
          if (o.includePositions) for (const k of SCANO_POSITION_F) add(v + ' ' + k, r[k]);
        }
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
   are compared: rendering (MIP / MinIP), order and MultiView numbering are ignored. */
function mvText(rows) {
  const planes = [['Axial', 1], ['Coronal', 3], ['Sagittal', 5]];
  const one = v => {
    const mm = x => cv(x).replace(/\s*mm$/, '');
    const p = planes.filter(([, i]) => cv(v[i]) && cv(v[i]) !== '***').map(([n, i]) => `${n} ${mm(v[i])}/${mm(v[i + 1])} mm`);
    return p.join(', ');
  };
  const out = [...new Set((rows || []).map(one).filter(Boolean))].sort();
  return out.length ? out.join('; ') : 'None';
}
/* A recon's SureIQ is compared by what the preset does, not what it's called: scanners name the same preset differently
   (e.g. 'AiCE Body' vs 'Body Volume AiCE'). Field = ['SUREIQ', settings key, name shown]. Names are handled in the SureIQ section. */
const IQ_SET = ['FC', 'Recon Process', 'Boost3D', 'OSR', 'BHC']; // Filter (UE0) deliberately ignored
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
  if (type === 'Scanogram' || isPositionField(f)) return 'tidy';
  if (/(^|\s)kV$/.test(f) || f === 'AEC / mA' || f === 'mA / AEC preset') return isHelical(type) ? 'urgent' : 'important';
  if (f === 'Collimation' || f === 'Pitch' || f === 'Rotation time (s)' || f === 'type' || SCAN_OPT_FIELDS.has(f)) return NON_DIAG.has(type) ? 'tidy' : 'important';
  return 'tidy';
}
function seTier(f) { return ['SD', 'XY-Modulation', 'Min mA', 'Max mA'].includes(f) ? 'urgent' : 'important'; }
function fieldTier(f) {
  const base = f.replace(/^R\d+ /, '').replace(/^(AP|PA|Lateral \d+|Angle \S+) /, '');
  if (/^R\d+ /.test(f) && base === 'SUREIQ') return 'urgent';
  if (/^R\d+ /.test(f) && base === 'Slice Thickness (mm)') return 'important';
  if (URGENT_RE.test(f) && !/^R\d+ /.test(f)) return 'urgent';
  return 'important';
}
const TIER_ORDER = { urgent: 0, important: 1, tidy: 2 };

const IQ_F = ['FC', 'Recon Process', 'Boost3D', 'OSR', 'BHC', 'WW1/WL1', 'WW2/WL2', 'WW3/WL3']; // Filter (UE0) deliberately ignored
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
const RECON_LISTED = RECON_SIG.concat('BHC', 'OSR', 'Slice interval (mm)', 'D-FOV'); // each only present when its toggle is on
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
      raw.split('/').map(t => t.trim()).filter(Boolean).forEach(t => { const k = pt + '|' + pkey(t); if (!used.has(k)) used.set(k, new Set()); used.get(k).add(ex.name); });
    }
  }
  _seUse.set(exp, used);
  return used;
}
/* ---------- Manual rules: typed by the user, override the majority on the review lists (agreement figures unchanged). ----------
   rule = { on: 'preset' | 'series' | 'scout', match: 'name, alternative', ptype: '' | 'Adult' | 'Child', setting, value, allow: bool, scanner: '' | label, note } */
const RULE_SETTINGS = {
  preset: [['SD', 'SD'], ['XY-Modulation', 'XY-Modulation'], ['Min mA', 'Min mA'], ['Max mA', 'Max mA'], ['Slice Thickness (mm)', 'Slice thickness (mm)'], ['SUREIQ', 'SureIQ target']],
  series: [['kV', 'kV'], ['mA', 'mA / SureExposure preset'], ['Collimation', 'Collimation'], ['Pitch', 'Pitch'], ['Rotation time (s)', 'Rotation time (s)']],
  scout: [['mA', 'mA (every SPR)'], ['kV', 'kV (every SPR)']] };
const RULE_ON = { preset: 'SureExposure presets', series: 'Protocol series', scout: 'Protocol SPRs' };
const ruleValid = r => r && RULE_SETTINGS[r.on] && RULE_SETTINGS[r.on].some(([k]) => k === r.setting) && (r.allow || String(r.value || '').trim() !== '');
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
  return what + ': ' + (r.allow ? 'any ' + ruleSetName(r) + ' allowed' : ruleSetName(r) + ' must be ' + String(r.value).trim()) + (r.note ? ' (' + r.note + ')' : '');
}
const ruleEq = (a, b) => { a = String(a ?? '').trim(); b = String(b ?? '').trim(); const x = parseFloat(a), y = parseFloat(b);
  if (/^-?[\d.]+$/.test(a) && /^-?[\d.]+$/.test(b)) return Math.abs(x - y) < 1e-6; return a.toLowerCase() === b.toLowerCase(); };
const seriesRaw = (params, setting) => setting === 'mA' ? (cv(params.mA) || cv(params['mA Phase1/Phase2/Phase3']) || cv(params['mA Phase1/Phase2'])) : setting === 'Pitch' ? cv(pitchOf(params)) : cv(params[setting]);
/* What a rule finds on one protocol of one export: [{where, mine, ok}] (series and scout rules only). */
function ruleCheck(r, exp, proto) {
  const ex = exp.exams[proto.ei]; const out = []; if (!ex) return out;
  ex.series.forEach((s, si) => {
    const type = s.type.replace(/^GG_/, '');
    if (r.on === 'scout') { if (type === 'Scanogram') s.scanogram.forEach(q => { const v = cv(q[r.setting]); out.push({ si, angle: cv(q['Scano angle']), where: 'SPR at ' + cv(q['Scano angle']) + '°', mine: v, ok: r.allow || ruleEq(v, r.value) }); }); }
    else if (r.on === 'series' && !NON_DIAG.has(type)) { const v = seriesRaw(s.params, r.setting); if (v === '' && r.setting !== 'kV' && r.setting !== 'mA') return; out.push({ si, type, where: type, mine: v, ok: r.allow || ruleEq(v, r.value) }); }
  });
  return out;
}
const ruleKind = r => 'Manual rule' + (r.note ? ': ' + r.note : r.allow ? ': any value allowed' : '');
function applyRules(items, ci, R, rules, on) {
  const exp = R.preps[ci].exp, label = exp.label;
  for (const r of rules) {
    if (r.on !== on) continue;
    if (r.scanner && String(r.scanner).toLowerCase() !== String(label || '').toLowerCase()) continue;
    if (on === 'preset') {
      const isSet = p => r.setting === 'SUREIQ' ? (p === 'SUREIQ' || p === 'SureIQ target') : p === r.setting;
      for (const [, v] of normPresets(exp, 'se')) {
        if (!ruleMatches(r, v.label, v.ptype, label)) continue;
        for (let i = items.length - 1; i >= 0; i--) { const x = items[i]; if (x.area === 'se' && x.ptype === v.ptype && pkey(x.name) === pkey(v.label) && isSet(x.param || '')) items.splice(i, 1); }
        const mine = cv(v.rec[r.setting]);
        if (!r.allow && !ruleEq(mine, r.value)) items.push({ area: 'se', ptype: v.ptype, name: v.label, occ: 1, rowKey: null, series: '', seriesType: 'AEC preset', tier: 'important', kind: ruleKind(r), rule: true, param: r.setting === 'SUREIQ' ? 'SureIQ target' : r.setting, mine: mine || '(blank)', target: String(r.value).trim() });
      }
      continue;
    }
    for (const p of R.preps[ci].protos) {
      if (!ruleMatches(r, p.name, p.ptype, label, p.region)) continue;
      if (on === 'series') {
        const hit = x => x.seriesType !== 'Scanogram' && !NON_DIAG.has(x.seriesType) && (r.setting === 'kV' ? /(^|\s)kV$/.test(x.param || '') : r.setting === 'mA' ? /AEC \/ mA|mA \/ AEC preset/.test(x.param || '') : x.param === r.setting);
        for (let i = items.length - 1; i >= 0; i--) { const x = items[i]; if (x.rowKey === p.rowKey && x.area !== 'se' && x.area !== 'iq' && hit(x)) items.splice(i, 1); }
        if (!r.allow) ruleCheck(r, exp, p).filter(z => !z.ok).forEach(z => items.push({ area: 'protocol', ptype: p.ptype, name: p.name, occ: p.occ, rowKey: p.rowKey, tier: 'important', kind: ruleKind(r), rule: true, series: (p.series.findIndex(q => q.si === z.si) + 1) || z.si + 1, seriesType: z.type, param: ruleSetName(r), mine: z.mine || '(blank)', target: String(r.value).trim() }));
      } else {
        for (let i = items.length - 1; i >= 0; i--) { const x = items[i]; if (x.rowKey === p.rowKey && x.seriesType === 'Scanogram' && new RegExp('(^|\\s)' + r.setting + '$').test(x.param || '')) items.splice(i, 1); }
        if (!r.allow) ruleCheck(r, exp, p).filter(z => !z.ok).forEach(z => items.push({ area: 'protocol', ptype: p.ptype, name: p.name, occ: p.occ, rowKey: p.rowKey, tier: 'tidy', kind: ruleKind(r), series: '', seriesType: 'Scanogram', param: 'SPR at ' + z.angle + '°: ' + r.setting, mine: z.mine || '(blank)', target: String(r.value).trim() + ' (rule)' }));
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
      if (s.type === 'Scanogram') {
        // Different tube angles (e.g. two 90 deg scouts instead of 0 + 90): say which SPR to change, and leave the per-scout
        // settings until the angles agree, because scouts can't be paired by view until then.
        const angOf = x => { const m = x.series[si].fields.find(z => z[0] === SPR_ANGLES_F); return m ? m[1] : ''; };
        const vals = peers.map(([x]) => angOf(x)), mine = angOf(c), maj = majorityValue(vals);
        if (mine && maj !== mine) {
          const raw = (x, i) => ((((R.preps[i].exp.exams[x.ei] || {}).series || [])[x.series[si].si] || {}).scanogram) || [];
          const seqTxt = a => a.map(z => z + '\u00b0').join(' then ');
          const mySeq = sprAngleSeq(raw(c, ci));
          if (maj === null) {
            const groups = new Map(); peers.forEach(([x, i]) => { const v = angOf(x); if (!groups.has(v)) groups.set(v, []); groups.get(v).push(labelOf(i)); });
            items.push({ ...proto, tier: 'tidy', kind: 'Needs a decision', series: si + 1, seriesType: s.type, param: 'SPR tube angles', mine: seqTxt(mySeq), target: '', options: [...groups.entries()].map(([value, scanners]) => ({ value, scanners })) });
          } else {
            const seqs = peers.filter(([x, i]) => i !== ci && angOf(x) === maj).map(([x, i]) => JSON.stringify(sprAngleSeq(raw(x, i))));
            // (SPR_ANGLES_F values are views; the instruction gives tube angles in scan order)
            const want = JSON.parse(majorityValue(seqs) || seqs[0]);
            const dec = isDecub(c.name);
            const chg = want.length === mySeq.length ? mySeq.map((a, k) => (scanoView(a, dec) !== scanoView(want[k], dec) ? `SPR ${k + 1}: ${a}\u00b0 \u2192 ${want[k]}\u00b0` : null)).filter(Boolean) : [];
            items.push({ ...proto, tier: 'tidy', kind: 'SPR tube angles differ', series: si + 1, seriesType: s.type,
              param: (chg.length ? 'Change the tube angle: ' + chg.join('; ') : 'SPR tube angles') + ' (other SPR settings are compared once the angles match)',
              mine: 'Now: ' + seqTxt(mySeq), target: 'Change to: ' + seqTxt(want) });
          }
          found++; return;
        }
      }
      const names = new Set(); peers.forEach(([x]) => x.series[si].fields.forEach(([f]) => names.add(f)));
      for (const f of names) {
        if (/^R\d+ |^Recons \(n\)$/.test(f)) continue;
        const val = x => { const m = x.series[si].fields.find(z => z[0] === f); return m ? m[1] : ''; };
        const vals = peers.map(([x]) => val(x));
        const mine = val(c);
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
          const groups = new Map(); peers.forEach(([x, i]) => { const v = val(x); if (!groups.has(v)) groups.set(v, []); groups.get(v).push(labelOf(i)); });
          items.push({ ...proto, tier, kind: 'Needs a decision', series: si + 1, seriesType: s.type, param, mine, target: '', options: [...groups.entries()].map(([v, who]) => ({ value: v, scanners: who })) });
          found++;
        } else if (maj !== mine) {
          items.push({ ...proto, tier, kind: 'Differs from majority', series: si + 1, seriesType: s.type, param, mine, target: maj }); found++;
        }
      }
    });
    // reconstructions: compare each recon only with equivalent recons (same type + slice thickness) on other scanners,
    // and only on settings that change the image. Extra / missing recons are not listed.
    c.series.forEach((s, si) => {
      if (!s.recons) return;
      const peers = present.filter(([x]) => x.series[si] && x.series[si].recons && x !== c);
      if (!peers.length) return;
      const fm = r => new Map(r.fields);
      const eqKey = r => { const m = fm(r); return (m.get('Recon type') || '') + '|' + (m.get('Slice Thickness (mm)') || ''); };
      const shown = (r, k) => { const z = r.fields.find(q => q[0] === k); return z ? (z[2] || z[1]) : ''; };
      const mmT = v => (v && !/mm$/.test(v) ? v + ' mm' : v); // exports give thickness as '1.0 mm'
      const summ = r => { const m = fm(r); return [m.get('Recon type'), mmT(m.get('Slice Thickness (mm)')), m.get('FC') && 'FC' + m.get('FC'), shown(r, 'SUREIQ')].filter(Boolean).join(' \u00b7 '); };
      if (((R.opts || {}).reconGroups || []).includes('slices')) {
        // Recon sets (type + slice thickness) that at least half the scanners with this series have, but this one doesn't.
        // Comparing two scanners directly, the sets that count are the ones most of all the scanners with this series
        // have (or the reference has, in reference mode), so an extra recon on one of the pair isn't a difference.
        const all = [c, ...peers.map(([x]) => x)];
        const withS = x => x && x.series[si] && x.series[si].recons;
        const pc = R.pair && (R.pair.rows.get(r.rowKey) || []);
        const pool = !pc ? all : R.pair.refIdx >= 0 ? [pc[R.pair.refIdx]].filter(withS) : pc.filter(withS);
        const have = new Map();
        pool.forEach(x => new Set(x.series[si].recons.map(eqKey)).forEach(k => have.set(k, (have.get(k) || 0) + 1)));
        const mineKeys = new Set(s.recons.map(eqKey));
        for (const [k, n] of have) {
          if (mineKeys.has(k) || n * 2 < pool.length || !peers.some(([x]) => x.series[si].recons.some(q => eqKey(q) === k))) continue;
          const [rt, th] = k.split('|');
          const same = s.recons.map(r => fm(r)).filter(m => (m.get('Recon type') || '') === rt).map(m => mmT(m.get('Slice Thickness (mm)') || '?'));
          items.push({ ...proto, series: si + 1, seriesType: s.type, tier: 'tidy', kind: 'Missing recon', param: `Recon ${[rt, mmT(th)].filter(Boolean).join(' \u00b7 ')}`, mine: same.length ? `${rt} at ${same.join(', ')}` : 'None', target: `${mmT(th)} ${rt}`.trim() }); found++;
        }
      }
      const score = (a, b) => ['FC', 'SUREIQ', 'Recon Process'].filter(k => ((a.match || {})[k] || '') === ((b.match || {})[k] || '')).length * 2 + RECON_LISTED.filter(k => (fm(a).get(k) || '') === (fm(b).get(k) || '')).length;
      for (const mr of s.recons) {
        const ek = eqKey(mr);
        const others = [];
        peers.forEach(([x, i]) => {
          const cands = x.series[si].recons.filter(r => eqKey(r) === ek);
          if (!cands.length) return;
          others.push([cands.reduce((b, r) => (score(r, mr) > score(b, mr) ? r : b)), i]);
        });
        if (!others.length) continue;
        const mm = fm(mr);
        for (const k of RECON_LISTED) {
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
  // ---- Scouts done in a different order (AP/lateral swapped) but matching most scanners scout-for-scout in scan order: not an issue.
  {
    const seq = (pi, cell) => { const ex = R.preps[pi].exp.exams[cell.ei]; const sc = ex && ex.series.find(z => z.type === 'Scanogram'); return sc ? JSON.stringify(sc.scanogram.map(r => [cv(r.kV), cv(r.mA)])) : null; };
    const okRows = new Set(); const orderItems = [];
    for (const r of R.rows) {
      const c = r.cells[ci]; if (!c) continue;
      const mine = seq(ci, c); if (!mine) continue;
      const maj = majorityValue(r.cells.map((x, i) => (x && i !== ci ? seq(i, x) : null)).filter(Boolean));
      if (maj !== null && maj === mine) {
        okRows.add(r.rowKey);
        const ord = (pi, cell) => { const ex = R.preps[pi].exp.exams[cell.ei]; const sc = ex && ex.series.find(z => z.type === 'Scanogram'); return sc ? sc.scanogram.map(q => scanoView(q['Scano angle'], isDecub(r.name))).join(' then ') : ''; };
        const myOrd = ord(ci, c);
        const majOrd = majorityValue(r.cells.map((x, i) => (x && i !== ci ? ord(i, x) : null)).filter(Boolean));
        // shown as tube angles in scan order (with each scout's mA), not AP/lateral: clearer for decubitus
        const angTxt = (pi, cell) => { const ex = R.preps[pi].exp.exams[cell.ei]; const sc = ex && ex.series.find(z => z.type === 'Scanogram'); return sc ? sc.scanogram.map(q => `${cv(q['Scano angle'])}\u00b0 (${cv(q.mA)} mA)`).join(' then ') : ''; };
        const views = o => o.split(' then ').sort().join('|'); // same views, different order: a swap; different views are listed as SPR tube angles
        if (majOrd && majOrd !== myOrd && views(majOrd) === views(myOrd)) {
          const tgt = majorityValue(r.cells.map((x, i) => (x && i !== ci && ord(i, x) === majOrd ? angTxt(i, x) : null)).filter(Boolean)) || r.cells.map((x, i) => (x && i !== ci && ord(i, x) === majOrd ? angTxt(i, x) : null)).find(Boolean);
          orderItems.push({ ptype: r.ptype, name: r.name, occ: r.occ, rowKey: r.rowKey, tier: 'tidy', kind: 'SPR order differs (kV and mA already match SPR-for-SPR)', series: '', seriesType: 'Scanogram', param: 'SPR tube angles, in scan order', mine: angTxt(ci, c), target: tgt });
        }
      }
    }
    for (let i = items.length - 1; i >= 0; i--) {
      const x = items[i];
      if (x.seriesType === 'Scanogram' && okRows.has(x.rowKey) && /(^|\s)(kV|mA)$/.test(x.param || '') && !/\(rule\)$/.test(x.target || '')) items.splice(i, 1);
    }
    items.push(...orderItems);
  }
  // ---- Manual scout rules (before the scout tasks are merged into one per protocol).
  applyRules(items, ci, R, rules, 'scout');
  // ---- Scout tasks: one instruction per protocol, in scan order, by tube angle.
  {
    const byRow = new Map();
    const merged = x => /(^|\s)(kV|mA)$|^SPR at /.test(x.param || '') || /SPR order differs/.test(x.kind || '');
    items.forEach((x, i) => { if (x.seriesType === 'Scanogram' && x.rowKey && merged(x)) { if (!byRow.has(x.rowKey)) byRow.set(x.rowKey, []); byRow.get(x.rowKey).push(i); } });
    const drop = new Set(), add = [];
    for (const [rk, idxs] of byRow) {
      const row = R.rows.find(r => r.rowKey === rk); const c = row && row.cells[ci]; if (!c) continue;
      const ex = R.preps[ci].exp.exams[c.ei]; const sc = []; (ex ? ex.series : []).forEach(s => { if (s.type === 'Scanogram') s.scanogram.forEach(r => sc.push(r)); });
      if (!sc.length) continue;
      const its = idxs.map(i => items[i]);
      const first = its[0];
      const now = sc.map(r => ({ ang: cv(r['Scano angle']), kV: cv(r.kV), mA: cv(r.mA) }));
      const fmt = arr => arr.map(z => `${z.ang}° ${z.kV ? z.kV + ' kV ' : ''}${z.mA} mA`).join(', then ');
      const order = its.find(x => /SPR order differs/.test(x.kind));
      let task;
      if (order) {
        const m = (order.target || '').match(/(\d+)° \((\d+(?:\.\d+)?) mA\) then (\d+)° \((\d+(?:\.\d+)?) mA\)/);
        const ang = m ? [m[1], m[3]] : now.map(z => z.ang).reverse();
        task = { kind: 'Swap SPR order (kV and mA already match SPR-for-SPR)', param: `Swap the SPR order: scan ${ang[0]}° first, then ${ang[1]}° (mA stays ${now.map(z => z.mA).join(' then ')})`,
          mine: 'Now: ' + fmt(now), target: 'Change to: ' + (m ? `${m[1]}° ${m[2]} mA, then ${m[3]}° ${m[4]} mA` : '') };
      } else {
        const want = now.map(z => ({ ...z }));
        const isDec = isDecub(c.name);
        for (const x of its) {
          const ma = (x.param || '').match(/^SPR at (-?\d+(?:\.\d+)?)°: (kV|mA)$/);
          if (ma) { want.forEach(w => { if (w.ang === ma[1]) w[ma[2]] = String(x.target).replace(/ \(rule\)$/, ''); }); continue; }
          const vm = (x.param || '').match(/^(.*) (kV|mA)$/);
          if (vm && x.kind !== 'Needs a decision' && x.target) want.forEach(w => { if (scanoView(w.ang, isDec) === vm[1]) w[vm[2]] = x.target; });
        }
        const changes = want.map((w, k) => { const n = now[k]; const parts = [];
          if (w.kV !== n.kV) parts.push(`kV ${n.kV} → ${w.kV}`); if (w.mA !== n.mA) parts.push(`mA ${n.mA} → ${w.mA}`);
          return parts.length ? `SPR ${k + 1} (${n.ang}°): ${parts.join(', ')}` : null; }).filter(Boolean);
        if (!changes.length) { const dec = its.find(x => x.kind === 'Needs a decision'); if (!dec) { idxs.forEach(i => drop.add(i)); continue; }
          task = { kind: 'Needs a decision', param: 'SPR settings: scanners are split', mine: 'Now: ' + fmt(now), target: '', options: dec.options };
        } else {
          const rule = its.find(x => /\(rule\)$/.test(x.target || ''));
          task = { kind: rule ? rule.kind : 'SPR settings differ from most scanners', rule: !!rule, param: changes.join('; '), mine: 'Now: ' + fmt(now), target: 'Change to: ' + fmt(want) };
        }
      }
      idxs.forEach(i => drop.add(i));
      add.push({ area: 'protocol', ptype: first.ptype, name: first.name, occ: first.occ, rowKey: rk, tier: 'tidy', series: '', seriesType: 'Scanogram', ...task });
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
    const viaPresets = (v, pt, own) => { const t = String(v || '').split('/').map(z => z.trim()).filter(Boolean); if (!t.length) return [];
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
  // Exact duplicates (same thing, same setting, same values) listed once.
  { const seen = new Set(); for (let i = 0; i < items.length; i++) { const x = items[i]; const k = [x.area, x.ptype, pkey(x.name), x.series, x.param, x.mine, x.target].join('\u0001'); if (seen.has(k)) items.splice(i--, 1); else seen.add(k); } }
  items.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || (a.kind === 'Needs a decision') - (b.kind === 'Needs a decision') || a.ptype.localeCompare(b.ptype) || a.name.localeCompare(b.name, 'en-GB') || (a.series || 0) - (b.series || 0));
  return items;
}

/* Review list against a reference scanner: the scanner is compared with the reference counted twice, so the reference
   always outweighs it and every target is the reference's value. o = the comparison options used for R. */
function todoVsRef(ci, R, rules, o) {
  const ri = R.refIdx; if (ri < 0) return todoFor(ci, R, rules);
  if (ci === ri) return [];
  const me = R.preps[ci].exp, ref = R.preps[ri].exp, rl = ref.label;
  const R2 = compareAll([me, ref, { ...ref, id: ref.id + '#ref2' }], o, 'majority', true);
  const items = todoFor(0, R2, rules);
  items.forEach(x => {
    if (x.kind === 'Missing protocol' || x.kind === 'Missing preset') x.target = 'On ' + rl;
    else if (x.kind === 'Uncommon protocol' || x.kind === 'Uncommon preset') { x.kind = x.kind.replace('Uncommon', 'Not on reference:'); x.target = 'Not on ' + rl + ': keep, rename or remove'; }
    else if (x.kind === 'Differs from majority') x.kind = 'Differs from ' + rl;
  });
  return items;
}

/* Line up one series' recons across scanners by what they are (type + slice thickness, then the closest settings), not by
   console order, for side-by-side display. Returns each series with its recon fields renumbered to the shared slots. */
function alignRecons(list) {
  const fm = r => new Map(r.fields);
  const ek = r => { const m = fm(r); return (m.get('Recon type') || '') + '|' + (m.get('Slice Thickness (mm)') || ''); };
  const score = (a, b) => ['FC', 'SUREIQ', 'Recon Process'].filter(k => ((a.match || {})[k] || '') === ((b.match || {})[k] || '')).length * 2 + RECON_LISTED.filter(k => (fm(a).get(k) || '') === (fm(b).get(k) || '')).length;
  const slots = [];
  list.forEach((s, j) => s && s.recons && s.recons.forEach(r => {
    let best = null, bs = -1;
    for (const sl of slots) if (sl.ek === ek(r) && !sl.by.has(j)) { const sc = score(sl.rep, r); if (sc > bs) { bs = sc; best = sl; } }
    if (!best) slots.push(best = { ek: ek(r), rep: r, by: new Map() });
    best.by.set(j, r);
  }));
  slots.sort((a, b) => (a.rep.sortKey < b.rep.sortKey ? -1 : a.rep.sortKey > b.rep.sortKey ? 1 : 0));
  return list.map((s, j) => {
    if (!s || !s.recons) return s;
    const f = s.fields.filter(x => !/^R\d+ /.test(x[0]));
    slots.forEach((sl, n) => { const r = sl.by.get(j); if (r) r.fields.forEach(([k, ...v]) => f.push(['R' + (n + 1) + ' ' + k, ...v])); });
    return { ...s, fields: f };
  });
}

export { alignRecons, regionRank, normPresets, compareAll, todoFor, todoVsRef, seUsage, RULE_SETTINGS, ruleValid, ruleText, ruleMatches, ruleCheck, majorityValue, fieldTier, buildProtocols, diffProtos, nkeyName, resolveMA, aecPresets, NON_DIAG, AEC_F, IQ_F, TIER_ORDER, cv, fv, isDecub, pkey, scanoView };
