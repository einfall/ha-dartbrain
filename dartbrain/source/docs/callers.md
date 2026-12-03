# Local Caller library

The caller is installation-wide and uses only audio stored on the DartBrain server. External
sources are download inputs, never game playback URLs. It does not execute browser userscripts,
contact Autodarts accounts or bundle third-party voice recordings.

## Storage and management

The bundled source catalog is `src/server/callers/caller_sources.json`. On first use it seeds
`<DARTBRAIN_DATA_DIR>/sounds/callers/caller_sources.json`. Each installed voice has a validated
`manifest.json` and immutable content-addressed MP3/WAV files in a revision directory. The data
folder is outside the image's application directory, so rebuilding or updating the container does
not delete it. Global preferences live in `<DARTBRAIN_DATA_DIR>/caller-settings.json`.

The settings tab provides download/re-download, queued bulk downloads, a manual ZIP import,
local preview and deletion. Package summaries contain actual unique-file counts and bytes.
Duplicate recordings are stored once; multiple triggers can reference the same file. Search loads
full filenames only on demand and limits visible results. Game playback requests a small manifest
projection containing only relevant score/field/event mappings, rather than thousands of names.

One package job runs at a time, with up to three URL files in flight. Work yields between files;
ZIP inflation uses the asynchronous zlib path. Downloads stage and validate a replacement before
atomically publishing it. A failed transfer or a replacement losing existing trigger coverage
retains the working revision. Recently retired immutable clips remain readable for queued audio.
Interrupted uploads/staging files are cleaned on process startup; download jobs do not silently
resume after a restart. Missing files (including impossible totals absent from a provider) are
reported without aborting every other probe.

## Source conventions

- URL sources probe numeric scores 0–180, single/double/triple fields, bull and special aliases,
  with MP3 followed by WAV fallback. HTTP 404/410 and invalid optional audio are not installed.
- ADC packages can contain an inner ZIP and a semicolon CSV template. `AM-00000_0_mono.mp3`
  refers to a row of that template; its trigger columns, not guessed ordinal scores, determine
  the mapping. Only one nested ZIP level is supported.
- Known aliases normalize `game on` to `gameon`, `bust` to `busted`, etc. The legacy
  `miss_3rd_dart` is retained literally and mapped to the proven turn/bust trigger, not guessed
  to be a single missed dart.
- MP3 validation checks complete MPEG frames and bounded ID3/APEv2 metadata. WAV validation
  checks RIFF/fmt/data structure. Invalid HTML or an extension-only match is not playable media.

The implementation is independently written. Source research used
[Tools for Autodarts](https://github.com/creazy231/tools-for-autodarts),
[Darts Caller](https://github.com/lbormann/darts-caller),
[Autodarts Caller](https://greasyfork.org/en/scripts/487034-autodarts-caller/code), and the
[DIY-Darts source list](https://www.diy-darts.de/blog/tools-for-autodarts-caller-hinzufugen-urls-fur-russ-bray-co).
Their code licenses and the providers' voice usage rights remain separate; no grant for every
voice recording is inferred from a project being public. Original voices are downloaded only at
the operator's request and are not redistributed in the source repository.

## Playback and custom effects

Only installed voices are selectable. Enable, active voice, random choice, volume, individual
throws, visit totals, checkout prompts and game events are global preferences. Random voice
selection retains the same voice for all parts of one announcement. Checkout requirements use
the mode-provided remaining score/route. A phrase such as `you_require` + `120` is queued only
when both clips exist. Missing clips do not invoke external playback or text-to-speech.

For the same event, an enabled custom effect sound wins over the automatic caller. Sound selection
is independent of the visual rule: visual-only GIF/video effects do not silence the caller. A
bounded shared lane serializes caller clips, effect sounds, previews and the board-ready tone.
Stored-state/reconnect baselines are silent; delayed messages cannot announce an old connection's
throws. Aborted/old queued announcements are discarded rather than playing a long stale backlog.

The new Caller sound picker copies a chosen package file into the existing immutable effect-asset
store. Thus deleting a library voice does not break an already-saved rule or its normal backup.
Origin metadata is descriptive; playback still uses the copied local asset URL.

Caller audio uses the existing Web Audio activation/recovery path and a GainNode for its 0–100%
volume. It does not rely on iOS accepting `HTMLMediaElement.volume`. Hardware output volume,
Safari's initial user-interaction requirement and real-device audio routing still apply. Tests in
Chromium do not constitute a physical Safari/iPad hearing test.

## HTTP and backup

Read-only catalog/settings/manifests and local audio are available to same-origin game displays;
management, downloads, uploads and exports use the existing settings authorization. Source
fetches accept HTTPS only, pin validated public DNS addresses and recheck redirects. Local/private
network addresses and credentials in source URLs are rejected. Imports do not inherit media-LAN
exceptions. Playback URLs accept only the local caller API, optionally below Home Assistant
Ingress. Caller media supports HEAD and byte ranges.

- `GET /api/dartbrain/callers`: small source/status summaries.
- `GET/PUT /api/dartbrain/callers/settings`: global preferences, with ETag conflict checks.
- `GET /callers/<id>/manifest[?playback=1]`: full library index or small game view.
- `POST /callers/<id>/download`, `POST /callers/download-all`: bounded background jobs.
- `POST /callers/import[?id=...&name=...]`: raw ZIP; an existing voice is staged before replacement.
- `GET/HEAD /callers/<id>/files/<fileId>`: validated local audio only.
- `POST /callers/<id>/effect/<fileId>`: independent effect-asset copy.
- `DELETE /callers/<id>`: removes package and reconciles an unavailable active voice.
- `GET /callers/export`: global settings JSON; `includePackages=1&ids=...` streams selected voices
  as a ZIP with their manifests and settings.
- `POST /callers/restore`: validated JSON or ZIP restore. All package contents and settings are
  checked before package publication. Missing selected voices in a settings-only restore stay off.

The shorter routes above have the common `/api/dartbrain` prefix. Browser-only layout backups do
not overwrite the installation-wide caller; use the caller's own export/import for it.

Limits: ZIP upload 64 MiB, individual audio 8 MiB, expanded package 128 MiB / 12,000 files,
caller backup 256 MiB / fewer than 60,000 entries, catalog at most 64 voices. Larger libraries can
be exported in selected subsets. ZIP64, encryption, symlinks, traversal, inconsistent headers,
CRC errors and excessive expansion are rejected. These are explicit bounded failures, not
successful partial imports. The game and camera logic do not run the downloader's work.
