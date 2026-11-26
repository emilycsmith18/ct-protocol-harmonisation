import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// The app version shown on the page: the release tag when building a tagged release (e.g. v0.1.1), otherwise the
// last release plus how many changes since and the commit (e.g. v0.1.1 + 5 changes · 23861e0). Without Git
// history (e.g. a downloaded source zip) it falls back to package.json.
function appVersion() {
  try {
    const d = execSync('git describe --tags --match "v*" --dirty', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const m = d.match(/^(v[^-]+)(?:-(\d+)-g([0-9a-f]+))?(-dirty)?$/);
    if (!m) return d;
    return m[1] + (m[2] ? ` + ${m[2]} change${m[2] === '1' ? '' : 's'} \u00b7 ${m[3]}` : '') + (m[4] ? ' (modified)' : '');
  } catch {
    return 'v' + JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).version;
  }
}
const version = {
  name: 'app-version',
  transformIndexHtml: html => html.replaceAll('%APP_VERSION%', appVersion()),
};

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
export default { plugins: [version, inlineIntoHtml], build: { assetsInlineLimit: Infinity, modulePreload: false } };
