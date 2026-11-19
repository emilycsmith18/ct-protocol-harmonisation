# Claude Code instructions

This repository is the working source for **CT Protocol Compare**. Em should be able to work conversationally: ask for a change, have it implemented in the real application, and have the same live URL update after the change is pushed.

## Normal workflow

Unless Em explicitly asks for something different:

1. Work directly on `main`.
2. Make the smallest coherent source change that satisfies the request.
3. Read `docs/rules.md` before changing parsing, matching, comparison, priority or clinical behaviour.
4. Run `npm run check`.
5. For UI/interaction changes, use the local Vite app to check the affected behaviour in a browser when practical.
6. Commit with a concise message and push `main`.
7. Pushing `main` is the normal deployment trigger: Cloudflare Builds updates https://ct.digitalhm.uk/ and GitHub Actions publishes the `latest` container. Do not make Em deploy it manually once the repository integration is connected.
8. Tell Em what changed and whether the automated checks/deployment succeeded.

There is no staging site or release branch. Do not introduce one unless Em asks for it.

## Architecture

- `index.html` and `src/styles.css` — UI and presentation.
- `src/app.js` — browser UI/state/orchestration.
- `src/compare.js` — deterministic comparison and review-list engine.
- `src/parser.js` — Canon EP Export parser.
- `src/parser.worker.js` — Web Worker wrapper so parsing does not block the UI.
- `cloudflare.config.ts` — hosted `ct.digitalhm.uk` deployment only; application code must not depend on Cloudflare.
- `Dockerfile` — self-hosted build of the same `dist/` output.

The application has no required backend. Do not add server-side processing, accounts, databases or export uploads unless Em explicitly asks for a capability that requires them.

## Scientific guardrails

- Real scanner exports remain local. Never commit or upload them.
- Same input + options + code version should produce the same result regardless of hosting method.
- Local/Em-specific clinical standards belong in Manual rules, not universal hard-coded behaviour.
- Fix rules, not individual scanner/protocol instances.
- Parser/comparison changes need representative real-export validation. Ordinary UI changes do not require rerunning every historic export.
- Do not silently alter established comparison rules while refactoring UI or build infrastructure.

## Build and hosting

- `npm run dev` — local development server.
- `npm run check` — syntax checks + production Vite build.
- `npm run build` — create `dist/`.
- `npm run deploy` — manual Cloudflare fallback only; normal hosted deployment is Cloudflare Builds after push.
- `docker compose up -d --build` — local/self-hosted container.

The Cloudflare-hosted site, Docker image and static self-hosted build must all come from the same source and behave equivalently.
