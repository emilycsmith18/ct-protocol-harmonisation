# CT Protocol Compare

CT Protocol Compare helps clearly view CT protocol exports, compare across scanners to identify meaningful differences, and create practical harmonisation review lists. At the present time it has only been tested with protocol exports from Canon Aquilion CT scanners.

**[Use it online →](https://emilycsmith18.github.io/ct-protocol-harmonisation/)** · **[Download the standalone HTML file from a release →](https://github.com/emilycsmith18/ct-protocol-harmonisation/releases)**

The online version always runs the latest release. Each release also provides `ct-protocol-harmonisation.html`, a self-contained copy of the application: download that file and open it directly in a browser, with no installation, web server or internet connection required.

## Using CT Protocol Compare

The comparison tool runs in your browser. Load Canon Aquilion EP Export `ProtocolSummary.html` files from your scanners into the tool. The export files stay on your device; they are not uploaded to the server hosting the app.

## What it does

CT Protocol Compare is primarily designed for protocol optimisation and harmonisation work where several scanners need to be reviewed together.

It provides:

- **Single-scanner protocol view** — load one export to browse its User protocols as cards, grouped by body part, showing each series' kV, mA/SureExposure, collimation, pitch and rotation time.
- **Multi-scanner comparison** — load exports from several scanners and compare their protocols together.
- **Agreement overview** — see headline acquisition agreement and scanner-by-scanner summaries.
- **Protocol matrix** — see which protocols are shared, missing, uncommon, differently named or differently configured.
- **Detailed protocol comparison** — inspect individual protocols side by side and highlight the settings that differ.
- **SureExposure comparison** — compare preset names and settings, see which protocols use each preset, and identify mismatches.
- **SureIQ comparison** — compare SureIQ preset names and settings across scanners.
- **Majority or reference-scanner comparison** — use the most common value across scanners by default, or deliberately compare against a chosen scanner.
- **Harmonisation review lists** — produce a prioritised list of differences for each scanner, split into Urgent, Important and Tidy-up items.
- **Manual rules** — record local standards or accepted differences without hard-coding those choices into the application.
- **Exports for review** — download printable/tickable HTML checklists, CSV review lists and SureExposure comparison grids.
- **Local persistence** — browser settings, manual rules and checklist progress can be retained locally on the device. The exports themselves are not kept: the app opens empty each time.
- **Save comparison** — downloads a copy of the app with the loaded exports and current settings built in. Opening that file shows the same comparison again, in the version of the app that saved it. It contains the protocol data from the exports, so treat it like the exports themselves.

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

Optional comparison controls can add scan projection radiographs (SPRs), monitoring scans (SureStart, S&S and S&V), injector information, scan timing/delays, scan direction (scans and SPRs), CFOV, cardiac/ECG settings, start/end positions, voice prompts, scan start (manual or automatic), D-FOV and reconstruction settings (kernel; SureIQ, recon process and filter; artefact reduction; slice thickness / interval). SureExposure and SureIQ presets also have dedicated comparison views.

Some fields in the export are never compared: values the scanner calculates (CTDIvol, DLP, breath-hold time, total scan time, scan range), image transfer, scan focus, recon interpolation, application type, Xact+, SPR display filter and comment, and a few SureStart and blank fields. The full list is in [`docs/rules.md`](docs/rules.md).

Protocol names are normalised for case, spacing and most punctuation, but the application does **not** guess that differently named protocols are renames of one another.

The full comparison behaviour and priority rules are documented in [`docs/rules.md`](docs/rules.md).

## Harmonisation review list

For each scanner the application can build a review list showing what differs from the selected comparison basis. Protocol changes are grouped by body part (Adult Head, Adult Neck and so on) and listed in the order the protocols appear on that scanner, so the list can be worked through at the console.

Current priority tiers are:

- **Urgent** — SD/noise-target differences greater than 20% from the target.
- **Important** — other acquisition or dose-relevant differences, including kV, mA/AEC behaviour, preset changes, collimation, pitch, rotation and series structure/type.
- **Tidy-up** — naming/spelling differences, missing or uncommon protocols, reconstruction differences and SPRs.

These priorities are product behaviour intended to support review, not a substitute for clinical judgement.

## Privacy and data handling

Protocol exports are parsed in the browser using a Web Worker. They are not sent to the hosting server. The app loads nothing from other websites; its fonts (IBM Plex, SIL Open Font License) are included in the repository.

The application has no required backend, account system or database. Manual rules and other local state are stored in the browser on the user's device.

Real scanner exports are intentionally not included in this repository.

## Validation

The parser has been cross-checked against **18 real Canon Aquilion exports** and produced identical parsed output to the independent reference implementation on all 18.

Current validated scope is Canon Aquilion Prime SP and Aquilion ONE 320 systems running V10.x software. Other vendors and other model/software generations should not be assumed equivalent without validation. Review lists have not been independently checked against every value on every scanner console.

## Build it yourself

The same application can be run on your own computer, or hosted on a server for access locally, across a LAN/intranet, or wherever you choose to serve it. There is no separate server-side edition.

Run the following Node.js commands to build the self-contained html file:

```bash
npm ci
npm run build
```

The build creates `dist/ct-protocol-harmonisation.html`, a self-contained HTML file that can be downloaded or opened directly. You can also serve the contents of `dist/` as a web root. No Node.js process is required once the build has completed.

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
src/fonts/             bundled IBM Plex fonts and licence
```


## Licence

CT Protocol Compare is free to use, study and modify for any non-commercial purpose under the [PolyForm Noncommercial License 1.0.0](LICENSE). Use by charities, educational institutions, public research and public health organisations (including NHS organisations) and government institutions counts as non-commercial, regardless of how they are funded. It is source-available rather than open source: commercial use, such as selling it or building it into a paid product or service, needs permission from the copyright holder.

The bundled IBM Plex fonts are licensed separately under the SIL Open Font License (see `src/fonts/`).

## Questions or feedback

If you want to discuss the tool, its behaviour or a potential change, please raise an issue in the repository.
