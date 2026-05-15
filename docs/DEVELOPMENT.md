# Development Guide

## Prerequisites

- Node.js compatible with the lockfile and Next.js 16.
- npm.
- Rust and Cargo for Tauri builds.
- Tauri system prerequisites for your operating system.

On Windows, desktop commands use `set ...&&` syntax in `package.json`.

## Install

```bash
npm install
```

## Web Development

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

## Desktop Development

```bash
npm run desktop:dev
```

For the desktop-targeted web server:

```bash
npm run dev:desktop-web
```

## Build

```bash
npm run desktop:build
```

This runs:

1. `npm run build`
2. `npm run desktop:prepare`
3. `tauri build`

## Checks

```bash
npm run lint
npx tsc --noEmit --pretty false
npm run desktop:check
```

If full lint reports unrelated generated or legacy files, run targeted ESLint against the files you changed and document the remaining warnings.

## Project Layout

| Path | Purpose |
| --- | --- |
| `src/app` | Next.js routes and API routes. |
| `src/components` | React UI components. |
| `src/hooks` | Client hooks for addons, playback, lists, preferences, and storage. |
| `src/lib` | Shared app logic and server helpers. |
| `src-tauri` | Tauri desktop backend, config, Rust commands, and resources. |
| `player` | Standalone/player UI code reused by desktop playback flows. |
| `scripts/desktop` | Desktop runtime preparation scripts. |
| `docs` | User and maintainer documentation. |

## Next.js Version Note

This project uses Next.js 16 with breaking changes. Before changing Next.js APIs, route conventions, caching behavior, or build assumptions, read the relevant guide under:

```text
node_modules/next/dist/docs/
```

## Desktop Runtime Resources

The desktop player depends on mpv/libmpv resources under:

```text
src-tauri/resources/mpv
```

The desktop prepare script should preserve these resources before the final Tauri build.

## App Storage

Local app storage is handled through the app storage API and desktop helpers. On Windows, the backing file is typically:

```text
%LOCALAPPDATA%\MediaHoard-EX\app-storage.json
```

Supabase sync can mirror supported storage keys when configured.
