# Supabase Database Files

Run these files in the Supabase SQL editor for MediaHoard-EX sync.

## Files

- [mediahoard_app_storage.sql](mediahoard_app_storage.sql): creates the sync table, enables row level security, and creates per-user CRUD policies.

## Expected App Settings

| Setting | Value |
| --- | --- |
| Table | `mediahoard_app_storage` |
| Key type | `text` |
| Value type | `text` |
| Auth model | Supabase email/password auth |
| Access model | Row level security with `auth.uid() = user_id` |

See the full [Supabase Sync Guide](../SUPABASE.md).
