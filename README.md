# CT Protocol Compare

CT Protocol Compare helps compare CT protocols across scanners, identify meaningful differences, and turn them into a practical harmonisation review list.

## Open CT Protocol Compare

**[Open the app →](https://ct.digitalhm.uk/)**

Load Canon Aquilion EP Export `ProtocolSummary.html` files from your scanners and the comparison runs in your browser. The export files stay on your device; they are not uploaded to the server hosting the app.

## What it does

CT Protocol Compare is designed for protocol optimisation and harmonisation work where several scanners need to be reviewed as an estate rather than one console at a time.

It provides:

- **Multi-scanner comparison** — load exports from several scanners and compare their User protocols together.
- **Agreement overview** — see headline acquisition agreement and scanner-by-scanner summaries.
- **Protocol matrix** — see which protocols are shared, missing, uncommon, differently named or differently configured across the estate.
- **Detailed protocol comparison** — inspect individual protocols side by side and highlight the settings that differ.
- **SureExposure comparison** — compare preset names and settings, see which protocols use each preset, and identify mismatches.
- **SureIQ comparison** — compare SureIQ preset names and settings across scanners.
- **Majority or reference-scanner comparison** — use the most common value across scanners by default, or deliberately compare against a chosen scanner.
- **Harmonisation review lists** — produce a prioritised list of differences for each scanner, split into Urgent, Important and Tidy-up items.
- **Manual rules** — record local standards or accepted differences without hard-coding those choices into the application.
- **Exports for review** — download printable/tickable HTML checklists, CSV review lists and SureExposure comparison grids.
- **Local persistence** — browser settings, manual rules and checklist progress can be retained locally on the device.

The application deliberately does **not** decide that the majority is clinically correct. It identifies differences and provides a consistent basis for expert review.

## How comparison works

The default comparison basis is the **majority of scanners**. For a protocol setting to have a majority there must be a strict mode among scanners that contain that protocol; ties are shown as needing a decision. A protocol is treated as common when it is present on at least half of the included scanners.

A specific scanner can instead be selected as the reference where a deliberate master protocol set is appropriate.

For diagnostic acquisition series the core comparison includes:

- series type;
- kV;
- mA or SureExposure behaviour;
- collimation;
- pitch;
- rotation time.

Optional comparison controls can add scouts, SureStart/S&S, injector information, reconstruction settings and workflow defaults. SureExposure and SureIQ presets also have dedicated comparison views.

Protocol names are normalised for case, spacing and most punctuation, but the application does **not** guess that differently named protocols are renames of one another.

The full comparison behaviour and priority rules are documented in [`docs/rules.md`](docs/rules.md).

## Harmonisation review list

For each scanner the application can build a review list showing what differs from the selected comparison basis.

Current priority tiers are:

- **Urgent** — SD/noise-target differences greater than 20% from the target.
- **Important** — other acquisition or dose-relevant differences, including kV, mA/AEC behaviour, preset changes, collimation, pitch, rotation and series structure/type.
- **Tidy-up** — naming/spelling differences, missing or uncommon protocols, reconstruction differences, scouts and workflow differences.

These priorities are product behaviour intended to support review, not a substitute for clinical judgement.

## Privacy and data handling

Protocol exports are parsed in the browser using a Web Worker. They are not sent to the hosting server.

The application has no required backend, account system or database. Manual rules and other local state are stored in the browser on the user's device.

Real scanner exports are intentionally not included in this repository.

## Validation

The parser has been cross-checked against **18 real Canon Aquilion exports** from the validation dataset and produced identical parsed output to the independent reference implementation on all 18.

The comparison engine also reproduced the established benchmark figures used during development. The validation scope, benchmark figures and known limitations are documented in [`docs/validation.md`](docs/validation.md).

Current validated scope is Canon Aquilion Prime SP and Aquilion ONE 320 systems running V10.x software. Other vendors and other model/software generations should not be assumed equivalent without validation.

## Run it yourself

The same application can be run from Docker or any normal static web server. There is no separate server-side edition.

### Docker Compose

Clone the repository and start it:

```bash
git clone https://github.com/emilycsmith18/ct-protocol-harmonisation.git
cd ct-protocol-harmonisation
docker compose up -d --build
```

By default it listens on **port 8742**:

```text
http://localhost:8742/
```

Use a different port without editing any files:

```bash
CT_PORT=9123 docker compose up -d --build
```

You can also choose which local interface to bind to:

```bash
CT_BIND=127.0.0.1 CT_PORT=9123 docker compose up -d --build
```

For a persistent choice, create a `.env` file alongside `compose.yaml`:

```dotenv
CT_PORT=9123
CT_BIND=0.0.0.0
```

Then simply run:

```bash
docker compose up -d --build
```

Stop it with:

```bash
docker compose down
```

### Static web server

If you already have Nginx, Caddy, Apache, IIS or another static web server:

```bash
npm ci
npm run build
```

The complete production site is written to `dist/`. Serve that directory as the web root.

No Node.js process is required after the build has completed.

## Development

Node.js 24 is the supported development version (`.nvmrc` is included).

```bash
npm ci
npm run dev
```

Vite will print the local development URL and automatically reload changes while working on the source.

Before committing a change, run:

```bash
npm run check
```

This runs JavaScript syntax checks and a full production build.

The main source files are:

```text
index.html             page structure
src/styles.css         presentation
src/app.js             UI, state and browser orchestration
src/compare.js         comparison and review-list engine
src/parser.js          Canon EP Export parser
src/parser.worker.js   background parsing worker
```

The application is intentionally vanilla JavaScript rather than being tied to a large frontend framework.

## Self-hosting and portability

The Docker image is a multi-stage build: Node/Vite creates the application and a small Nginx image serves the resulting static files.

Nothing in the application depends on the hosted copy at `ct.digitalhm.uk`. A self-hosted instance, a locally built static copy and the hosted copy all run the same browser code and should produce the same result for the same input, options and application version.

## Contributing and scientific changes

UI changes and scientific/comparison changes are treated differently.

Changes to parsing, matching, majority logic, comparison fields or review-list priority rules should be made deliberately and checked against representative real exports. Local clinical preferences should normally be expressed through Manual rules rather than encoded as universal behaviour.

See:

- [`docs/rules.md`](docs/rules.md) — comparison behaviour and guardrails;
- [`docs/validation.md`](docs/validation.md) — validation evidence and limitations;
- [`CLAUDE.md`](CLAUDE.md) — development instructions used by Claude Code in the project.

## Source and licensing

The source is public so users can inspect how results are produced and run the application themselves.

A formal reuse licence has not yet been added while ownership/licensing is being confirmed. Until that is resolved, public source availability should not be interpreted as granting broader reuse rights.
