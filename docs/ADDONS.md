# Addon Setup Guide

MediaHoard-EX supports Stremio/Nuvio-compatible addon manifests. The usual setup is:

1. Install a metadata addon so search, catalogs, posters, and detail pages have good data.
2. Install a stream addon so detail pages can return playable stream options.
3. Optionally install an addon manager or backup/failover tooling.

MediaHoard-EX does not provide content. You are responsible for the addons, accounts, API keys, and services you configure.

## Recommended Stack

| Role | Addon | Why |
| --- | --- | --- |
| Metadata and catalogs | AIOMetadata | Rich metadata, posters, anime support, catalog control, and search. |
| Streams | AIOStreams | Aggregates stream addons and applies filtering, sorting, formatting, and service credentials in one place. |
| Management | AIOManager | Account/configuration management for advanced Stremio addon setups. |

## AIOMetadata

AIOMetadata is a metadata addon for power users. Its upstream README describes support for TMDB, TVDB, MyAnimeList, AniList, IMDb, TVmaze, Fanart.tv, MDBList, custom catalogs, rich artwork, anime metadata, and configurable search.

Useful links:

- GitHub: <https://github.com/cedya77/aiometadata>
- Stremio Addons listing: <https://stremio-addons.net/addons/aiometadata-elfhosted>
- ElfHosted hosted AIOMetadata docs: <https://docs.elfhosted.com/app/aiometadata/>

Known public/community entry points:

| Instance | Link | Notes |
| --- | --- | --- |
| ElfHosted public | <https://aiometadata.elfhosted.com> | Public community instance listed by ElfHosted. |
| Stremio Addons listing | <https://stremio-addons.net/addons/aiometadata-elfhosted> | Lists available AIOMetadata instances when the site exposes the selector. |

Community discussions also mention Fortheweak/Yeb and Midnight-hosted AIOMetadata instances, but use the official listing or instance operator announcements for current URLs before entering private API keys.

### AIOMetadata Setup

1. Open an AIOMetadata instance.
2. Open its configure page.
3. Choose metadata providers and catalog sources for movies, series, and anime.
4. Add any optional API keys only if you trust the instance operator.
5. Save the configuration.
6. Copy the generated manifest URL.
7. In MediaHoard-EX, open **Addons**.
8. Paste the manifest URL into the custom addon URL field.
9. Install it.
10. Open **Lists** and arrange or disable catalogs if needed.

## AIOStreams

AIOStreams consolidates stream addons and services behind one configured addon. Its documentation describes support for adding existing addons, built-in addons, debrid/usenet services, filtering, sorting, formatting, catalogs, subtitles, and proxy integrations.

Useful links:

- Official docs: <https://docs.aiostreams.viren070.me/>
- Setup guide: <https://docs.aiostreams.viren070.me/configuration/setup/>
- Public instances: <https://docs.aiostreams.viren070.me/getting-started/public-instances/>
- Stremio Addons listing: <https://stremio-addons.net/addons/aiostreams>
- GitHub: <https://github.com/Viren070/AIOStreams>

Current public AIOStreams instances listed by the official docs:

| Instance | Channel | Link |
| --- | --- | --- |
| ElfHosted | Stable | <https://aiostreams.elfhosted.com> |
| Yeb / Fortheweak | Stable | <https://aiostreams.fortheweak.cloud> |
| Yeb / Fortheweak | Nightly | <https://aiostreams-nightly.fortheweak.cloud> |
| Midnight | Stable | <https://aiostreamsfortheweebsstable.midnightignite.me> |
| Midnight | Nightly | <https://aiostreamsfortheweebs.midnightignite.me> |
| Viren | Nightly | <https://aiostreams.viren070.me> |
| Kuu | Stable | <https://aiostreams.stremio.ru> |
| Kuu | Nightly | <https://aiostreams-nightly.stremio.ru> |
| ATBP Hosting | Stable | <https://aio.atbphosting.com> |
| Omni | Stable | <https://aiostreams.12312023.xyz> |

Check the [AIOStreams status page](https://status.dinsden.top/) before assuming an instance outage is local to MediaHoard-EX.

### AIOStreams Setup

1. Pick one instance. Stable channels are usually better unless you need nightly features.
2. Open the instance's `/stremio/configure` page.
3. Add the services you use, such as debrid or usenet accounts, only if you trust the instance.
4. Add or enable stream-source addons from the marketplace or by URL.
5. Configure filters for quality, stream type, language, cached/uncached results, size, and sorting.
6. Save the configuration.
7. Create or enter the instance password/UUID flow if prompted.
8. Copy the generated manifest URL.
9. In MediaHoard-EX, open **Addons**.
10. Paste the manifest URL and install it.
11. Test by opening a movie or episode detail page.

## AIOManager

AIOManager is useful when you manage multiple identities, addon configurations, backups, and watch-history workflows.

- GitHub: <https://github.com/Sonicx161/AIOManager>

Install or use it in the browser based on the instructions from its project page.

## Installing Any Compatible Addon Manually

1. Find the addon's `manifest.json` URL.
2. Open **Addons** in MediaHoard-EX.
3. Paste the URL.
4. Click install.

If you paste the base URL instead of the full manifest URL, MediaHoard-EX tries to normalize it by appending `/manifest.json`.

## Ordering and Catalogs

After installing metadata/catalog addons:

1. Open **Lists**.
2. Review catalogs imported from each addon.
3. Disable duplicates.
4. Reorder catalogs so your preferred lists appear first.

For a simple setup, start with one AIOMetadata instance and one AIOStreams instance. Add more only when you know why they are needed.

## Trust and Privacy

Hosted addon instances can see configuration data that you submit to them. For sensitive API keys or private accounts, prefer:

- A reputable hosted provider.
- A private hosted instance.
- A self-hosted instance.

Avoid entering debrid, usenet, Trakt, or other private credentials into random public instances.
