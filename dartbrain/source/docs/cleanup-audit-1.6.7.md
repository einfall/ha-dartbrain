# DartBrain – Codeprüfung und Bereinigung 1.6.7

Stand: 3. Dezember 2026. Geprüft wurden Client, Server, gemeinsamer Protokoll-/Wertungscode, Kamera-/Medienpfade sowie Build-, Paket- und Testkonfiguration. Grundlage waren Referenz- und Importanalysen, die strengeren Compilerprüfungen, gezielte Prüfung der Ressourcenlebenszyklen und reproduzierbare Regressionstests. Das ist keine Garantie, dass jede mögliche Fehlersituation oder jede Hardwarekombination geprüft wurde.

## Umgesetzt

| Bereich | Konkrete Bereinigung | Nachweis / Wirkung |
| --- | --- | --- |
| Nicht verwendeter Clientcode | Vier unbenutzte Imports, `GithubIcon`, `lib/version.ts` und dessen globale Typdeklaration entfernt | Keine Verbraucher in App oder Tests; alle 180 verbleibenden Client-Module sind von den Laufzeiteinstiegen erreichbar |
| Tote Build-Verdrahtung | Ungenutztes Lesen der Paketversion und die zugehörige Vite-Konstantenersetzung entfernt | Zur entfernten Clientkonstante gab es keinen Verbraucher; Paket-/Add-on-Versionierung bleibt erhalten |
| Nicht verwendeter Servercode | Unreferenzierten Wrapper `isIntegratedCamera()` entfernt | Die tatsächlich verwendete Kennzeichnung temporärer Kameras bleibt erhalten |
| Bewegungserkennung | Endgültiges, wiederholbar sicheres `dispose()` ergänzt | Intervall, Schleifen- und Badge-Timer enden; verspätete Rückmeldungen werden unterdrückt |
| Kameraressourcen | Finales Runtime-Unload wartet auf aktive Analysen und gibt eigene CPU-Fläche, acht GPU-Puffer und Textur frei | Normales Stoppen/Neustarten bleibt möglich; das gemeinsam verwendete GPU-Gerät wird nicht zerstört |
| Statische Downloads | Dateistream und HTTP-Antwort über `pipeline()` gemeinsam beendet | Zwölf abgebrochene lokale Downloads ließen vorher zwölf Deskriptoren offen; nach dem Fix blieb die Anzahl bei 23 → 23 |
| Compiler | `noUnusedLocals` und `noUnusedParameters` für Client und Server aktiviert | Neue ungenutzte lokale Variablen, Imports und Parameter lassen den regulären Build fehlschlagen |
| Abhängigkeiten | `@mantine/hooks` 9.7.1 und `react-resizable` 3.2.0 ausdrücklich als direkte Build-Abhängigkeiten deklariert | Beide werden direkt importiert, waren bisher aber nur transitiv vorhanden. Bereits gesperrte Paketversionen bleiben gleich |
| Lokale Dateien | `*.local.config.ts` aus Git und Docker-Kontext ausgeschlossen | Private Testkonfigurationen bleiben lokal; erzeugte Daten, Schlüssel und Nutzerdateien wurden nicht als „toter Code“ gelöscht |

Die Bereinigung ist bewusst gezielt. Dynamische Spielmodi (`import.meta.glob`), der per URL geladene Vision-Worker, öffentlich nutzbare Typen, getestete Diagnose-/Aufräum-Schnittstellen sowie die unterstützten Modelle und WASM-Fallbackvarianten werden weiterhin benötigt. Aus einem fehlenden direkten Import allein folgt dort nicht, dass die Datei entfernt werden darf.

## Prüfungen

- 1.515 Unit-Tests in 103 Dateien bestanden.
- Fünf isolierte Kamera-Browserfälle bestanden: USB plus zwei Handys, getrennte Zoom-/Kalibrierwerte, Offline-Auswahl, Videopause, Vorschau ohne Encoder und manuelle Leerbestätigung.
- Produktionsbuild mit Client-, Server- und Node-TypeScript bestanden, einschließlich der neuen Prüfungen auf ungenutzten lokalen Code.
- Paketmanifest und Lockdatei mit `npm ci --dry-run --ignore-scripts --offline --audit=false --fund=false` abgeglichen. Der Prüflauf war erfolgreich; es wurden keine Dependency-Installationsskripte ausgeführt.
- Neue Lifecycle-Tests prüfen Timerende, Wiederverwendbarkeit nach Reset, idempotentes finales Dispose und verzögertes GPU-Capture/Readback vor Ressourcenfreigabe.
- Neue HTTP-Tests prüfen zwölf abgebrochene Dateiübertragungen sowie einen Lesefehler. Der Abbruchtest schlägt mit dem ursprünglichen Code fehl und besteht mit der Korrektur.
- Die bestehende Build-Warnung zur großen Hauptdatei bleibt: ungefähr 1.279 kB JavaScript bzw. 407 kB gzip, zusätzlich etwa 177 kB für ScorerApp. Ungenutzte Imports waren zum Teil bereits vom Bundler entfernt; die Quellcodebereinigung allein ist deshalb kein belegter Startzeit- oder Größengewinn.

Das diskbasierte `CLIENT_DIR`-Serving war vom Streamleck betroffen. Der eingebettete Einzeldatei-Build liefert Buffer aus und war von diesem konkreten Dateideskriptorleck nicht betroffen.

## Weitere Optimierungen, priorisiert und noch nicht umgesetzt

| Priorität | Befund und Code | Empfohlener nächster Schritt | Erforderliche Absicherung |
| --- | --- | --- | --- |
| P1 | [Videoempfänger](../src/client/media/videoReceiver.ts#L99): Ein einmal erzeugter Decoder wird nach Fehlern nur mit Keyframe-Anforderungen weiterverwendet; bei geschlossenem Decoder verwirft der Empfang dauerhaft neue Frames | Decoder nach einem solchen Fehler neu erzeugen und neu konfigurieren | Realistische Fehlerzustände im Test, alte Ausgaben sicher verwerfen, wiederholte Fehler begrenzen |
| P2 | [LiteRT-Initialisierung](../src/client/vision/model.ts#L99): Auch ein abgelehntes Initialisierungs-Promise bleibt gespeichert | Fehlgeschlagene Initialisierung kontrolliert erneut erlauben | Test „erster Versuch fehlschlägt, zweiter gelingt“, keine parallele doppelte Initialisierung |
| P2 | [Haupteinstieg](../src/client/main.tsx#L5) importiert die gesamte Spiel-App vor der Auswahl von `/scorer`; [Einstellungen](../src/client/components/dartbrain/DartBrainSettings.tsx#L8) laden umfangreiche Editoren direkt | App- und Einstellungsgrenzen gezielt nachladen | Ausgegebene Chunks und tatsächliche Netzwerkanfragen messen; Kamera-Start und Offline-Verhalten testen |
| P2 | [Sammlungsstatus](../src/client/components/dartbrain/collectionApi.ts#L20) fragt alle 1,5 Sekunden ab; [beobachtbare Spiele](../src/client/hooks/useWatchableMatches.ts#L36) alle zwei Sekunden, auch bei verstecktem Tab | UI-Polling bei versteckten Tabs pausieren, bei Rückkehr sofort auffrischen; fehlende Berechtigungen ohne dauernde Wiederholung behandeln | Serveraufzeichnung und Erkennung müssen unabhängig weiterlaufen; Berechtigungswechsel berücksichtigen |
| P2 | [Sammlungsstatistik](../src/server/trainingCollection.ts#L160) führt mehrere synchrone Aggregationen je Session pro Statusabruf aus | Aggregationen bündeln, benötigte Zähler zwischenspeichern und bei Änderungen invalidieren | Große Bildsammlungen messen; korrekte Zähler nach Korrektur/Löschen prüfen |
| P2 | [Datensatzaufbau und Export](../src/server/trainingCollection.ts#L511) laden umfangreiche Metadaten und fragen Vorherbilder je Bild einzeln ab | Metadaten per Join und in begrenzten Blöcken lesen | Gefrorene Datensatzstände, Export-Pins und gleichzeitige Aufnahmen erhalten |
| P2 | [Lokale Sicherung](../src/server/localMatchStorage.ts#L35) serialisiert die komplette Partie bei jeder Mutation synchron in SQLite | Zuerst lange Partien messen; danach inkrementelle Speicherung oder separaten Worker prüfen | Absturz-/Neustart-Wiederherstellung und Schreibreihenfolge sichern |
| P2 | [Kameravorschau](../src/client/components/RemoteCameraPanel.tsx#L15) zeichnet per Animation Frame, auch für statische Kalibrierbilder | Nur neue Frames bzw. Änderungen zeichnen oder Vorschau-Frequenz begrenzen | Kalibrierung, Linsenänderung und Bildaktualisierung dürfen nicht stehen bleiben |
| P3 | [WebSocket-Warteschlange](../src/client/hooks/useWebSocket.ts#L130) sammelt Nachrichten ohne allgemeine Größen-/Altersgrenze | Zustandsmeldungen zusammenfassen und mit Ablauf versehen; Spielbefehle separat behandeln | Keine alten Würfe nach Reconnect nachspielen, Reihenfolge gültiger Befehle erhalten |
| P3 | [Broadcasts](../src/server/connections.ts#L100) serialisieren pro Empfänger; [Kamerazuordnung](../src/server/scoringDevices.ts#L201) durchsucht Clients wiederholt | Sichere Serialisierung wiederverwenden und Session-Indizes pflegen | Empfängerspezifische Redaktion und Eigentümerwechsel erhalten |
| P3 | [Motion-Shader](../src/client/vision/motion.ts) schreibt einen Graustufenpuffer, den Produktion nicht wieder liest | Entfernung des Puffers und der zusätzlichen Berechnung separat messen | Echte GPU-Hardware und Ergebnisgleichheit prüfen; keine Shaderänderung ohne diesen Vergleich |
| P3 | `wsHandler.ts` umfasst rund 1.600 Zeilen, `App.tsx` rund 900 | Nachrichten- und UI-Bereiche nach klaren Verantwortlichkeiten trennen | Autorisierung, Seiteneffekte und Spielzustände durch bestehende Tests sichern |
| P3 | [Standalone-Build](../scripts/build-mjs.sh#L75) überschreibt kurzzeitig eine Quelldatei und restauriert einen festen Stub | Einbettung in einem Build-Staging-Verzeichnis erzeugen | Parallele Builds und exakte Wiederherstellung des Arbeitsstands testen |

Der Decoderbefund wurde zusätzlich mit einer isolierten Simulation eines geschlossenen Decoders geprüft. Die zugrunde liegende Zustandsänderung ist in der [WebCodecs-Spezifikation, Close VideoDecoder](https://www.w3.org/TR/webcodecs/#close-videodecoder), beschrieben. Die übrigen Skalierungsvorschläge sind aus den konkreten Codepfaden abgeleitet; ihre Laufzeitgewinne sind noch nicht profiliert. Prioritäten sind technische Einschätzungen dieses Reviews.
