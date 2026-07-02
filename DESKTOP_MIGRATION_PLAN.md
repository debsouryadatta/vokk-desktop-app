# VOKK Desktop Migration Plan

## Goal

Turn VOKK from a web app with Docker/Postgres/Redis/API routes into a downloadable Electron desktop app that runs locally on the user's machine.

The app should use:

- Electron + TypeScript for the desktop shell and local services.
- React + TypeScript + Tailwind for the renderer UI.
- Node.js inside Electron for filesystem access, media jobs, child processes, and local app services.
- Local storage only: SQLite + filesystem + small JSON settings under `.vokk`.
- Codex CLI for AI edit-planning calls, configured by the user.
- Local Remotion/FFmpeg rendering on the user's machine.

## Current App

- `apps/web`: Next.js app, auth pages, dashboard, editor, API routes, Remotion preview.
- `apps/worker`: BullMQ worker for processing and export jobs.
- `packages/shared`: shared types, Prisma/Postgres data access, queue helpers, AI helpers, FFmpeg helpers.
- `data`: local uploads/exports/cache/music seed data.
- Infrastructure today: Docker Postgres, Docker Redis, Prisma, BullMQ, NextAuth, OpenAI API, AssemblyAI API, Pexels API.

## Target Shape

```text
apps/desktop
  main/        Electron main process, IPC, local services
  preload/     typed safe bridge exposed to React
  renderer/    React + TypeScript + Tailwind app

packages/core
  pure project/editor types and business logic

packages/local
  SQLite store, filesystem store, media paths, job runner

packages/render
  Remotion compositions, local render/export helpers

resources
  bundled music, app icons, default presets, seed manifests
```

## Storage Decision

Use a hybrid local model:

- SQLite for project metadata, timelines, captions, scenes, cuts, overlays, music selections, render status, job history, and app indexes.
- Filesystem for large files: source videos, proxies, thumbnails, waveform images, B-roll files, custom uploads, exports, render cache, bundled music.
- JSON only for small settings: window state, theme, chosen library path, Codex CLI path, recent projects, feature flags.
- Optional `.vokkproject` export format: a portable project folder or zip containing a JSON manifest plus media files.

Do not store real project state only in JSON. It will get fragile as edits, search, migrations, and concurrent job updates grow.

App home:

- Use `.vokk` as the single app-owned local home.
- macOS/Linux default: `$HOME/.vokk`
- Windows default: `%USERPROFILE%\.vokk`
- Do not create a separate visible `Vokk` folder.
- Do not split internal app data and user-facing files across separate roots.
- Allow override through first-run setup and `VOKK_HOME`.
- Keep internal DB, settings, logs, job history, projects, media, exports, cache, temporary files, and backups inside `.vokk`.
- Keep user-facing library items such as imported videos, downloaded music, generated media, and exports inside `.vokk` too.
- The desktop app is the primary interface for browsing projects, media, exports, logs, backups, cleanup, and restore, so users should not need to inspect the hidden folder directly.
- Add clear in-app actions for "show export", "open project media", "backup", "restore", and "cleanup storage".
- Use Electron `userData` only for Electron/Chromium profile internals if needed.
- If needed, set Electron `userData` to `.vokk/electron-profile` before app ready.

Recommended locations inside `.vokk`:

- DB: `.vokk/db/vokk.sqlite`
- DB WAL/shm files: `.vokk/db/`
- Small settings: `.vokk/config/settings.json`
- Logs: `.vokk/logs/`
- Projects: `.vokk/projects/<projectId>/`
- Bundled or downloaded music: `.vokk/music/`
- User-facing exports: `.vokk/exports/`
- User-facing library index: SQLite rows pointing to files under `.vokk/projects`, `.vokk/music`, and `.vokk/exports`
- Render/download cache: `.vokk/cache/`
- Temporary files: `.vokk/tmp/`
- Backups: `.vokk/backups/`
- Bundled read-only assets: Electron `resources`

SQLite settings:

- Enable WAL mode.
- Use migrations with versioned SQL files applied at app startup.
- Store only paths and metadata in SQLite, not video/audio blobs.
- Keep project deletes transactional: remove DB rows, then remove project folders safely.
- Add backup/export/restore commands that copy the SQLite DB with its WAL state handled correctly.

Database access:

- Use direct SQL with prepared statements for normal app data access.
- Use direct SQLite in a main-process service or worker thread.
- Prefer Node/Electron built-in `node:sqlite` when the target Electron version supports it.
- Avoid native SQLite npm addons unless `node:sqlite` becomes insufficient.
- Keep all SQL inside `packages/local` repository modules.
- Do not expose SQL or database handles to the renderer.
- Use typed method boundaries such as `projectRepo.create`, `timelineRepo.updateCaption`, and `jobRepo.markProgress`.
- Keep SQL files versioned for migrations and review.
- Validate inputs before SQL and map rows to TypeScript domain types after SQL.
- Add query tests for every repository method that changes project state.
- Keep Prisma out of the packaged desktop runtime unless a later benchmark proves the dependency cost is worth it.

## Why SQLite

- Desktop apps commonly use embedded local databases for durable app state.
- SQLite is serverless and zero-configuration, so users do not need Postgres, Docker, or a background database service.
- It supports transactions, migrations, indexing, and relational queries that VOKK needs for projects, scenes, captions, cuts, overlays, and render jobs.
- JSON is still good for small preferences, but not for the main editor data.

## Why Direct SQL

- Popular desktop apps commonly embed SQLite directly or through a thin app-owned database layer.
- Direct SQL keeps the packaged app smaller and avoids ORM/runtime adapter issues.
- SQLite-specific features are easier to use directly: WAL, pragmas, migrations, backup API, indexes, FTS, and query plans.
- The schema stays visible and reviewable in `.sql` migration files.
- The code stays clean by centralizing SQL in repositories instead of scattering queries through services or UI.
- Prisma is useful for server apps, but it is not the default desktop-app pattern for local SQLite storage.

## Electron Architecture

- Main process owns all privileged work: filesystem, SQLite, child processes, Codex CLI, Remotion renders, FFmpeg, downloads, and OS dialogs.
- Renderer is UI-only. No direct Node.js access.
- Preload exposes a small typed API through `contextBridge`.
- Package the Electron main process as CommonJS and load local storage/render modules lazily so native `.app` startup is fast and does not execute TypeScript from workspace packages.
- IPC methods are request/response for commands and event streams for job progress.
- Use custom protocols or safe local media URLs for previews; avoid exposing raw filesystem access broadly.
- Use one local job runner with concurrency limits instead of Redis/BullMQ.
- Heavy jobs run in worker threads or child processes so the UI stays responsive.

Security baseline:

- `nodeIntegration: false`
- `contextIsolation: true`
- `sandbox: true` where possible
- restrictive Content Security Policy
- validate every IPC payload
- validate IPC sender/frame
- only trust IPC from the packaged renderer file or the configured dev renderer origin
- reject malformed IDs, invalid presets, non-finite numbers, overlong captions, and overlong transcripts before storage
- validate music media paths against seeded local library rows before preview or export
- block random navigation and new windows
- deny renderer permission requests and permission checks by default
- block renderer remote network requests by default; packaged mode only allows local app protocols, while dev mode also allows the configured Vite renderer origin
- open external links only after URL validation
- no secrets in renderer state

## Build Tooling

Recommended stack:

- `electron-vite` or Vite-based Electron setup for fast Electron + React + TypeScript development.
- `electron-builder` for DMG, NSIS, AppImage/DEB packaging and future auto-updates.
- Tailwind for the renderer UI.
- Playwright for renderer and desktop smoke tests.
- TypeScript project references across packages.

Distribution targets:

- macOS: signed and notarized DMG.
- Windows: signed NSIS installer.
- Linux: AppImage first, DEB later if needed.
- Auto-update later, after signing and release hosting are stable.

## Local App Services

Replace each web API route with a main-process service:

- `projectService`: create/list/open/delete projects.
- `mediaService`: import source videos, copy assets, resolve media URLs, generate thumbnails.
- `timelineService`: update captions, scenes, cuts, overlays, settings.
- `jobService`: queue, cancel, retry, and report local jobs.
- `renderService`: Remotion bundle, select composition, render/export.
- `codexService`: detect/configure Codex CLI, run prompts, parse output.
- `assetService`: bundled music, local user assets, optional stock providers later.
- `settingsService`: local settings, library path, diagnostics.

## Jobs

Remove Redis and BullMQ.

Use an in-process queue with persisted job rows in SQLite:

- `process_video`
- `generate_transcript`
- `generate_draft`
- `auto_broll`
- `render_export`
- `create_thumbnail`

Job behavior:

- one export at a time by default
- progress stored in SQLite
- progress streamed to renderer through IPC
- cancellation support
- crash recovery on next app launch
- failed jobs show clear local diagnostics

## AI And Codex CLI

Remove direct OpenAI API calls from the app.

Codex CLI integration plan:

- First-run setup checks whether `codex` is installed.
- Run `codex --version` and `codex doctor --json` for diagnostics.
- Ask the user to log in with `codex login` outside or through an app-launched terminal.
- Do not store Codex auth files or tokens in VOKK.
- Store only the Codex executable path and user preferences.
- Use `codex exec --json --ephemeral` for non-interactive edit-planning jobs.
- Use `--output-schema` for structured results like scenes, B-roll plans, captions cleanup, hooks, titles, and review notes.
- Send transcript/project JSON through stdin or temporary local files.
- Keep Codex sandbox permissions minimal.
- Keep every Codex request and parsed response in the project audit log.

Important boundary:

- Codex CLI should plan and revise edit decisions.
- Deterministic media work stays local: FFmpeg, Remotion, thumbnail extraction, waveform generation.
- Speech-to-text needs a local transcription option because Codex CLI is not a timestamped ASR engine.

## Transcription

Remove AssemblyAI as the default path.

Local transcription options:

- Phase 1: allow manual local transcript import from pasted plain text, SRT, or VTT. This is implemented in the desktop app and writes captions directly to local SQLite.
- Phase 2: add a local Whisper/whisper.cpp based transcription engine with word timestamps.
- Phase 3: optional user-configured external providers, clearly marked as not local-only.

## Remotion And FFmpeg

Keep Remotion, but run everything locally.

Changes needed:

- Move Remotion compositions out of `apps/web` into `packages/render`.
- Stop depending on Next.js API media URLs during render.
- Prefer absolute local file URLs for original video, music, B-roll, and overlays.
- If Remotion/Chrome needs HTTP assets, start a temporary localhost-only static server with a random token during render. This is still local, not a cloud backend.
- Use `@remotion/bundler`, `@remotion/renderer`, and local output paths.
- Keep FFmpeg fallback export.
- Ensure FFmpeg/FFprobe binaries are packaged or downloaded at install/first-run with clear progress.
- Add render diagnostics: missing codec, missing Chrome, missing FFmpeg, low disk space, permission errors.

## Music And Assets

- Move bundled music into Electron `resources/music`.
- Keep `manifest.json`, `CREDITS.md`, and license metadata.
- On first launch, seed music rows into SQLite.
- Copy or download user-editable music packs into `.vokk/music/`.
- Allow optional future asset packs inside `.vokk/music/` or `.vokk/projects/<projectId>/assets/`.
- Keep attribution visible in export metadata/credits UI.

## Auth And Users

Remove NextAuth and web signup/login.

Desktop replacement:

- no account required for local use
- optional local profile name only
- optional app lock later using OS secure storage
- no server sessions
- no cookies needed for core app state

## UI Migration

Keep the product flow, simplify the shell:

- dashboard: recent local projects and library status
- new project: import video, choose preset, choose output ratio
- editor: preview, timeline, captions, scenes, trim, audio, brand
- jobs drawer: processing/export progress and logs
- settings: `.vokk` home, Codex CLI, local transcription, render settings, storage cleanup

UI changes:

- Replace Next navigation with React Router.
- Replace route fetches with typed IPC client calls.
- Replace auth screens with first-run setup/settings.
- Tailwind is wired into the Electron renderer through Vite. Continue moving stable layout pieces into utilities while keeping app-specific editor controls in a small CSS layer.
- Keep existing Remotion preview components where possible.

## API Route Migration Map

- `/api/projects/create` -> `projectService.createProject`
- `/api/projects/[id]` -> `projectService.get/delete`
- `/api/projects/[id]/upload` -> `mediaService.importOriginal`
- `/api/projects/[id]/status` -> `projectService.getBundle`
- `/api/projects/[id]/settings` -> `timelineService.updateSettings`
- `/api/projects/[id]/captions` -> `timelineService.listCaptions`
- `/api/projects/[id]/captions/[captionId]` -> `timelineService.updateCaption`
- `/api/projects/[id]/scenes` -> `timelineService.listScenes`
- `/api/projects/[id]/scenes/[sceneId]` -> `timelineService.updateScene`
- `/api/projects/[id]/cuts` -> `timelineService.updateCuts`
- `/api/projects/[id]/assets/search` -> `assetService.search`
- `/api/projects/[id]/assets/apply` -> `assetService.applyToScene`
- `/api/projects/[id]/assets/upload` -> `mediaService.importCustomAsset`
- `/api/projects/[id]/broll/auto` -> `codexService.planBroll` + `assetService.apply`
- `/api/projects/[id]/regenerate` -> `codexService.regenerateLayer`
- `/api/projects/[id]/export` -> `renderService.enqueueExport`
- `/api/projects/[id]/media/[asset]` -> `mediaService.resolveUrl`
- `/api/assets/music` -> `assetService.listMusic`
- `/api/auth/*` -> remove

## Package Migration

Remove:

- Next.js server runtime
- NextAuth
- Prisma runtime/client for the desktop app
- PostgreSQL
- Redis
- BullMQ
- Docker dependency for normal app use
- direct OpenAI and AssemblyAI app calls

Add:

- Electron
- Vite/electron-vite
- Tailwind
- direct SQLite access through `node:sqlite`
- typed repository modules with prepared SQL statements
- versioned SQL migration tooling
- Electron packaging/signing tooling
- local worker/job utilities
- local transcription dependency when chosen

## Migration Phases

### Phase 1: Desktop Foundation

- Add `apps/desktop`.
- Start Electron main/preload/renderer.
- Add React Router + Tailwind.
- Add typed IPC pattern.
- Add settings store and first-run setup.
- Add app packaging skeleton.

### Phase 2: Local Storage

- Add SQLite schema and migrations.
- Translate existing Prisma models into SQLite DDL.
- Add direct-SQL repositories with prepared statements.
- Add repository tests against temporary SQLite databases.
- Add startup migrator for packaged app installs.
- Move data access into `packages/local`.
- Seed caption styles, brand defaults, and music metadata.
- Add `.vokk` filesystem layout.
- Add import/export/backup commands.

### Phase 3: Renderer Port

- Move dashboard/new-project/editor UI from Next to React renderer.
- Replace `fetch("/api/...")` with typed IPC calls.
- Remove login/signup flow.
- Keep current editor behavior working locally.

### Phase 4: Local Jobs

- Replace BullMQ worker with local persisted queue.
- Port video processing job.
- Port thumbnails, waveform, captions, scenes, cuts, overlays.
- Add job progress, cancellation, retry, and crash recovery.

### Phase 5: Codex CLI AI Layer

- Add Codex CLI setup screen.
- Add diagnostics and version checks.
- Replace `segmentScenesWithOpenAI` with Codex CLI structured output.
- Replace regenerate and B-roll planning with Codex CLI prompts.
- Store prompt/response audit logs per project.

### Phase 6: Transcription

- Add manual transcript import first.
- Add local Whisper/whisper.cpp transcription with word timestamps.
- Keep current fallback captions for unsupported machines.

### Phase 7: Local Rendering

- Move Remotion compositions to `packages/render`.
- Render from local file paths.
- Add export queue and progress.
- Keep FFmpeg fallback.
- Package or first-run install FFmpeg/FFprobe as needed.

### Phase 8: Packaging And Release

- Build macOS, Windows, and Linux installers.
- Add app icons and installer branding.
- Add macOS signing/notarization.
- Add Windows signing.
- Add release smoke tests.
- Add auto-update only after signing and hosting are ready.

## Data Model

Keep these core tables:

- `projects`
- `transcripts`
- `captions`
- `caption_styles`
- `scenes`
- `overlays`
- `cuts`
- `zoom_keyframes`
- `brand_kits`
- `music_tracks`
- `saved_assets`
- `sound_effect_cues`
- `jobs`
- `settings`
- `audit_logs`

Drop web-auth tables:

- `users`
- `accounts`
- `sessions`
- `verification_tokens`

## Filesystem Layout

```text
.vokk/
  config/
    settings.json
  db/
    vokk.sqlite
    migrations/
  projects/
    <projectId>/
      original/
      assets/
        broll/
        custom/
      cache/
        frames/
        waveform/
        remotion/
      exports/
      logs/
      project.vokkproject.json
  music/
    bundled/
    downloaded/
  exports/
  cache/
    render/
    downloads/
  logs/
  tmp/
  backups/
  electron-profile/
```

There should be no sibling `Vokk/` folder. All local files belong under `.vokk`; the renderer should expose the library, export list, storage usage, logs, and cleanup controls in-app.

## Testing

- Unit tests for project/timeline/storage logic.
- SQLite migration tests.
- IPC contract tests.
- Job runner tests for progress, failure, retry, and cancellation.
- Renderer tests for dashboard/editor/settings.
- Desktop smoke tests with Playwright or Spectron-style Electron runner.
- Desktop smoke captures dashboard/editor screenshots and checks key layout regions are visible and non-blank.
- Export smoke test with a short fixture video.
- Packaged app smoke test on macOS and Windows before release.
- Current packaged macOS smoke command: run `npm run package:dir`, then `npm run desktop:smoke:packaged` to exercise the packaged `VOKK.app` executable with sample upload import, local transcript import, Codex CLI, export, backup, restore, cleanup, and delete.
- Desktop smoke relaunches with the same `.vokk` before delete and verifies the project, caption edit, music choice, Codex plan, export path, and storage stats persist across app restart.
- Desktop smoke verifies exported MP4s live inside `.vokk/exports/` and project deletion removes the exported MP4 to avoid orphaned local files.
- Settings includes an in-app export library so users can inspect recent local exports without browsing `.vokk` manually; smoke verifies the rendered MP4 appears there.
- Export completion notices include an in-app "Show export" action, while `revealPath` still rejects paths outside `.vokk`; smoke verifies both the affordance and the boundary.
- `@vokk/core` builds to `dist` before desktop build/package so packaged Electron never loads TypeScript from `node_modules`.
- Electron Builder excludes TypeScript source files from packaged `node_modules`; smoke tests verify `@vokk/core` is loaded from `dist`.
- `npm run desktop:audit:packaged` verifies package size budgets, one Electron locale, five starter tracks, no unexpected TS/source-map files, and no Prisma/OpenAI/Redis/Postgres/Next/BullMQ runtime files.
- Packaged Remotion keeps native/runtime packages that must execute from disk in `app.asar.unpacked` (`@remotion/*`, `remotion`, `@esbuild/*`, `esbuild`, React runtime, and `mediabunny`); the audit allows this while keeping the full app under the size budget.
- `npm run desktop:package:mac` creates an unsigned local-test macOS DMG, and `npm run desktop:audit:mac-dmg` verifies the downloadable DMG artifact exists with a sane size.
- SQLite startup now applies versioned migrations, stores `PRAGMA user_version`, records rows in `local_migrations`, and writes applied SQL under `.vokk/db/migrations`.
- SQLite migration `002_cuts` adds local manual cuts. The editor can add, apply/unapply, persist, and delete cuts locally; smoke verifies cut rows, logs, migration files, restart persistence, and a shortened Remotion export duration.
- The Draft panel can add manual caption chunks and merge a caption with the next chunk through typed IPC and direct SQLite transactions; smoke verifies local persistence, reindexing, backup/restore, restart persistence, and malformed payload rejection.
- The editor preview skips over applied cuts using the same shared cut timeline logic as export. Mutation IPC returns fresh `vokk-media://` URLs so local previews do not disappear after caption, transcript, music, or cut edits.
- Local video import probes source duration before copying into `.vokk`, stores `duration_seconds` in SQLite, and rejects invalid media before a bogus ready project can be created; smoke covers real sample uploads and an invalid sample fixture.
- Settings can restore the latest `.vokk/backups/vokk-*.sqlite` backup. Backup creation checkpoints WAL, writes through a validated `.part` file, and renames only after the SQLite copy is readable. Restore validates the backup shape, creates a validated `pre-restore-*` safety backup, clears SQLite sidecars, restores the DB, reruns migrations, and smoke verifies a changed caption returns to the backed-up value.
- Window bounds are stored as small JSON under `.vokk/config/window-state.json`; smoke verifies the file is written and restored with sane dimensions.
- Codex CLI child processes are tracked and terminated on app quit. `npm run desktop:smoke:codex-cleanup` verifies a slow Codex process does not survive app shutdown.
- Local exports receive Remotion cancellation and FFmpeg abort signals on app quit. `npm run desktop:smoke:export-cleanup` starts an export, closes the app, and verifies no export process survives.
- Local exports write first to `.vokk/tmp/exports/*.part.mp4` and move into `.vokk/exports` only after success, so cancelled or failed renders do not publish partial MP4s or overwrite the previous good export.
- Local exports can be cancelled from the editor UI. Cancellation aborts the local render, returns the project to `ready`, records `Export cancelled`, removes temp files, and desktop smoke verifies the flow before running a full export.
- Local exports show visible live progress in the editor header and health strip, so longer on-device renders do not look stuck while Remotion/FFmpeg is working.
- Main-process IPC handlers reject calls that do not come from the trusted VOKK renderer, and packaged smoke verifies the app still works with this guard.
- Electron session guards deny renderer permissions and block remote network requests; smoke verifies a renderer fetch to `https://example.com` is rejected.
- The app uses a single-instance lock and focuses the existing VOKK window when a second instance is opened.
- Desktop smoke tests include malformed IPC payload checks for non-finite style values, overlong captions, overlong transcripts, and invalid project IDs.

## Risks

- Remotion local rendering may need special media URL handling in packaged Electron.
- SQLite driver, FFmpeg, and Whisper/native binaries need per-platform packaging checks.
- Codex CLI output must be schema-validated and resilient to failures.
- Codex CLI is not a replacement for timestamped transcription.
- `.vokk` can grow large, so cleanup, backup, and storage-location settings must be clear.
- Because `.vokk` is hidden, export/open-folder actions inside the app must be obvious.
- Code signing/notarization can block smooth downloads if postponed too long.
- Music licensing/attribution must stay visible.
- Packaged builds include a smaller five-track starter music pack to keep downloads lighter; the full repo music library can become optional local packs later.
- Packaged builds keep only the English Electron locale by default; add more `electronLanguages` only when localization is needed.

## Acceptance Criteria

- App installs and opens without Docker, Postgres, Redis, or a web server.
- App creates and uses a local `.vokk` app home by default.
- User can override `.vokk` location during setup if needed.
- DB, settings, logs, projects, media, exports, cache, and backups all live under `.vokk`.
- MP4 exports are written to `.vokk/exports/` so the app has one user-facing export library.
- The desktop state exposes recent `.vokk/exports/*.mp4` files with size, timestamp, path, and linked project metadata.
- User can import a video and create a project locally.
- Project state persists after app restart.
- Captions/scenes/cuts/audio settings edit locally.
- Applied cuts are reflected in local preview playback and passed into local Remotion exports as playback segments, with captions remapped onto the edited output timeline.
- Codex CLI setup is visible and diagnosable.
- No direct OpenAI or AssemblyAI app API keys are required.
- Remotion export renders locally to MP4.
- Bundled music appears in the music picker.
- App can be packaged for macOS and Windows.
- Existing web app can be removed after parity is reached.

## Research Notes

- Electron recommends `userData` for app configuration, but warns against putting large files there because some environments back it up to cloud storage.
- OS-standard app data locations are `Application Support` on macOS, AppData on Windows, and XDG folders on Linux.
- This plan intentionally uses one `.vokk` app home instead of OS app-data plus a visible media library.
- For this product, `.vokk` is the chosen app home because the desktop UI will own browsing, cleanup, export access, logs, backup, and restore.
- Keeping everything under `.vokk` makes local-only data ownership simple: one root to move, back up, inspect, or delete.
- Electron security guidance recommends context isolation, sandboxing, restrictive CSP, safe navigation, and careful IPC.
- SQLite is a good local application file format for cross-platform, transactional, queryable desktop app state.
- SQLite WAL mode improves local read/write concurrency, which fits a desktop app with UI reads and background job writes.
- JSON stores like `electron-store` are best for small settings, not large project databases.
- Direct SQLite access is common in desktop apps; the usual pattern is an embedded SQLite layer or app-owned wrapper, not a server-style ORM.
- Chromium has its own SQLite abstraction layer and talks about compiled SQL statements and query plans.
- Signal Desktop uses SQLCipher/SQLite through an app-owned prepared-SQL layer.
- VS Code stores desktop/workspace state in `state.vscdb`, a SQLite database.
- Firefox's Places system is one example of a popular app moving history/bookmark state to SQLite for performance, reliability, and flexibility.
- `node:sqlite` avoids Electron native-addon rebuild issues while preserving direct prepared SQL.

Useful references:

- [Electron app paths](https://www.electronjs.org/docs/latest/api/app)
- [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security)
- [Electron context isolation](https://www.electronjs.org/docs/latest/tutorial/context-isolation)
- [SQLite as an application file format](https://www.sqlite.org/appfileformat.html)
- [SQLite file format](https://www.sqlite.org/fileformat.html)
- [Signal SQLCipher SQLite project](https://github.com/signalapp/sqlcipher)
- Remotion supports Node.js server-side rendering APIs, so rendering can run on the user's machine.
- Remotion v4 bundles lightweight FFmpeg, but packaging and first-run checks still need testing.
- Codex CLI supports non-interactive `codex exec`, JSONL output, and structured output schemas.

Sources:

- [Electron app paths](https://www.electronjs.org/docs/latest/api/app)
- [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security)
- [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)
- [Apple filesystem domains](https://developer.apple.com/library/archive/documentation/FileManagement/Conceptual/FileSystemProgrammingGuide/FileSystemOverview/FileSystemOverview.html)
- [XDG base directory specification](https://specifications.freedesktop.org/basedir-spec/0.8/)
- [Windows ApplicationData](https://learn.microsoft.com/en-us/uwp/api/windows.storage.applicationdata)
- [SQLite application file format](https://www.sqlite.org/appfileformat.html)
- [SQLite WAL](https://www.sqlite.org/wal.html)
- [electron-store notes](https://github.com/sindresorhus/electron-store)
- [SQLite appropriate uses](https://www.sqlite.org/whentouse.html)
- [Chromium SQLite abstraction layer](https://chromium.googlesource.com/chromium/src.git/+/7b2b9545077d9f294b5ecdcd58d9c8ec3fc0b992/sql/)
- [Signal Desktop SQL source](https://raw.githubusercontent.com/signalapp/Signal-Desktop/development/ts/sql/Server.node.ts)
- [VS Code state.vscdb issue](https://github.com/microsoft/vscode/issues/93428)
- [Node SQLite](https://nodejs.org/api/sqlite.html)
- [Firefox Places storage rationale](https://firefox-source-docs.mozilla.org/browser/places/index.html)
- [Remotion SSR APIs](https://www.remotion.dev/docs/ssr-node)
- [Remotion renderMedia](https://www.remotion.dev/docs/renderer/render-media)
- [Remotion FFmpeg](https://www.remotion.dev/docs/ffmpeg)
- [Codex non-interactive mode](https://developers.openai.com/codex/noninteractive)
- [electron-builder auto-update](https://www.electron.build/docs/features/auto-update/)
- [Electron Forge macOS signing](https://www.electronforge.io/guides/code-signing/code-signing-macos)
