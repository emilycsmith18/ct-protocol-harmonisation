# Claude Code instructions

This repository is the working source for **CT Protocol Compare**. Em works on it conversationally: ask for a change, have it implemented in the real application, checked, committed and pushed.

## Normal workflow

Unless Em explicitly asks for something different:

1. Work directly on `main`.
2. Make the smallest coherent source change that satisfies the request.
3. Read `docs/rules.md` before changing parsing, matching, comparison, priority or clinical behaviour.
4. Run `npm run check`.
5. For UI/interaction changes, check the affected behaviour in the local Vite app when practical.
6. Commit with a concise message and push `main`.
7. Do not ask Em to perform deployment steps. Tell her what changed and what was checked.

Builds and releases run on GitHub Actions (`.github/workflows/build.yml`). `npm run build` produces one self-contained file, `dist/ct-protocol-harmonisation.html` (scripts, styles, parser worker and fonts inlined). Each published GitHub release attaches that file for download; the online version is GitHub Pages, deployed from releases once the `PAGES_ENABLED` repository variable is `true`. There is no Docker build and `dist/` is not committed. A push to `main` does not update the online version; a release does. The version shown in the app comes from the Git tag at build time (`git describe`), so a release tagged `v0.2.0` shows `v0.2.0`; keep `package.json`'s version in step with the latest release.

Do not make Em perform Git or deployment steps manually.

If GitHub access appears to be broken, verify it before asking Em to authenticate: run `gh auth status -h github.com` and test the repository remote (for example `git ls-remote origin refs/heads/main`). Do not infer an expired login from a single failed command.

## Current architecture — not a constraint

The current implementation is:

- `index.html` and `src/styles.css` — UI and presentation.
- `src/app.js` — browser UI/state/orchestration.
- `src/compare.js` — comparison and review-list engine.
- `src/parser.js` — Canon EP Export parser.
- `src/parser.worker.js` — Web Worker wrapper so parsing does not block the UI.
- `src/fonts/` — bundled IBM Plex fonts, so the app loads nothing from other websites.
- `vite.config.js` — inlines everything into the single output file.

This is the **current baseline, not a permanent architectural rule**. The project is expected to develop and grow. If Em asks for, or a requested feature genuinely benefits from, a different frontend structure, backend, API, database, account system, shared storage, different deployment model or other architectural change, assess it on its merits and evolve the project accordingly. Do not preserve today's architecture merely because it is documented here.

Prefer the simplest architecture that meets the current need, but do not let previous implementation decisions constrain useful future development.

## Scientific integrity while the project evolves

These points are safeguards against accidental or unexplained changes, **not restrictions on deliberate product development**:

- Real scanner exports remain local unless Em deliberately decides to introduce a different, appropriately considered data-handling model. Never commit real exports to Git.
- For a given released code version, the same inputs and options should produce the same comparison result regardless of hosting method.
- Current local/project-specific standards are handled through Manual rules; that model can change if Em deliberately redesigns how standards should be represented.
- Prefer solving comparison behaviour systematically rather than special-casing an individual scanner/protocol, unless there is a genuine product reason to model an exception explicitly.
- Parser/comparison changes need representative real-export validation. The validation approach itself can grow as the project expands to new scanners, vendors, exports or workflows. Ordinary UI changes do not require rerunning every historic export.
- Do not **silently** alter established comparison or clinical behaviour as a side-effect of unrelated refactoring. If Em intentionally wants that behaviour changed, make the change, explain it and validate it appropriately.

Nothing in this file should be treated as a reason to refuse or avoid a sensible evolution of the product. When a requested change conflicts with an old assumption, revisit the assumption rather than forcing the new requirement into the old design.

## Commands

- `npm run dev` — local development server.
- `npm run check` — syntax checks + production Vite build.
- `npm run build` — create `dist/`.


## Documentation expectations

Keep the repository documentation useful to clinicians, technical reviewers and self-hosters. The README should explain what the application does and how its comparison model works before discussing installation. Keep private/home infrastructure details out of the repository. Do not invent contribution, licensing, governance or release policies that Em has not explicitly decided.
