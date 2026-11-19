# CT Protocol Compare

CT Protocol Compare is a browser-based tool for comparing Canon Aquilion CT protocol exports across scanners and producing a prioritised harmonisation review list.

**Hosted working copy:** https://ct.digitalhm.uk/

Protocol exports are processed locally in the browser. They are not uploaded to the hosting server.

## Run it

### Docker

```bash
docker compose up -d --build
```

Then open http://localhost:8080/.

### Plain web server

```bash
npm ci
npm run build
```

Serve the contents of `dist/` with any normal static web server.

### Development

Use Node 24:

```bash
npm ci
npm run dev
```

`npm run check` performs syntax checks and a production build.

## Architecture

The application deliberately has **no required backend**. Parsing, comparison, manual rules and review-list generation run in the browser.

- `src/app.js` — browser UI/state/orchestration
- `src/compare.js` — comparison and review-list engine
- `src/parser.js` — Canon EP Export parser
- `src/parser.worker.js` — parser Web Worker
- `src/styles.css` — presentation

The same production build can be served from Docker or any conventional static web server. Hosting must not change comparison behaviour.

## Scientific behaviour and validation

- `docs/rules.md` describes current comparison behaviour and local-rule boundaries.
- `docs/validation.md` records the established validation baseline and its limitations.

Changes to parsing, matching, majority logic or priority rules require more scrutiny than ordinary UI changes. Real scanner exports are not stored in this repository.

## Source and reuse

The source is public so users can inspect how results are produced and run the application themselves. A formal reuse licence will be added once ownership/licensing has been confirmed.
