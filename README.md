# CT Protocol Compare

CT Protocol Compare is a browser-based tool for comparing Canon Aquilion CT protocol exports across scanners and producing a prioritised harmonisation review list.

**Bleeding-edge hosted app:** https://ct.digitalhm.uk/

Protocol exports are processed locally in the browser. They are not uploaded to the hosting server.

## Run it

### Hosted

Use https://ct.digitalhm.uk/. The hosted copy follows `main`.

### Docker

From a checkout of the repository:

```bash
docker compose up -d --build
```

Then open http://localhost:8080/.

A pre-built `ghcr.io/emilycsmith18/ct-protocol-compare:latest` image is also published from `main` once the container package is public.

### Plain web server

```bash
npm ci
npm run build
```

Serve the contents of `dist/` with any ordinary static web server such as Nginx, Caddy, Apache, IIS or an intranet web server.

### Development

Use Node 24:

```bash
npm ci
npm run dev
```

Vite provides the local development server with live reload. `npm run check` performs syntax checks and a production build.

## Architecture

The application deliberately has **no required backend**. Parsing, comparison, manual rules and review-list generation run in the browser.

```text
index.html / UI
       ↓
comparison engine (src/compare.js)
       ↓
parser worker (src/parser.worker.js → src/parser.js)
       ↓
local browser storage + locally selected protocol exports
```

The same Vite production build is used by Cloudflare, Docker and conventional self-hosting. Hosting must not change scientific/comparison behaviour.

## Development workflow

The day-to-day workflow is intentionally simple:

```text
Em asks Claude Code for a change
        ↓
Claude edits the repository
        ↓
npm run check
        ↓
commit + push main
        ↓
Cloudflare Builds deploys ct.digitalhm.uk
and GitHub Actions publishes the latest container
```

`main` is intentionally the current bleeding-edge version. Git is the rollback mechanism; there is no separate staging site at present.

Tagged versions (`v…`) are occasional reproducible releases. A tag produces a static ZIP, checksum and versioned container image.

## Scientific behaviour and validation

- `docs/rules.md` describes current comparison behaviour and local-rule boundaries.
- `docs/validation.md` records the established validation baseline and its limitations.

Changes to parsing, matching, majority logic or priority rules require more scrutiny than ordinary UI changes. Real scanner exports are not stored in this repository.

## Source and reuse

The source repository is intended to be publicly inspectable so users can understand how results are produced and run the application themselves. A formal reuse licence is deliberately not being asserted here until ownership/licensing has been confirmed.
