# MediaHoard-EX

MediaHoard-EX is a desktop-first media hub built with Next.js and Tauri. It lets you install Stremio/Nuvio-compatible addons, organize addon catalogs into custom lists, search across installed metadata providers, and play streams through the bundled Goblin Player/libmpv runtime or an external player.

> MediaHoard-EX does not provide media content. You choose and configure your own compatible addons, accounts, and services.

## Highlights

- Stremio-compatible addon installation from manifest URLs.
- Recommended addon cards for AIOMetadata, AIOStreams, AIOManager, and upcoming MediaHoard tooling.
- Movies, TV, home, browse, search, detail, lists, addon, playback, and settings flows.
- Continue Watching with resume state, next-episode markers, and optional auto-play next episode.
- Desktop playback through Tauri, Goblin Player, mpv/libmpv resources, and external browser-safe fallbacks.
- Optional Supabase sync for app storage across devices.
- Theme and playback preferences stored locally, with optional cloud sync.

## Tech Stack

- Next.js 16 with React 19 and Tailwind CSS 4.
- Tauri 2 desktop shell.
- Rust backend commands for native app storage, playback integration, and browser opening.
- libmpv/mpv runtime resources prepared during desktop builds.

## Quick Start

Install dependencies:

```bash
npm install
```

Run the web app:

```bash
npm run dev
```

Run the desktop app in development:

```bash
npm run desktop:dev
```

Build the desktop installer:

```bash
npm run desktop:build
```

The desktop build runs the Next.js build, prepares the desktop runtime resources, and then runs the Tauri build.

## Useful Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Next.js dev server. |
| `npm run dev:desktop-web` | Start the desktop-targeted Next.js dev server on `127.0.0.1:3000`. |
| `npm run build` | Build the Next.js app. |
| `npm run lint` | Run ESLint. |
| `npm run desktop:dev` | Run Tauri in development mode. |
| `npm run desktop:prepare` | Prepare desktop runtime resources. |
| `npm run desktop:build` | Build the final Tauri desktop bundle/installer. |
| `npm run desktop:check` | Run Rust `cargo check` for the Tauri project. |

## Documentation

- [Documentation Index](docs/README.md)
- [Supabase Sync Guide](docs/SUPABASE.md)
- [Addon Setup Guide](docs/ADDONS.md)
- [Development Guide](docs/DEVELOPMENT.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Supabase database files](docs/Supabase/README.md)

## Addons

MediaHoard-EX works best with a metadata addon and a stream addon:

- AIOMetadata for catalogs, metadata, posters, search, and rich detail pages.
- AIOStreams for stream aggregation, filtering, sorting, and debrid/usenet integrations.

Open the app, go to **Addons**, choose a recommended addon, configure it in your browser, then paste the generated manifest URL into MediaHoard-EX.

See [Addon Setup Guide](docs/ADDONS.md) for public instance links and setup notes.

## Supabase Sync

Supabase sync is optional. It stores app storage rows per authenticated Supabase user so settings, addons, lists, profiles, and related local app state can sync across installations.

Run the SQL in [docs/Supabase/mediahoard_app_storage.sql](docs/Supabase/mediahoard_app_storage.sql), then configure the project URL, anon key, table name, and email/password from **Settings -> Supabase Sync**.

See [Supabase Sync Guide](docs/SUPABASE.md).

## Desktop Media Player Packaging

The final Tauri build expects the desktop runtime resources under `src-tauri/resources/mpv`. The `desktop:prepare` script preserves and prepares these resources before `tauri build`, so the installer can include the media player/runtime files used by desktop playback.

## Development Notes

This project uses a newer Next.js version with breaking changes. Before making Next.js API, routing, or convention changes, read the relevant guide in `node_modules/next/dist/docs/`.

## License

No license file is currently included in this repository. Add one before publishing if you want to define reuse, contribution, or distribution terms.
