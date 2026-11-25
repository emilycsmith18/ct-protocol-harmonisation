// Build everything into ct-protocol-harmonisation.html: the app script, stylesheet and parser worker are inlined rather than served as
// separate files. Some work web filters (e.g. Zscaler) let the page through but intercept its script and CSS files,
// leaving it unstyled and inert. The code is identical either way; only the packaging differs.
// Fonts (src/fonts) are inlined too, so the file needs no internet connection.
const inlineIntoHtml = {
  name: 'inline-into-html',
  enforce: 'post',
  generateBundle(_, bundle) {
    const html = bundle['index.html'];
    if (!html) return;
    let src = String(html.source);
    for (const [name, f] of Object.entries(bundle)) {
      const ref = new RegExp(`<(script|link)[^>]*(?:src|href)="/${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>(?:</script>)?`);
      if (!ref.test(src)) continue;
      if (name.endsWith('.css')) src = src.replace(ref, () => `<style>${f.source}</style>`);
      else if (f.type === 'chunk' && f.isEntry) src = src.replace(ref, () => `<script type="module">${f.code.replace(/<\/script/gi, '<\\/script')}</script>`);
      else continue;
      delete bundle[name];
    }
    html.source = src;
    this.emitFile({
      type: 'asset',
      fileName: 'ct-protocol-harmonisation.html',
      source: src,
    });
    delete bundle['index.html'];
  },
};
export default { plugins: [inlineIntoHtml], build: { assetsInlineLimit: Infinity, modulePreload: false } };
