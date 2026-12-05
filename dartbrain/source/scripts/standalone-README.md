# DartBrain — standalone archive

This archive contains the server and browser app in `dartbrain.mjs`, with their dependencies
included. No npm installation or build step is needed.

Die deutsche [Anleitung für DartBrain](DartBrain.md) erklärt den iPad-Betrieb mit
USB-Kamera im selben Browserfenster, Statistiken, Gesamtsicherung, MQTT und Treffer-Effekte.

## Run

1. Install Node.js 22.22.0 or newer.
2. Extract the entire archive and open a terminal in the extracted folder.
3. Start the server:

   ```sh
   node dartbrain.mjs
   ```

Open one of the addresses printed in the terminal. The default ports are 3000 for HTTP and 3001
for HTTPS. Use a printed HTTPS address on scoring phones so their browsers can access the camera.
The default certificate is self-signed: verify that the address belongs to your server before
accepting the browser's certificate warning.

For a local game on one iPad, open the printed HTTPS address in Safari and select
**USB-Kamera auf diesem Gerät verwenden** to choose a camera connected to that iPad.
For a separate scoring phone, select **Pair a Scoring Device** and scan its QR code with the phone.
Follow the phone's setup steps, then create a local or online match on the match screen.
Keep the server terminal open while playing and press Ctrl+C to stop. In-progress local games, player profiles and completed
local results survive a restart. To resume, use the same server address and the same browser.
Keep the `.dartbrain` data folder when moving or updating the installation.

## Configure

Settings are optional. Copy [dartbrain.config.example.jsonc](dartbrain.config.example.jsonc) to
`dartbrain.config.jsonc` beside `dartbrain.mjs`, edit the settings you need, and restart the server.
The example explains ports, certificates, capacity, scoring and media options. A custom settings
file can also be selected through the `DARTBRAIN_CONFIG` environment variable.

### External match integration

External software can create matches with a fixed roster and settings, hand each player a personal
join link, and follow the match live. It is off until you add credentials under `server.apiKeys`,
as the example settings file shows. The full reference is `docs/API.md` in the project's **Source
code (zip)** release, which this standalone build does not include.

### Public deployments

Require HTTPS for the app and WSS for its WebSocket connection. Two common setups are:

- **Direct hosting:** keep `server.https.enabled` true, provide a valid certificate and its private
  key through `server.https.cert` and `server.https.key`, and set `server.http.enabled` to false.
- **Behind a reverse proxy:** terminate public TLS at the proxy with a valid certificate, redirect
  or reject public HTTP, and forward `/ws` WebSocket upgrades over the secure public connection.
  Restrict access to the backend listeners to the proxy. If the proxy uses HTTP to the backend,
  keep `server.http.enabled` true; `server.https.enabled` can be false, but leaving it enabled is
  fine if that listener is also restricted. Set `server.allowedOrigins` to the public origin, for
  example `["https://darts.example"]`, and preserve the browser's `Origin` header.

Enabling HTTPS does not automatically disable or redirect the app's HTTP listener.

## Licenses

DartBrain is licensed under the GNU AGPL v3; see [LICENSE](LICENSE). Bundled dependencies and their
licenses are listed in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
