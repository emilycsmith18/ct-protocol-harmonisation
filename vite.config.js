// Vite marks the built script and stylesheet `crossorigin`. They are same-origin and don't need it, and some
// corporate/NHS web proxies make the browser refuse crossorigin requests, leaving the page unstyled and inert.
export default {
  plugins: [{
    name: 'no-crossorigin-on-own-assets',
    transformIndexHtml: { order: 'post', handler: html => html.replace(/ crossorigin((?:\s+(?:src|href)="\/assets\/))/g, '$1') },
  }],
};
