# Public interactive demo

[Open the demo](https://happyloa.github.io/collab-edge/). This static Vite/React build is separate from the private Workers application. GitHub Pages serves it from `/collab-edge/`; no Cloudflare resource or Access bypass is added.

The demo supports editing, moving, assigning, dating, filtering, archiving and restoring sample cards. The simulated teammate edit uses the same pure mutation/conflict and event reducer functions as the application. Saving submits only the fields changed in the form, so edits to different fields merge. The draft deliberately holds an older revision, so a save that changes the same field as the teammate preserves the user's input and offers an explicit retry. The dialog names the teammate's new title, since the board behind it is hidden, and a refused save scrolls it up to the reason. It is a single-tab simulation, not a WebSocket session or proof of live multi-user behavior.

For actual two-browser WebSocket behavior, follow the [realtime collaboration walkthrough](realtime-walkthrough.md), which links the local workerd scenario, test results and production verification boundary.

The page also includes synchronized Alice/Bob video recordings from one passing local Playwright run. They show two separate accounts using the real local Worker, WebSocket, Durable Object and D1; local R2 is used for the attachment step. The recordings are prerecorded evidence, not live connections from GitHub Pages or authenticated production. Video files and posters live under `showcase/media/` and are published only with the static demo, not as Worker assets. Playback starts only when selected; the page does not auto-play or prefetch the videos.

Shared CSS gives the demo the same brief entrances, card hover feedback and dialog animation as the app. All motion honors `prefers-reduced-motion: reduce` and uses transforms/opacity without moving drag targets.

The interactive board's data lives in React state and resets on reload or Reset demo. That simulation uses no accounts, API requests, analytics, uploads or production data. Existing application card limits bound fixture mutations and the visible activity list retains only eight entries. Language and color theme preferences use the same non-sensitive cookies as the app. Fonts are self-hosted with the published site.

```sh
pnpm build:showcase
pnpm test:showcase
pnpm capture:demo
pnpm exec vite preview --config showcase/vite.config.ts --port 4173
```

Open `http://localhost:4173/collab-edge/`. Playwright checks conflict recovery, merging edits to different fields, form errors, dialog focus, archive/restore, recorded-video playback, reset, language and theme persistence, fonts, mobile overflow and absence of API/WebSocket calls. Screenshots go to ignored test artifacts. `pnpm capture:demo` runs only the collaboration scenario against fresh local workerd state; it rejects `E2E_BASE_URL` and replaces the static videos and posters after success. It does not use production data or Cloudflare R2 operations.

`.github/workflows/showcase.yml` builds and tests this static artifact, then publishes through the GitHub Pages deployment API. Pushes that only change documentation, tests or Worker configuration do not rebuild the demo; relevant app, shared source, assets and dependency changes still do. It has no Cloudflare credentials and does not deploy the Worker. Native Workers Builds remains the only Worker deployment path. Repository Settings → Pages uses GitHub Actions (`build_type: workflow`). The public repository uses the standard GitHub-hosted runner and Pages service, without a paid plan or custom domain.

References: [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages), [Pages API](https://docs.github.com/en/rest/pages/pages#create-a-github-pages-site).
