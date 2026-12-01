<div align="center">

# DartBrain

**Open-source AI darts scoring using the hardware you already own.**

Turn an old phone into an AI-powered darts
scoring device. Play together in the same room or invite others to join remotely—no accounts
required.

[Try the live demo][demo] · [Set up your first game](#your-first-game) · [Run your own server](#run-your-own-server)

</div>

## DartBrain auf dem iPad

Starte DartBrain auf dem Rechner im Heimnetz. Im entpackten Startpaket genügt
`node dartbrain.mjs` mit Node.js ab 22.22.0. Beim Start aus dem Quellcode verwende
`npm ci`, `npm run build` und `npm start`. Der Rechner bleibt beim Spielen eingeschaltet.

Schließe die USB-Kamera ans iPad an und öffne in Safari die im Terminal angezeigte
lokale HTTPS-Adresse (Standardport 3001). Wähle **USB-Kamera auf diesem iPad verwenden**,
erlaube den Kamerazugriff und wähle die Kamera. Vorschau, Erkennung, Spiel und Statistiken
laufen in einem Browserfenster. Spielstand und Profile verwaltet der Server.

Vor einem lokalen Spiel wählst du die Mitspieler per Tipp auf ihre Profilbilder. Unter
**Leg-Format** stehen **Best of 3 Legs** und **Best of 5 Legs** zur Auswahl. Voreingestellt
sind zwei Gewinnlegs pro Satz und drei Gewinnsätze für das Match. Beide Ziele kannst du
vor dem Start ändern. Gelbe Punkte zeigen die Legs im aktuellen Satz,
grüne Punkte die gewonnenen Sätze. Ein Tipp auf das Profilbild öffnet im Spiel die Statistik.
Bei 301 und 501 schlägt die Checkout-Hilfe passende Felder vor. Knappe Kameratreffer kannst du direkt in der laufenden Aufnahme prüfen und
bei aktivierter Bildsammlung zum späteren Modelltraining mit der tatsächlichen Spitze markieren.
Im Zahnrad der Spielanzeige findest du **Home Assistant (MQTT)**, **Treffer-Effekte** und
**Sicherung & Wiederherstellung** für alle Profile, Spielverläufe und Einstellungen.
Laufende lokale Partien lassen sich nach einem Serverneustart im selben Browser fortsetzen.
Im Kameramenü prüfst du das Modell mit Referenzfotos. Unter **Erkennung & Trainingsbilder**
kannst du mit 100 echten Würfen die Trefferquote deiner eigenen Kamera messen.
Die Bedienung und Einrichtung stehen in der [Anleitung für DartBrain](docs/dartbrain.md).

![A dartboard watched by mounted scoring phones, with the match shown on a larger screen](docs/assets/playing-setup.svg)

> **Transparency:** Most of the server and frontend was implemented with the help of large language
> models (LLMs). The AI model, scoring pipeline, and stack architecture were designed manually.
> The training data was collected and labeled by hand.

## Your first game

For the single-iPad setup, follow the steps above. To use a separate phone as your camera,
open the match on a second device, such as a laptop, tablet, or PC.

1. Open your [server](#run-your-own-server) on the screen you will use
   for the match.
2. Select **Pair a Scoring Device**. Scan the QR code with the phone that will watch the board.
3. Follow the four short steps on the phone: give it a name, choose its camera, let DartBrain test
   the device, and aim it at the board. Allow camera access when the browser asks.
4. Place the phone to either side of the board and above or below the bull, then point it at the
   dartboard. Use the zoom slider until the board fills the camera preview. Leave enough distance
   between the board and the phone to protect it from stray throws and bounce-outs.
5. Back on the main screen, choose **Local Match** or **Online Match**, add players, select a game
   mode and match format, then press **Start Match**.
6. Throw. To correct a score, select that dart in the current visit and tap its actual position on the virtual board. Correct it before removing the darts from the physical board, which submits the visit and advances play.

For an online match, the host shares the invite code or link shown in the lobby.

## Included game modes

The software architecture is deliberately designed to make new game modes easy to add. The two
included modes demonstrate what is possible, and more will be added. Every match can be played over
multiple sets and legs.

### x01

The classic countdown game: 301, 501, or 701, with optional double-in, double-out, and match
statistics.

### Whac-A-Mole

A cooperative accuracy game built for practice and group play. Chase your high score as moles appear
in specific areas of the board, and whack them before they finish digging their holes. Don't lose your
darts, or the janitor will get mad at you.

## How the stack fits together

![Match frontends and scorer devices connected through one authoritative DartBrain server, with optional peer-to-peer media](docs/assets/software-stack.svg)

The match server is the single source of truth for game rules, players, turns, sets, legs, and camera
fusion. The frontends are synchronized views and controls; scorer devices focus on detecting dart
tips. This separation keeps every screen consistent and makes new game modes easy to add.

## Run your own server

DartBrain is distributed as source code. Download the **Source code (zip)** from the
[latest GitHub Release](../../releases/latest), extract it, and open a terminal in the extracted
folder. Then run:

```sh
npm install
npm run build
npm start
```

The server prints network addresses that you can open on other devices, similar to these:

```text
http://192.168.1.20:3000
https://192.168.1.20:3001
```

Open one of the printed network addresses instead of `localhost`, even on the main screen. Pairing
and invitation links will then work on every device connected to the same network. Stop the server
with <kbd>Ctrl</kbd> + <kbd>C</kbd>.

This is enough to play on a local network. To invite players over the internet, the server must be
reachable at a public HTTPS address.

### Why the camera address uses HTTPS

Browsers only allow camera access from a secure page. Use the printed **HTTPS** address on scoring
devices. With the default settings, DartBrain creates its own local certificate. Each device will
show a security warning the first time because that certificate is not trusted by a public
certificate authority. Check that the address belongs to your server, accept the warning once, and
the browser can use the camera.

A hosted instance or reverse proxy can use a publicly trusted certificate instead. HTTP and HTTPS
ports, certificates, capacity, media, and scorer behavior can all be changed in the optional
`dartbrain.config.jsonc` settings file. The
[`dartbrain.config.example.jsonc`](dartbrain.config.example.jsonc) example lists every setting and
its default value; the defaults work without creating a file.

## Add your own game idea

DartBrain already supplies the difficult shared pieces: lobbies, invitations, players, turn order,
sets and legs, reconnects, spectators, camera input, validation, responsive screens, and match
summaries. For a new game mode, you normally need to supply only its settings, rules, and display
values.

A straightforward mode is one TypeScript file plus one registry line. The lobby builds its settings
form automatically, and the standard match screen can render scores and statistics without custom
frontend work. When an idea needs a distinctive presentation, an optional React panel can take over
that part of the screen while the rest of the framework stays unchanged.

This narrow, documented boundary also works well with LLM and agentic coding tools. For example:

> Add an “Around the Clock” mode to DartBrain. Follow `docs/game-modes.md` and the existing modes,
> expose its options through the standard settings fields, keep its rules on the server, and add
> tests for winning, misses, undo, and multiple players.

Review and test generated changes like any other contribution, then rebuild and restart the server.
The [game-mode guide](docs/game-modes.md#installing-and-removing-a-game-mode) explains the concise
contract and includes a complete example.

## External match integration

External software can create matches with fixed settings and player names, distribute personal
join links, and watch live standings and results through the spectator WebSocket. The optional
authenticated HTTP API also lists available modes/settings and the caller's matches, cancels a
match, and retains full results for 24 hours in memory. See the
[API documentation](docs/API.md) for setup and examples.

## Project links

This README is deliberately focused on playing and hosting. If you want to edit or contribute to
DartBrain, start with [CONTRIBUTING.md](CONTRIBUTING.md) and the compact
[developer documentation index](docs/README.md).

## License

DartBrain is free and open-source software licensed under the
[GNU Affero General Public License v3.0 only](LICENSE). Third-party notices are generated with each
production build and are also available from **Settings → Third-party notices** in the running app.
