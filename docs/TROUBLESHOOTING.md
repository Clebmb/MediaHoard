# Troubleshooting

## Addon Will Not Install

Check:

- The URL is reachable in a browser.
- The URL resolves to a valid Stremio-compatible `manifest.json`.
- The instance is online.
- The addon did not require a configure/save step before manifest generation.

If you pasted a base URL, try the full generated manifest URL from the addon's install page.

## Search Returns Wrong or Missing Results

Search depends on installed metadata addons and their searchable catalogs.

Check:

- AIOMetadata or another metadata addon is installed.
- The addon exposes searchable catalogs.
- The instance is online and not rate-limited.
- Your list/catalog preferences did not hide the catalog you expected.

## Streams Do Not Appear

Check:

- AIOStreams or another stream addon is installed.
- Your stream addon has the right services and source addons enabled.
- Debrid/usenet API keys are valid where required.
- Filters are not excluding everything.
- The selected title has matching metadata IDs supported by the stream addon.

## Playback Does Not Start

Check:

- The stream URL works in the configured player.
- The desktop build includes mpv/libmpv runtime resources.
- Playback settings point to the desired internal or external player.
- Security software is not blocking the player process.

For desktop builds, confirm:

```text
src-tauri/resources/mpv
```

exists before running the final Tauri build.

## Supabase Sync Fails

Check:

- Supabase URL is correct.
- The anon key, not the service role key, is configured.
- Email auth is enabled.
- You ran `docs/Supabase/mediahoard_app_storage.sql`.
- Row level security policies exist.
- The table name in Settings matches the table name in Supabase.
- You are logged in before pushing or pulling.

If the app reports an auth error, confirm the email/password works in Supabase Auth and that email confirmations are configured the way you expect.

## Cloud Data Did Not Appear on Another Device

On the source device:

1. Sign in to Supabase sync.
2. Click **Push Local**.

On the target device:

1. Sign in with the same Supabase account.
2. Click **Pull Cloud**.
3. Restart the app if the UI still shows stale local state.

## Final Build Fails

Run each step separately:

```bash
npm run build
npm run desktop:prepare
npm run desktop:check
npm run desktop:build
```

Fix the first failing command before moving to the next one.
