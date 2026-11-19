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
7. Push `main`. On the home Mac mini, a background deployment watcher detects the new GitHub `main` commit and updates the hosted CasaOS copy automatically.
8. Do not ask Em to perform deployment steps. Tell her what changed and what was checked; if the hosted copy does not update, investigate the local deployment watcher.

Do not make Em perform Git or deployment steps manually. On the home Mac mini, a local background watcher outside the repository monitors GitHub `main` and updates the CasaOS-hosted copy at https://ct.digitalhm.uk/. If that automation fails, investigate and report it rather than asking Em to deploy manually.

## Architecture

- `index.html` and `src/styles.css` — UI and presentation.
- `src/app.js` — browser UI/state/orchestration.
- `src/compare.js` — deterministic comparison and review-list engine.
- `src/parser.js` — Canon EP Export parser.
- `src/parser.worker.js` — Web Worker wrapper so parsing does not block the UI.
- `Dockerfile` — portable self-hosted build of the same `dist/` output.

The application has no required backend. Do not add server-side processing, accounts, databases or export uploads unless Em explicitly asks for a capability that requires them.

## Scientific guardrails

- Real scanner exports remain local. Never commit or upload them.
- Same input + options + code version should produce the same result regardless of hosting method.
- Local/Em-specific clinical standards belong in Manual rules, not universal hard-coded behaviour.
- Fix rules, not individual scanner/protocol instances.
- Parser/comparison changes need representative real-export validation. Ordinary UI changes do not require rerunning every historic export.
- Do not silently alter established comparison rules while refactoring UI or build infrastructure.

## Commands

- `npm run dev` — local development server.
- `npm run check` — syntax checks + production Vite build.
- `npm run build` — create `dist/`.
- `docker compose up -d --build` — local/self-hosted container.


## Documentation expectations

Keep the repository documentation useful to clinicians, technical reviewers and self-hosters. The README should explain what the application does and how its comparison model works before discussing installation. Keep private/home infrastructure details out of the repository. Do not invent contribution, licensing, governance or release policies that Em has not explicitly decided.
