import { decodeExport, parseEP, parseSure } from './parser.js';

self.onmessage = async (event) => {
  const { jid, file } = event.data;
  try {
    const t0 = performance.now();
    const buf = await file.arrayBuffer();
    const dec = decodeExport(buf);
    const r = parseEP(dec.text);
    if (!r.exams.length) throw new Error('No exam plans found. Is this a Canon EP Export ProtocolSummary.html?');
    const hasDefault = r.exams.some(x => x.tree === 'Default');
    const sure = parseSure(r.sure_raw, hasDefault);
    const trees = {};
    for (const x of r.exams) trees[x.tree] = (trees[x.tree] || 0) + 1;
    const counts = {
      all: r.exams.length,
      user: r.exams.filter(x => x.tree === 'User').length,
      nonScano: r.exams.reduce((sum, x) => sum + x.series.filter(z => z.type !== 'Scanogram').length, 0),
      trees,
      sePresets: sure.se.filter(x => x.tree === 'User').length,
    };
    self.postMessage({
      jid,
      ok: true,
      data: { meta: r.meta, exams: r.exams, sure, counts, encoding: dec.encoding, ms: Math.round(performance.now() - t0) },
    });
  } catch (error) {
    self.postMessage({ jid, ok: false, error: String(error?.message || error) });
  }
};
