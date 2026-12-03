# DartBrain 1.7.0 – Optimierungen und Bedienung

Stand: 3. Dezember 2026. Diese Version setzt die 13 Folgepunkte aus der Codeprüfung 1.6.7 um. Die Messungen verwenden isolierte Testdaten und keine echten Spieler-, Kamera- oder Zugangsdaten.

## Ton und Kamerabedienung

- Sounds werden bei der normalen Bedienung automatisch freigegeben und mit unverändertem Gerätepegel ausgegeben. Die alte App-Lautstärke und ein gespeicherter App-Mute-Wert werden nicht mehr verwendet. Geräte-Lautstärke, Stummschaltung und Audioausgabe bleiben maßgeblich.
- Der Schalter in den Effekteinstellungen steuert nur noch GIF-Effekte. Sounds der aktivierten Regeln bleiben unabhängig davon aktiv.
- Browser dürfen Web Audio vor einer ersten Benutzerinteraktion blockieren. DartBrain versucht die Freigabe beim Start, bei Berührung/Tastaturbedienung und nach Rückkehr in den Tab. Falls noch nötig, erscheint ein kurzer Berührungshinweis. Eine App kann die [Autoplay-Regeln des Browsers](https://developer.chrome.com/blog/autoplay/) nicht aufheben.
- Während einer Partie gibt es auf dem Board ein Kamera-Symbol mit Zahl der tatsächlich aktiven, verbundenen Kameras. Es öffnet die gemeinsame Verwaltung mit Kopplung, Medienfreigabe und Einstellungen je Gerät. Der zusätzliche Kameraknopf in der Spielkopfzeile entfällt.
- „Ansicht“ auf dem Board wählt Grafik oder das Livebild einer verfügbaren Kamera. USB- und Handy-Auswahl behalten ihre getrennten Kamera-/Kalibrierwerte. Kameraverwaltung bleibt auch für Online-Partien und nach einem lokalen Spielende erreichbar.

## Die 13 Folgepunkte

| Punkt | Umsetzung | Absicherung |
| --- | --- | --- |
| Decoder nach endgültigem Fehler | Beschädigte Generation verwerfen, nach 500 ms und frischem Keyframe neuen Decoder konfigurieren; höchstens drei Ersetzungen bis zur tatsächlich gezeichneten Ausgabe | Realistisch geschlossene Decoder, verspätete alte Rückmeldungen, Wiederholungsbudget und finales Stoppen getestet |
| LiteRT erneut initialisieren | Abgelehntes Initialisierungs-Promise freigeben; gleichzeitig laufender Versuch bleibt geteilt | Erster Versuch schlägt fehl, späterer Versuch gelingt, keine parallele doppelte Initialisierung |
| App und Editoren nachladen | Getrennte App-/Scorer-Einstiege und verzögerte Einstellungs-/Editor-/Galerie-Module; Fehlergrenze mit erneutem Laden | Tatsächliche Produktions-Netzwerkanfragen, Offline-Editor und Wiederholung ohne Partieverlust geprüft |
| UI-Abfragen pausieren | Sichtbarkeitsabhängige Status-/Spieleabfragen, Abbruch beim Verstecken, sofortige Auffrischung bei Rückkehr und Rechtewechsel; Backoff bei Fehlern | Versteckter Tab, 403 ohne Dauerschleife und erneute Freigabe im Browser geprüft. Aufnahme und Erkennung sind davon unabhängig |
| Sammlungsaggregate bündeln | Gruppierte Statusabfragen und begrenzter Cache je Board; nach erfolgreichen Schreibgrenzen invalidieren | Zähler nach Aufnahme/Korrektur/Löschen und teilweise fehlgeschlagenen Folgeoperationen geprüft |
| Datensatz-Metadaten bündeln | Join mit Vorherbildern und höchstens 256 SQL-Ergebniszeilen pro Block statt Einzelabfrage je Bild | Metadaten vor erstem asynchronen Datei-I/O eingefroren; Export-Pins und mehr als 256 Bilder geprüft |
| Lange Partien speichern | Kleine Live-Zeile plus historische JSON-Blöcke mit je 64 Aufnahmen; nur geänderte Blöcke schreiben; eine geordnete SQLite-Transaktion | Alte vollständige JSON-Sicherungen lesbar; Neustart, Reihenfolge, Löschung, historische Änderungen und Rollback getestet; WAL behält FULL-Synchronisation |
| Vorschau begrenzen | Live-Vorschau höchstens 10 fps, statische Kalibrierbilder nur bei Invalidierung; versteckte Vorschau pausiert | Frische Kalibrierbilder, Linsenänderungen und Wiederanlauf nach Videopause geprüft |
| WebSocket-Puffer begrenzen | Höchstens 64 Nachrichten/128 KiB, 16 KiB je Nachricht; Zustand 5 s, geordnete Befehle 15 s gültig; Zustände nur innerhalb ihrer Reihenfolge-Barrieren zusammenfassen | Alte Würfe/Korrekturen/Leerbestätigungen werden nicht gepuffert. Wiederverbindung stellt zuerst den Sitz wieder her; gültiger Startbefehl danach getestet |
| Broadcasts und Zuordnung | Session-Socket-Index; pro Broadcast gemeinsame Serialisierung mit eigener privater/geschwärzter Einladungsvariante | Sitzwechsel, direkte Antworten, Zuschauerredaktion und langsame Empfänger geprüft |
| Ungenutzter GPU-Puffer | Nicht gelesene Graustufenausgabe und zugehörige Abtastung/Schreiboperation entfernt; 230.400 Byte weniger Produktionspuffer | Tatsächliche WebGPU-Ausführung mit SwiftShader: 24 Frames, 954.368 Pixelwerte und 1.536 Kachelwerte bitgleich, keine Validierungsfehler |
| Verantwortlichkeiten trennen | App-Routen in AppRoutes.tsx; manuelle Wurf-/Korrekturbefehle in dartHandlers.ts | Unveränderte Autorisierungsprüfung wird injiziert; bestehende Protokoll-, Korrektur- und Sitztests bestehen |
| Standalone-Build isolieren | Eigene temporäre Kopie je Build; Einbettung verändert weder Quelldatei noch gemeinsames dist; Archive atomar veröffentlichen | Parallele reale Builds, Archivprüfung und Prüfsummenvergleich |

## Messwerte

Gleicher synthetischer Worker-Datenträger, Node 24.22.3; Zahlen sind keine Zusage für die Home-Assistant-Hardware.

| Messung | 1.6.7 | 1.7.0 |
| --- | ---: | ---: |
| Dauerhafte Sicherung, Median, 5.100 historische Aufnahmen / 50 Legs | 27,228 ms | 12,981 ms |
| Dabei neu geschriebene Live-JSON-Zeile | 1.833.577 Byte | 2.068 Byte |
| Status, 20 Sessions / 10.000 Bilder, erster Abruf, Median | 84,717 ms | 82,517 ms |
| Status derselben Daten, wiederholter Abruf, Median | 68,046 ms | 0,037 ms |
| Datensatzvorschau, 10.000 unterschiedliche Bild-Hashes, ein Lauf | 585,445 ms | 84,113 ms |

Die Bereiche der ersten Statusabfrage überlappen: dafür ist kein belastbarer Geschwindigkeitsgewinn belegt. Historische Blöcke werden weiterhin synchron serialisiert und verglichen, damit auch bisher mögliche Änderungen an bestehenden Wurf-/Bilddaten sicher erkannt werden. Die CPU-Arbeit wächst weiterhin mit der Partie. Datensatzversionen behalten eine vollständige eingefrorene Metadatenliste; Bildkompression, ZIP-Übertragung und Clientdarstellung sind in diesen Messungen nicht enthalten. Reproduzierbar mit scripts/benchmark-server-storage.ts.

## JavaScript tatsächlich angeforderter Module

Gleicher Produktionsserver-Test und Chromium, alter Stand 761e966 und neuer Stand; vollständige angeforderte JavaScript-Dateien, ohne CSS, WASM und Modelle. Gzip jeweils mit gleichem gzipSync-Verfahren je Modul berechnet.

| Einstieg | Vorher, roh / gzip | Nachher, roh / gzip | Verringerung |
| --- | ---: | ---: | ---: |
| Spiel-App beim Start | 1.279.052 / 403.146 Byte | 1.185.261 / 381.799 Byte | 7,33 % / 5,30 % |
| Kamera-App /scorer | 1.456.286 / 461.599 Byte | 807.805 / 258.561 Byte | 44,53 % / 43,99 % |

Die Spiel-App lädt ScorerApp nicht, die Kamera-App lädt App und Einstellungseditoren nicht. Training, Effekte, Sicherung und Log laden erst beim Öffnen. Einschließlich geöffneter Trainingseinstellungen wurden 1.228.189 Byte JavaScript angefordert. Das Aufteilen der Hauptdatei allein wäre kein entsprechender Größenbeleg, weil gemeinsame Module mitgezählt werden müssen.

## Prüfungen und Grenzen

- 1.557 Unit-Tests in 108 Dateien bestanden, einschließlich drei nach zusätzlichem Review ergänzter Fehlerfälle zur Cache-Invalidierung.
- Fünf Kamera-Browserfälle bestanden: USB und zwei Handys, getrennte Einstellungen, Offline-Auswahl, Videopause, frische Kalibrierbilder, Vorschau ohne Encoder und manuelle Leerbestätigung.
- Vier Produktions-Browserfälle bestanden: tatsächliche Modul-Anfragen, Offline-Editor-Wiederholung, Sichtbarkeit/Berechtigungswechsel und geordneter Spielstart nach Wiederverbindung.
- Audio-, Trainingsbild-, Wurflösch- und importierte GIF-Regressionen geprüft; automatischer Ton zusätzlich mit altem App-Mute und abgeschalteten GIFs getestet.
- Echte WebGPU-Shader-Ausführung mit Softwareadapter und Vergleich gegen die ursprünglichen Shader bestanden.
- Zwei reale Standalone-Builds liefen gleichzeitig erfolgreich. 556 Quell-/Builddateien einschließlich gemeinsamem dist wurden davor/danach gehasht und blieben unverändert. Beide ZIPs sind lesbar; das Archiv enthält die sieben vorgesehenen Dateien.
- Der Standalone-Build umfasst Produktionsbuild und alle drei TypeScript-Projekte. Keine Änderungen an installierten Dependency-Versionen.

Die GPU-Prüfung verwendete den Softwareadapter SwiftShader und führte die echten Shader aus. Eine physische GPU sowie iPad-/iPhone-Hardware standen hier nicht zur Verfügung. Deshalb gibt es keine Hardware-Leistungsbehauptung. Die Kamera-Browserfälle verwenden mehrere isolierte Geräte mit kontrollierten Testbildern.

Neue Spielstandsicherungen verwenden ein versioniertes Blockformat. Alte vollständige JSON-Sicherungen werden beim nächsten erfolgreichen Speichern migriert. Beim Downgrade auf alten Anwendungscode muss auch eine passende Datensicherung zurückgespielt werden; der alte Leser versteht die neuen historischen Blöcke nicht. Vor dem installierten Add-on-Update wird deshalb die Home-Assistant-Sicherung angefordert.
