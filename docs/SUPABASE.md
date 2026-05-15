# Supabase Sync Guide

Supabase sync is optional. MediaHoard-EX works without it by storing app data locally. Enable Supabase only if you want app storage to sync across devices or profiles that use the same Supabase account.

## What Sync Stores

MediaHoard-EX syncs local app storage keys such as installed addons, list preferences, themes, playback settings, profiles, and other app state. It intentionally does not sync the Supabase connection config or Supabase auth session keys.

The synced table is keyed by:

- `user_id`: Supabase Auth user id.
- `key`: app storage key.
- `value`: serialized string value.
- `updated_at`: last write timestamp.

## 1. Create a Supabase Project

1. Open [Supabase](https://supabase.com/) and create or select a project.
2. In the project dashboard, open **Authentication -> Providers**.
3. Ensure **Email** authentication is enabled.
4. Open **Project Settings -> API**.
5. Copy:
   - Project URL.
   - Public anon key.

Do not use the service role key in MediaHoard-EX.

## 2. Create the Storage Table

Open the Supabase SQL editor and run:

- [docs/Supabase/mediahoard_app_storage.sql](Supabase/mediahoard_app_storage.sql)

The script creates `public.mediahoard_app_storage`, enables row level security, and adds policies so each authenticated user can only read/write their own rows.

The older helper path remains available here:

- [docs/supabase-sync.sql](supabase-sync.sql)

## 3. Configure MediaHoard-EX

In the app:

1. Open **Settings**.
2. Find **Supabase Sync**.
3. Enter your Supabase project URL.
4. Enter your public anon key.
5. Keep the table as `mediahoard_app_storage` unless you changed the SQL.
6. Save the config.
7. Sign up or log in with an email/password.

After authentication, use:

- **Push Local** to upload this installation's current local app state.
- **Pull Cloud** to replace or populate local app state from Supabase.

## Recommended First Sync

For a new Supabase project:

1. Configure your addons, lists, themes, and playback settings locally.
2. Save Supabase config.
3. Sign up or log in.
4. Click **Push Local** once.
5. On another device, configure Supabase with the same project and account.
6. Click **Pull Cloud**.

## Security Notes

- Only use the anon key in the app.
- Keep row level security enabled.
- Keep the `auth.uid() = user_id` policies unless you know exactly why you are changing them.
- Supabase stores serialized app settings, not media files.
- If you accidentally used a service role key in the app, rotate it in Supabase immediately.

## Resetting Sync

To reset cloud data for a user, delete rows from `public.mediahoard_app_storage` for that user's `user_id`.

To reset local app storage on Windows, close the app and inspect:

```text
%LOCALAPPDATA%\MediaHoard-EX\app-storage.json
```

Back it up before deleting or editing it.
