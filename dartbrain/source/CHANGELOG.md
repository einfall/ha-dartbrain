# Changelog

## Unreleased

- Persist named collection sessions and image goals independently of games and browser lifetimes.
- Archive original camera inputs without rolling eviction, retain model predictions and correction provenance, and associate multi-camera views and optional before images with shared throws.
- Review collection labels separately from game state, export versioned ZIPs and preserve immutable dataset snapshots when source sessions are cleared or deleted.
- Keep collection controls and per-camera state in the camera menu alongside device tabs. Custom model training is not included in this collection release.

- Keep a local game available to resume when its player opens a spectator or invitation link.
- Preserve requested names when importing several profiles together, including swaps and names that already end in a number.

- Resume an active local match after a lost connection or server restart, including corrected darts in the open visit.
- Keep duplicate submits and darts left on the board from counting against the next player. Confirm outstanding misses after a single camera hit.
- Restore the iPad camera from the game and use lens calibration, periodic board checks, model selection and a two-photo model test in the same tab.
- Back up original effect media in a ZIP or export without media. Preserve MQTT and training display assignments unless explicitly moved.
- Keep per-set leg scores in profiles and head-to-head statistics. Show credited x01 visit totals for double-in and bust.
- Record a device-local 100-throw field trial and export the initial predictions, missed darts and extra detections as CSV.

- Pick Best of 3 or Best of 5 legs in local setup. Each player card shows yellow dots for legs in the current set and green dots for sets won.
- Select local players from the avatar grid, follow won legs on each player card and confirm before leaving an active local match. New local matches default to two legs per set and three sets to win the match.
- Run a local match and a connected iPad camera in the same tab with a live preview and camera selection.
- Open live player statistics during a match and compare results against other saved profiles.
- Export and restore a versioned backup with profile-by-profile choices for newer or older records.

- Show a live x01 checkout route for the darts remaining and a ten-game form chart in player profiles.
- Flag camera hits near a wire and optionally save model input images with reviewed dart-tip coordinates.
- Publish final visit scores on their own MQTT topic after corrections.

- Select any dart in the current visit to correct its score in place, including after the third dart.
- Choose local player profiles with avatar previews and review results across completed matches.
- Publish individual accepted darts from the configured board to a Home Assistant MQTT broker.
- Configure field- or points-based sound and fullscreen visual effects, with file uploads, URL imports and optional GIPHY search.
- Add optional periodic checks for missed darts while the camera sees a still board.

## 1.2.7
- Camera-scored darts keep detection meta data in the match history.
- Dart evidence says where each dart came from.
- Every scoring device set to "Stills only" or "Live video" can take  dart evidence; the board camera
  is now only the live video camera and must be set to "Live video".
- Scoring devices with the same name are told apart as "Phone (2)".
- The "Live video" switch in the camera menu is now "Share media", disable it to opt out of camera sharing.
- Fixed a powered-off scoring device sometimes showing as "offline".

## 1.2.6
- Add project links to start page.

## 1.2.5
- **Stream board only:** shared video now blacks out the surroundings once the board is detected.
  On by default; turn it off on the scoring device under Settings → Sharing and power.
- **Straighten board video:** view a remote board straight on.
  Enable it under Settings → Layout; off by default.
- **Live video reliability:** improve performance and stability of the live board feed.

## 1.2.0
- Match integration API: an authenticated HTTP API for external software to create matches with a
  fixed roster and settings, hand each player a personal invite link, discover installed game modes,
  list and read its own matches, cancel one, and retain full results for 24 hours. Live updates use
  the existing spectator WebSocket. Off by default; enable it with `server.apiKeys`. See
  [docs/API.md](docs/API.md).
- Lobbies now show server errors on the lobby screen instead of discarding them.

## 1.1.1
- Match-UI: Add vertical mode to visit card.
- Match-UI: reduce minimum height of score card.

## 1.1.0
- Many bug fixes and protocol hardening.
- Small UI fixes.

## 1.0.0
Initial release.
