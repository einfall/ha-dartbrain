## 1.16.5

- Die Wertung fängt vorübergehende Speicherfehler ab und verwirft gepufferte Meldungen getrennter Kameras.
- Ungültige Spielstände blockieren die Wiederherstellung anderer Partien nicht. Das Spielprotokoll versucht nach Schreibfehlern einen Wiederanlauf.
- Bestätigte Treffer können nach einem Zeitlimit ohne das Zusatzmodell gemeldet werden. Eine verworfene Meldung wird nicht als bereits gesendet behandelt.
- Der Home-Assistant-Proxy kann ein fest im privaten App-Datenspeicher hinterlegtes HTTPS-Zertifikat verwenden.

## 1.16.4

- Spielprotokoll und Trefferbilder zeigen Hauptmodell, Zusatzmodell und die gespeicherten Konfidenzen.
- Board und Live-Ansicht zeigen FPS und Datenrate oben rechts und reservieren drei Zeilen für den Erkennungsstatus.

## 1.16.3

- Das authentifizierte Home-Assistant-Panel kann die privaten Spitzendetektoren über den eingerichteten Ingress-Proxy laden.

## 1.16.2

- Privat bereitgestellte Modelle von Dart Sense und DeepDarts sind auf freigegebenen Spielanzeigen und gekoppelten Kameras ohne eigenen Dateiimport verfügbar.

## 1.16.1

- Dart Sense und DeepDarts D2/D1 lassen sich im Modell-Tab als lokale Dateien importieren und im Kameramenü als experimentelle Spitzendetektoren einsetzen.
- Externe Modelle verfeinern die Position von bestätigten Treffern im gleichen Feld. DartBrain sichert Feld, Anzahl und Leerprüfung ab.

## 1.16.0

- Pro Kamera lassen sich DartBrain 960/1280 und der experimentelle dartscribe-Spitzendetektor wählen. Die Kamera zeigt das tatsächlich aktive Modell und wartet beim Wechsel auf eine leere Scheibe.
- Der Modellvergleich wertet dieselben Referenzbilder oder unabhängig geprüften Originalaufnahmen mit gemeinsamer Kalibrierung aus. Er zeigt Spitzen, Feldtreffer, Abweichungen und Laufzeiten.
- Privat bereitgestellte Modelle von Dart Sense und DeepDarts D2/D1 stehen nach erfolgreicher Prüfung für lokale Bildvergleiche bereit.

## 1.15.24

- Die Leerprüfung zeigt direkt am Board, welche Kamera noch eine Spitze meldet und wie aktuell ihre Meldung ist.
- Übersehene oder doppelt erkannte Würfe lassen sich direkt im Spiel mit je einem Bild der verfügbaren Kameras in der lokalen Wurfdiagnose sichern.
- Weit entfernte Zusatzkandidaten nach einem von zwei Kameras bestätigten ersten Wurf werden nachgeprüft, bevor sie gewertet werden.

## 1.15.23

- Bereits in der Leerprüfung sichtbare schwache Kandidaten außerhalb des Doppelrings werden beim Freigeben auch dann wiedererkannt, wenn ihre Konfidenz erst anschließend über die Wertungsschwelle steigt.

## 1.15.22

- Die Leerprüfung verwendet frische Beobachtungen auf der Scheibe. Alte Dartpositionen und Fehlkandidaten außerhalb der Scheibe blockieren die Freigabe nicht mehr.

## 1.15.21

- Die Checkout-Heatmap zeigt die Trefferquote der Runde und Prozentanteile pro Zahl um die Dartscheibe.

## 1.15.20

- Eine laufende Kamera meldet ihren Zustand nach einer Wiederverbindung erneut, bevor sie weitere Würfe sendet.
- Zwei zeitnahe Einzelmeldungen des ersten Darts nach bestätigtem Leerstand können trotz abweichender Position als ein Wurf gewertet werden. Bereits bekannte, eng gruppierte Spitzen werden pro Kamera eindeutig zugeordnet.
- Ein stabiler neuer Treffer kann auch bestätigt werden, wenn ein früherer Dart weiter sichtbar ist, seine Konfidenz aber gesunken ist.

## 1.15.19

- „Letztes Spiel“ zeigt gewertete Aufnahmen und die Legs der jüngsten gespeicherten Partie auch ohne reguläres Matchergebnis.
- Titel, Profilauswahl und Tabs bleiben beim Scrollen in der Spielerstatistik sichtbar.
- Der Abbruchdialog auf der Startseite weist auf unbestätigte Würfe und Checkouts hin.
- Die Trefferverteilung neu gespeicherter Aufnahmen zählt leere Dartplätze nicht als Fehlwürfe.

## 1.15.18

- Die manuelle Wurfeingabe zeigt das Profilbild vor dem Spielernamen und behält beim Wechsel zwischen „Alle“, „Punkte“ und „Scheibe“ ihre Größe. Die Einzelansichten nutzen den Platz für größere Bedienelemente.

## 1.15.17

- Die Spielanleitung und ihre PDF-Fassung zeigen die aktuelle DartBrain-Oberfläche mit neuen Aufnahmen in iPad-Auflösung.

## 1.15.16

- Die Kopfzeile der lokalen Spielvorbereitung enthält keinen separaten Kamera-Check mehr.

## 1.15.15

- DartBrain verwendet die aktuellen Namen für Konfigurationsdateien und Startvariablen. Lokale Konfigurationsdateien bleiben von Repository und Paket ausgeschlossen.

## 1.15.14

- Einstellungen und Spielanleitung öffnen als eigene Seiten im gewählten DartBrain-Theme. Die Zurück-Navigation führt zur vorherigen Ansicht.
- Der Home-Assistant-Tab erklärt die erforderliche Gerätefreigabe. Vorübergehende Fehler können weiterhin mit „Erneut versuchen“ geprüft werden.
- In Whac-A-Mole wird der Bonuswurf wieder gedimmt, solange er nicht verfügbar ist.

## 1.15.13

- Die Spielerstatistik hat eine beim Scrollen sichtbare Navigationsleiste mit direkten Sprüngen zu Treffer-Heatmap, Trefferverteilung und X01 nach Legs. Auf schmalen Bildschirmen bricht die Leiste um.

## 1.15.12

- Auf Tablets nutzen die Startseitenkarten dieselbe Inhaltsbreite und größere Beschriftungen. In der Profilverwaltung sind Suche, Profilkarten und Avatare größer, und die Liste beginnt direkt unter der Suche.

## 1.15.11

- Die Spielerstatistik zeigt Prozentanteile direkt an der Scheibe und erlaubt den Wechsel zwischen Gesamt, den letzten 30 Tagen und dem letzten abgeschlossenen Spiel. Checkout- und Siegquote zeigen die Anzahl und im 30-Tage-Zeitraum den Vergleich mit den 30 Tagen davor.

## 1.15.10

- Die manuelle Wurfeingabe hat größere Punktefelder, eine direkt bedienbare Scheibe und „Wurf löschen“. DartBrain merkt sich die gewählte Ansicht „Alle“, „Punkte“ oder „Scheibe“ im Browser.

## 1.15.9

- Farbige Wertschaltflächen öffnen zentrierte, thematisch gestaltete Auswahldialoge im lokalen Spielaufbau. Gewinnziele sind größer und ihre Zahlen hervorgehoben.

## 1.15.8

- Die bebilderte Spielanleitung öffnet sich von der Startseite und den Einstellungen direkt in DartBrain.

## 1.15.7

- Benachrichtigungsglocke neben Vollbild mit Meldungsverlauf und Badge für ungelesene Spiel-, Verbindungs- und Kamerameldungen.

## 1.15.6

- Gleich hohe Bedienelemente für Sortierung und Spielerzahl. Board, Scores und Darts haben eigene Symbole in den Kartenüberschriften.

## 1.15.5

- Größere Schrift für laufende Spiele auf der Startseite und eine dezente rote Fläche für „Spiel beenden“.

## 1.15.4

- Höhere Spielbuttons für Ansicht, Kameras und manuelle Wertung. Trefferbilder und Leerzustände erhalten eine Kontur im Theme, und der Platzhaltertext sitzt mittig.

## 1.15.3

- Größere Desktop-Ansichten für Startseite, Spielaufbau, Profile und Statistiken. Das Match nutzt die Fensterhöhe für die Scheibe und zeigt den Restscore und die Bedienflächen größer an.
- Lokale Spieleinstellungen im DartBrain-Theme mit Symbolen, gut lesbaren Auswahlzeilen und deutschen Bezeichnungen für Startpunktzahl, Spielregeln und Gewinnformat.

## 1.15.2

- Spieleinstellungen in kompakten Gruppen mit frei wählbarer X01-Startpunktzahl.
- Die Fehlwurf-Rückfrage öffnet einen Dialog und lässt die Spielkarten gleich groß.
- Die integrierte Kamera zeigt ihre Gerätebezeichnung oder einen gespeicherten Wunschnamen.

## 1.15.1

- Die Startseite zeigt die Version des geladenen App-Builds.
- Der optionale Kamera-Checkout ist oben unter Einstellungen → Spiel erreichbar.
- Unter der Scheibe stehen Konfidenz und Prüfhinweise für Kameratreffer.
- Die Erkennung verwirft Punkte außerhalb der Scheibe und vergleicht bei mehreren Bestätigungsbildern auch das Trefferfeld. Der Prüfhinweis greift bis 3 mm am Draht.

## 1.15.0

- Kamera-Darts lassen sich direkt am Wurf mit Trefferbild und erkanntem Wert prüfen. Bestätigen, korrigieren oder eine Doppelzählung löschen.
- Lokale X01-Partien können erkannte Checkouts vor Siegereffekt und Rundenübersicht zur Bestätigung vorlegen. Aktivierbar in den Spieleinstellungen.
- Optionaler Kamera-Check vor dem Start mit Vorschau, Verbindungsstatus und sichtbarer Checkliste für Bildausschnitt, Licht und leere Scheibe.
- Bei Kameraausfall lässt sich in derselben Partie auf manuelle Eingabe wechseln. Beim Wechsel zurück wartet die Wertung auf eine leere Scheibe.

## 1.14.0

- Neue Treffer benötigen pro Kamera wahlweise 1, 2 oder 3 frische Bestätigungsbilder; Standard 2. Die Leerprüfung bleibt mindestens zweifach abgesichert. Einstellungen funktionieren auch für gekoppelte Kameras vom iPad aus und bleiben je Kamera gespeichert.
- Spitzen- und Scheibenkonfidenz werden verständlich als Prozentwerte angezeigt; die Spitzenschwelle bleibt standardmäßig bei 80 %. Bekannte Dartpositionen werden gegen schwankende Modellpunkte stabilisiert, ohne den Abstand für benachbarte echte Darts pauschal zu vergrößern.
- Wiederholte unsichere Treffer erzeugen eine private Prüfmeldung statt automatisch Punkte. Kameraausfälle und Wiederverbindung erscheinen unabhängig von der Board-Ansicht als Notifikationen.
- Installationsweiter Caller mit dauerhaft lokalen Stimmenpaketen. Zehn zentrale Downloadquellen, sichere ZIP-/ADC-CSV-Importe, URL-Einzeldateien, Fortschritt, Hörprobe, Austausch nach Validierung und Löschung. Keine externen Wiedergabe-URLs oder Geräte-TTS im Spiel.
- Lokale Stimme oder Zufallsauswahl, Caller-Lautstärke, Einzelwürfe, Aufnahmesummen, Checkout-Hinweise und Spielereignisse. Zusammengesetzte Ansagen bleiben in derselben Stimme; alte Würfe werden nach Neuladen nicht erneut vorgelesen.
- Individuelle Treffer-Sounds haben für dasselbe Ereignis Vorrang; visuelle Regeln lassen den Caller zu. Gemeinsame Tonwarteschlange und Web-Audio-Verstärkung für Safari/iPadOS.
- Caller-Dateien als neue Soundquelle unter Treffer und Effekte. Eine zugeordnete Datei bleibt als eigener Effektsound erhalten, wenn das Stimmenpaket gelöscht wird.
- Einstellungen als JSON und ausgewählte Stimmenpakete als ZIP exportieren/importieren. Vorschau, Suche und Wiedergabe arbeiten lokal; große Dateilisten werden nur bei Bedarf geladen. Anleitung aktualisiert.

## 1.13.0

- Hell · Studio als Voreinstellung ab dem ersten Rendern, auch für die Kameraansicht und bei gesperrtem oder ungültigem Webspeicher. Explizite gespeicherte Auswahlen bleiben erhalten.
- Höherer Textkontrast für „Kein Trefferbild“ in hellen und dunklen Karten.
- Drei zusätzliche helle Designs: Nordlicht, Lavendel und Wald. Einheitliche Bedienelemente, Board-/Gewinneransichten und geprüfte Text-/Rahmenkontraste.
- Angenommene öffentliche Spiel-Livebilder werden auf Teilnehmeranzeigen wieder sichtbar. Die Board-Auswahl unterscheidet automatische öffentliche Ansicht, bewusst gewählte Grafik und private Geräte; akzeptiertes Livevideo bleibt über „Ansicht → Livebild im Spiel“ erneut wählbar.
- Verhindert doppelte Einladungsbeitritte unter React StrictMode, die sofort gestartete Partien wieder auf Home zurückführen konnten.
- Nicht verfügbare WebRTC-Verbindungen fallen auch bei einem Konstruktorfehler kontrolliert auf die JPEG-Vorschau zurück; Wiederholungen bleiben begrenzt.
- Tonstatus liest einen bereits laufenden AudioContext sofort ein, statt einen überflüssigen Aktivierungshinweis anzuzeigen.
- Nach einem bestätigten Home-Abbruch werden widerrufene Wiederaufnahmeplätze verworfen. Der Abbruchdialog gibt den Tastaturfokus beim Schließen zurück.
- Schwebende Meldungstexte blockieren keine darunterliegenden Dialogaktionen mehr. Effektregel-Löschbestätigungen öffnen im aktiven Modal-Stack über den Einstellungen.
- Ratenbegrenzung verträgt rückwärts korrigierte Systemzeit; Backup-Ergänzungen vergleichen identische verschachtelte Ergebnisdaten strukturell.
- Sicherheitsupdates für ws und react-router; bekannte Abhängigkeitsmeldungen behoben.
- Bebilderte Spielanleitung um Theme-Auswahl erweitert und veraltete Browser-Testabläufe auf die aktuelle Navigation und Profilwahl angepasst.

## 1.12.1

- Gewinnerdialog mit Theme-Kartenkopf, Profilbild, einheitlichem Pokalsymbol und hervorgehobener Gewinnerüberschrift. Spieler-Tabs, Heatmap und feste Abschlussleiste bleiben erhalten.
- Eigenständig gestartete Home-Bildschirm-Web-Apps verwenden beim Vollbildknopf die Fenstervergrößerung und öffnen keinen zusätzlichen nativen Vollbildmodus samt Safari-X. Normale Browsertabs und eingebettete Ansichten behalten den bisherigen nativen Vollbildweg; bestehende native Sitzungen lassen sich weiter verlassen.
- Vollbild-Hilfe und Spielanleitung erklären die Safari-eigene Schließensteuerung und den Home-Bildschirm-Web-App-Modus.

## 1.12.0

- Spielansicht berücksichtigt die tatsächliche Höhe von Board-Titel, Status und „Board ist leer“. Tablet-Bedienkarten bleiben erreichbar; auf Handys kann weiter gescrollt werden. Höhenmessung und Hintergrund funktionieren auch bei verändertem App-Zoom.
- Verbindungs-, Spiel- und Kameramenüfehler erscheinen als schließbare Notifikationen, ohne das Board zu verschieben. Der Verbindungsstatus im Spielheader bleibt für Screenreader erhalten.
- Zwei-Finger-Zoom direkt auf der Kameravorschau, lokal und auf gekoppelten Geräten. Verwendet den angebotenen Geräte-Zoom, speichert je Kamera und schützt eingefrorene Kalibrierbilder vor unbeabsichtigten Zoomänderungen.
- Eine andere verbundene Spielanzeige derselben Installation kann lokale Partien nach Bestätigung abbrechen. Einstellungsrechte bleiben getrennt; Kamera-/Zuschauerverbindungen erhalten dadurch keine Abbruchberechtigung. Gewertete Aufnahmen bleiben ohne Matchsieg/-niederlage erhalten.

## 1.11.4

- Erholt Safari-Audio nach Rückkehr in die App und bei stehengebliebener Audio-Uhr; prüft die Freigabe nach dem Laden erneut. Wiederaufnahme bleibt begrenzt und wird bei gleichzeitigen Ereignissen zusammengefasst.
- Unterscheidet bewusst tonlose Effektregeln von Ladefehlern. Audiozustand, Wiedergabephase und Audio-Uhr bleiben für die Fehleranalyse sicher im Spielprotokoll erhalten.
- Sichtbare Vollbild-Hilfe bei fehlender Browserunterstützung: Home-Bildschirm-Web-App für eine Ansicht ohne Safari-Adressleiste. Die alternative Fenstervergrößerung ist entsprechend beschriftet; natives Element-Vollbild bleibt erhalten.

## 1.11.3

- Dynamische Spielart wie „301 — Straight Out“ direkt unter BOARD im Board-Kopf statt in der Spielkopfzeile.
- Logo und DartBrain bleiben auch auf dem Handy in einer einzeiligen, 52 Pixel hohen Kopfleiste sichtbar. Kameraoptionen bleiben rechts im Board-Kopf; der kompakte Zuschauer-Ausstieg behält seine vollständige Beschriftung für Hilfstechniken.

## 1.11.2

- „Spiel beenden“ aus der Kopfzeile laufender lokaler Partien entfernt. Der Abbruch bleibt auf Home und in der Rundenübersicht erreichbar; Zuschauer- und sonstige Ausstiege bleiben verfügbar.
- Größeres DartBrain-Logo bei unveränderten Headerhöhen.
- Neuer Home-Eintrag „Anleitung“ öffnet die aktuelle bebilderte Spielanleitung mit PDF-Download in einem eigenen Tab, auch unter Home-Assistant-Ingress.

## 1.11.1

- Sichtbare Umrandung für „Spiel fortsetzen“ auf Home. Deaktivierte Sitzungsaktionen wie „Spiel beobachten“ behalten einen zum hellen und dunklen Design passenden Rahmen.

## 1.11.0

- Private WebRTC-Videovorschau für gekoppelte Kameras: Board und Kameramenü verwenden denselben Videostream. Die Vorschau benötigt keine Spielfreigabe, bleibt an das gekoppelte Besitzergerät gebunden und beendet sich nach dem letzten Verbraucher; Wurferkennung und Trefferübermittlung laufen weiter.
- Einzelbild-Vorschau nur bis zum tatsächlich dargestellten Livebild und bei einer Unterbrechung. Laufendes Video stoppt regelmäßige JPEG-Anfragen; Wiederverbindung erfolgt ohne parallele Videoverbindung. Livevideo und Einzelbild-Vorschau werden gekennzeichnet, Board-Empfangswerte und Kamera-Sendewerte passend erfasst.
- Kalibrieren friert ein frisches Bild in Modellauflösung mit aktuellem Erkennungsbildausschnitt ein. Nur „Bild aktualisieren“ ersetzt es. Speichern/Abbrechen kehrt zur bewegten Vorschau zurück; veraltete Antworten einer anderen Quelle werden verworfen.
- Kamera-Zustände werden nach dem Start und der Bildaufnahme frisch gelesen. Strenge Bildreferenzen bleiben beim Zugriff des Kamerageräts über Home Assistant unverändert; Proxy-Adressen werden ausschließlich für HTTP verwendet.
- Kamera- und Bildsammlungssymbole entfallen auch auf Home und Spielen. Über Einstellungen → Kamera → Kameramenü öffnen bleiben alle Geräte-Tabs und Bildsammlung erreichbar. Das Öffnen startet keine ausgeschaltete Kamera.
- Bebilderte Spielanleitung und PDF aktualisiert.

## 1.10.0

- Persönliche Statistik zählt bereits gewertete Aufnahmen einer noch nicht regulär beendeten Partie. Profil- und Match-ID verhindern Doppelzählung beim Fortsetzen; Korrekturen ersetzen den bisherigen Stand. Gewertete Punkte und Darts bleiben nach einem Abbruch gespeichert, vollständige Legs zählen, Siege/Niederlagen entstehen erst nach regulärer Entscheidung.
- Eindeutig gespeicherte lokale Partien werden beim Start anhand ihrer Profil-IDs berücksichtigt. Protokolle mit bloßen Spielernamen werden nicht automatisch Profilen zugeordnet. Teilstände bleiben beim Sichern und Wiederherstellen als solche erhalten.
- Beide Statistikzugänge zeigen dieselben gespeicherten Werte, einschließlich Punkten und der Kennzeichnung „Ohne Matchwertung“ für Teilstände.
- Kleine Board-Pills zeigen die tatsächlich dargestellte Bildrate und die empfangene Vorschau-Datenrate der gewählten Kamera. Lokale USB-Vorschauen zeigen „Lokal · 0 MB/s“, Einzelbilder ihre tatsächliche Frequenz, die Grafik keine Kamera-Pills. Messwerte werden kurz gemittelt und beim Quellenwechsel zurückgesetzt; die Sende-Messwerte im Kameramenü bleiben getrennt.

## 1.9.0

- „Bildsammlung & Modelltraining“ als eigener Tab im Kameramenü neben den Geräte-Tabs. Alle bisherigen Sammlungs-, Bildprüfungs-, Export- und Datensatzfunktionen bleiben erreichbar; in der Spielkopfzeile entfallen Sammlungs- und Leave-Symbol.
- Nativer Vollbildmodus für die gesamte Spieloberfläche über die verfügbare Standard- oder WebKit-API, mit demselben Symbol zum Verlassen. Bei fehlender Unterstützung bleibt eine gekennzeichnete bildschirmfüllende Ansicht; Browserleisten kann die App dann nicht ausblenden.
- Feste, auch auf dem Handy und bei App-Zoom erreichbare Startleiste für lokale Spiele. Die letzte Einstellung lässt sich vollständig über die Leiste scrollen.
- Spielart, Modusoptionen, Legs und Sets werden sofort im Browser gespeichert und für das nächste neue lokale Spiel vorausgewählt. Online-Räume und explizite Rückspiele behalten ihre eigenen Vorgaben.
- Gemeinsame, am Kameragerät gemessene Übertragungswerte auf Handy und iPad: tatsächliche gesendete Bildrate, Auflösung und Bild-Nutzdatenrate über ein Drei-Sekunden-Fenster. Trefferfotos, eingefrorene Kalibrierung, fehlende und veraltete Übertragungen erhalten eigene Anzeigen.
- Neue bebilderte Spielanleitung mit Geräte-Einrichtung, Kalibrierung, Spielkorrektur, Rundenübersicht, Bildsammlung, Vollbildgrenzen und PDF-Ausgabe.

## 1.8.0

- Board-Kopf mit „Ansicht“ links neben dem ganz rechten Kamera-Symbol. Der aktive Kameraname steht rechtsbündig in einer zweiten Zeile; ohne Liveansicht „Grafische Scheibe“.
- Statussymbole neben dem gesamten ein- oder zweizeiligen Meldungsblock, einschließlich Suchsymbol und Scheibe mit Pfeil für eine nicht leere Scheibe.
- Gemeinsames Kameramenü mit einem Tab je Gerät. Dropdown, private Vorschau, Zoom und Kalibrierung bleiben im selben Tab; Öffnen wählt das angezeigte Gerät, Tabwechsel verändern die Board-Ansicht nicht.
- „Kamerabilder im Spiel teilen“ einmal oberhalb der Tabs. Private Vorschau und Steuerung funktionieren auch ohne diese Freigabe und ohne die Medienfreigabe der Kamera. Eigentümer-, Verbindungs- und Bildzugriffsschutz bleiben erhalten.
- Erkennungsmodell, Konfidenzen und regelmäßige Scheibenprüfung werden wie Zoom und Kalibrierung je physischer Kamera gespeichert. Bestehende Gerätewerte bleiben Vorgaben für Kameras ohne eigenes Profil.

## 1.7.1

- Korrigiert die Ladepfade nachgeladener Styles und Module hinter dem Home-Assistant-Proxy. Spielerauswahl und Avatare werden auch auf dem iPhone wieder als kompakte Profilkarten dargestellt; Direktzugriff und Neuladen tiefer Spielrouten bleiben erhalten.
- Grünen Verbindungspunkt aus der Kopfzeile entfernt. Der Verbindungsstatus bleibt zugänglich; bei Unterbrechung wird weiterhin gelb gewarnt.

## 1.7.0

- Ton wird automatisch bei der normalen Bedienung freigegeben. Keine separate App-Stummschaltung oder App-Lautstärke mehr; die Lautstärke und Stummschaltung des Geräts gelten. Browser können weiterhin eine erste Berührung verlangen. GIF-Anzeige bleibt separat schaltbar.
- Im Spiel sitzt die Kameraverwaltung auf dem Board: ein Kamera-Symbol mit Zahl der verbundenen Kameras; „Ansicht“ wählt Grafik, USB- oder Handy-Kamera. Zusätzliche Kamera-Schaltfläche in der Spielkopfzeile entfällt.
- VideoDecoder wird nach endgültigen Fehlern begrenzt neu erzeugt; fehlgeschlagene LiteRT-Initialisierung kann wiederholt werden. Nicht genutzten GPU-Graustufenpuffer nach Ergebnisvergleich entfernt.
- App, Scorer und Einstellungseditoren werden bedarfsgerecht geladen; fehlgeschlagene Editor-Downloads lassen sich ohne Verlust der Partie erneut laden. Versteckte UI-Abfragen pausieren, Berechtigungsfehler werden nicht dauerhaft wiederholt.
- Sammlungsstatus mit invalidiertem Aggregatcache und Datensatz-Metadaten in begrenzten Join-Abfragen. Lokale Spielstände speichern historische Aufnahmen in versionierten Blöcken und bleiben synchron/transaktional gesichert.
- Vorschau für statische Kalibrierbilder zeichnet nur bei Änderungen, Live-Vorschau begrenzt auf 10 fps. WebSocket-Warteschlange erhält Größen-/Altersgrenzen; alte Würfe werden nach Wiederverbindung nicht nachgespielt.
- Session-Indizes und sichere Broadcast-Serialisierung; Spielbefehle und App-Routen in eigene Module getrennt. Standalone-Builds arbeiten in eigenen temporären Verzeichnissen und ändern keine Quellen.
- Details, Messwerte, Prüfungen und Migrationshinweise in docs/optimizations-1.7.0.md.

## 1.6.7

- Ungenutzte Client-Imports, GithubIcon, ein nicht verwendeter Server-Wrapper sowie die ungenutzte Client-Versionskonstante samt Vite-Verdrahtung entfernt. Dynamische Spielmodi, Vision-Worker und getestete Diagnose-Schnittstellen bleiben erhalten.
- Client- und Server-Builds prüfen künftig auch ungenutzte lokale Variablen und Parameter. Bereits direkt importierte Mantine-Hooks und Resizable-Styles sind ausdrücklich als direkte Build-Abhängigkeiten deklariert, ohne Versionswechsel installierter Pakete.
- Ressourcenbereinigung beim endgültigen Entladen der Bewegungserkennung und bei abgebrochenen statischen Downloads; bestehende Kamera-Stop-/Neustart- und Auslieferungswege bleiben erhalten.
- Lokale Playwright-Konfigurationen aus Git- und Docker-Kontext ausgeschlossen. Detaillierte Prüfung und priorisierte weitere Optimierungsmöglichkeiten in docs/cleanup-audit-1.6.7.md.

## 1.6.6

- Board-Widget: „Board ist leer“ bei gesperrter Aufnahme mit ausdrücklicher Bestätigung durch den spielberechtigten Besitzer. Nur die eigene Sperre wird aufgehoben, keine Punkte geändert; Bestätigung wird protokolliert. Alte offene Kameraberichte werden verworfen und bekannte statische Spitzen nicht erneut gewertet.
- Wurf löschen auch im Punkte-Dialog früherer Aufnahmen. Versionierte Prüfung des gewählten Wurfs und Neuberechnung folgender Punktestände; Änderungen, die einen abgeschlossenen Legsieg verschieben würden, werden weiterhin abgewiesen. Trainingsbilder bleiben erhalten, die gelöschte Markierung wird ausgeschlossen.
- Kamerazuordnung berücksichtigt die im Log beobachteten Positionsverschiebungen bereits erkannter Darts. Eindeutige Zuordnung pro Kamera und Bild verhindert erneutes Zählen; mehrere gleichzeitig sichtbare eng gruppierte Spitzen bleiben getrennte Darts.
- GIFs spielen einmal ab und halten ihr letztes Bild bis zum Tonende. Dies gilt auch für animierte GIPHY-Bilder; Abbruch und Navigation räumen Bild und Ton weiter gemeinsam auf.

## 1.6.5

- Private iPhone-Vorschau ohne VideoEncoder jetzt über einen geschützten JPEG-Bildweg mit bis zu 960 px für das Board und der Modellauflösung für die Kalibrierung. Einmalige, kurzlebige Upload-Freigaben; Abruf nur durch die weiterhin zugeordnete Spielanzeige. Keine größeren WebSocket-Nachrichten und keine dauerhafte Bildspeicherung.
- Ausgewählte Handykameras erscheinen auch ohne WebRTC-Stream im Board. Unterbrochene/veraltete Bilder werden als wartend angezeigt statt unbemerkt auf die Scheibengrafik umzuschalten. Funktionierende Videostreams bleiben bevorzugt.
- Bust und Checkout haben Vorrang vor Feld-, Double-, Triple- und anderen Rundenregeln. Bust startet sofort beim entscheidenden Wurf und wird bei Weiter nicht wiederholt; je Ereignis weiterhin nur ein zufällig ausgewähltes GIF.
- Beim Rundenwechsel bleibt eine von allen Kameras bestätigte leere Scheibe freigegeben, auch wenn bereits das nächste leere Berichtsfenster begonnen hat. Neue Nichtleermeldungen sperren weiterhin; keine Kamera wird aus der Leerprüfung ausgeschlossen.

## 1.6.4

- Externe Handykameras erhalten den Leerprüfzustand ihres eigenen Boards und prüfen nach Weiter erneut, auch ohne Bewegung oder aktivierte regelmäßige Scheibenprüfung. Frische Nichtleermeldungen widerrufen ältere Leermeldungen; alle aktiven Kameras bleiben erforderlich.
- Private Kameravorschau in den Einstellungen zusätzlich über den eigenen Steuerkanal: aktuelle, größenbegrenzte JPEG-Bilder auch ohne VideoEncoder oder bei fehlendem WebRTC-Livebild. Veraltete/fehlende Bilder werden kenntlich gemacht; Kalibrierung zeigt das zugehörige Standbild. Keine Erweiterung fremder Kamera- oder Medienrechte.

## 1.6.3

- Siegerübersicht mit Pokal und Gewinnername, auswählbaren Profil-Tabs mit Avatar und Restpunkten. Nur Heatmap und Feldzählung des gewählten Spielers für diese Runde, ohne Trefferverteilungsdiagramm.
- Spiel beenden und Weiter bleiben unter dem unabhängig scrollenden Inhalt erreichbar, auch auf kleinen Displays.
- Wurfbilder bleiben beim Zurückblättern in frühere Aufnahmen erhalten. Begrenzter Speicher für Live-Fotos der laufenden Browser-Sitzung; gespeicherte Trainingsbilder werden auch aus früheren Aufnahmen und nach einem Neuladen geladen. Bildanzeige ist unabhängig von der Bearbeitungsberechtigung, der Schutz durch die private Anzeige-Identität bleibt bestehen.

## 1.6.2

- Sichtbare Tonaktivierung/Testton, ausdrückliches Einschalten bei 0 % Lautstärke und Wiederaufnahme nach Audio-Unterbrechungen. Unterstützte iPad-Browser nutzen eine Wiedergabe-Audiosession. Begrenzte Logs zeigen Browserzustand, Lautstärke und Lade-/Dekodierfehler ohne Medienadressen.
- Unter den Dartfeldern werden gespeicherte Original-Trainingsbilder unabhängig von der flüchtigen Live-Vorschau geladen, auch nach einem Neuladen und bei pausierter Sammlung.
- Wurf löschen neben Miss und im Foto-/Scheiben-Korrekturdialog entfernt den gewählten Wurf aus der offenen Aufnahme. Andere Würfe bleiben erhalten; die ausgeschlossene Trainingsmarkierung und Originalbilder bleiben nachvollziehbar gespeichert.

## 1.6.1

- iPad-Browser behalten beim Vollbildknopf die gesamte Spieloberfläche inline; kein Wechsel in den schwarzen nativen Videoplayer. Bei nicht verfügbarem/abgelehntem Desktop-Vollbild bleibt eine fensterfüllende Ansicht bedienbar.
- Pausierte Kameravideos werden nach Browser-/Vollbildwechseln wieder angestoßen. Jede Erkennung und Kalibrierung benötigt ein neu geliefertes Kamerabild; ein stehen gebliebenes Video wird mit Hinweis abgewiesen, statt alte Darts oder eine vermeintlich leere Scheibe auszuwerten.
- Kalibrierungsvorschauen sind ausdrücklich als Standbild gekennzeichnet; Erneuern prüft ein frisches Bild. Videopause und Wiederanlauf werden ohne Zugangsdaten protokolliert.

## 1.6.0

- Checkout startet sofort genau eine zufällig gewählte passende Treffer-/Rundenregel und daraus genau ein GIF. Runden-, Satz- und Spielereignisse wiederholen denselben Checkout-Effekt nicht beim Weitergehen.
- Nach dem Effekt erscheint die Rundenübersicht mit Sieger, Trefferfeldern und Heatmap. Nächste Runde startet erst auf ausdrückliche Auswahl; Treffer bleiben vorher korrigierbar.
- Spielberechtigte lokale Anzeigen können ihre eigene Bildsammlung auch beim direkten LAN-Zugriff verwalten. Die Freigabe ist an die private Anzeige-Identität gebunden und erweitert keine allgemeinen Administrationsrechte.

## 1.5.3

- Hauptmenü: Spiel beenden neben Fortsetzen/Beobachten, auch für laufende lokale Partien anderer Anzeigen, mit benanntem Bestätigungsdialog.
- Bestätigter Abbruch beendet nur die gewählte Partie ohne Sieg/Niederlage, entfernt Fortsetzen-Zugänge und stoppt deren Wertung; vorhandene Bilder und Diagnoseprotokolle bleiben erhalten.

## 1.5.2

- Statistiken: Spielerauswahl als Profilkarten mit Avatar, Name und letztem Spieldatum nebeneinander; responsive Seiten mit Wischgeste und Seitenpunkten statt Dropdown.
- Markierte Profilkarte bestimmt die angezeigte Statistik; Tastatursteuerung mit Pfeilen, Pos1 und Ende. Profil- und Spielstatistikdialoge behalten ihren eigenen Kopf.

## 1.5.1

- Restpunkte bleiben auch in kompakten Spielerkarten mit Avatar und Checkout-Hinweis sichtbar, einschließlich der Zuschaueransicht.

## 1.5.0

- Spiel beobachten neben Spiel fortsetzen und für laufende Partien anderer Anzeigen: eigener Zuschauertab mit Live-Spielstand, Board und freigegebenen Kamerabildern, ohne Übernahme des Spielersitzes.
- Einstellungen → Log: dauerhaftes Ein/Aus für Sitzungsprotokolle, getrennt pausierbare Live-Ansicht, historische Seiten, Filter und JSONL-Export.
- Protokolle verknüpfen Würfe, Punkte, Korrekturen, Kameraerkennungen und verworfene Kandidaten sowie Bildspeicherung; vorhandene Originalbilder sind über ihre Bild-ID erreichbar.
- Begrenzte lokale Diagnoseablage mit 30 Tagen Aufbewahrung und 100-MiB-Ereignisbudget; keine Zugangsdaten, Video- oder Bilddaten im Protokoll.
- Zuschaueraktionen verändern keine Würfe, Kameras, Sammlung oder gespeicherten Fortsetzen-Einträge des Spielers.

## 1.4.2

- Einheitliche Seitenköpfe mit Zurück-Pfeil für Spielen, Spielerprofile und Statistiken; gleicher Abstand unter der DartBrain-Kopfzeile.
- Datum und Uhrzeit des letzten abgeschlossenen Spiels in Profilliste, Profildetail und Spielerstatistik; Profiländerungen beeinflussen das Datum nicht.
- Klare Trennung von Kameras (Geräteverwaltung), Ansicht (Grafik oder Livebild) und Sammlung (Trainingsbilder). Zusätzliche Kamera-Knöpfe und missverständliche Platzhaltersymbole entfernt.

## 1.4.1

- Breites Desktop-Hauptmenü mit Menükarten und System-/Begegnungsübersicht nebeneinander; Handy und Tablet behalten die kompakte Ansicht.
- Größere Desktop-Einstellungen mit mehr Platz für Navigation und Inhalte.
- Importierte GIPHY-Effekte zeigen Vorschau und Animation auch ohne eingerichteten GIPHY-App-Schlüssel über ihre öffentliche GIPHY-Bildadresse; Sound bleibt separat erhalten.

## 1.4.0

- Kamera-Symbol an der Boardansicht zur Auswahl von Grafik, iPad-/USB-Kamera und gekoppelten Handy-Kameras.
- Private Vorschau und Kameraeinstellungen direkt an der Spielanzeige, mit eindeutigem Gerätenamen im Bild und in der Kalibrierung.
- Digitaler Zoom, unterstützter optischer Zoom, Kameraauswahl, Modell und Erkennungseinstellungen wirken nur auf das gewählte Gerät.
- Eigene Linsenkalibrierung je Kamera mit eingefrorenem Originalausschnitt, Vorschau, Übernehmen und Abbrechen. Kalibrierungsbilder verändern die Spielwertung nicht.
- Kalibrierungen und Zoom bleiben im jeweiligen Kameragerät gespeichert. Die private Vorschau ändert die öffentliche Board-Kameraauswahl nicht.

## 1.3.2

- Schließt ein bereits erreichtes Bildziel nach einem Serverneustart als pausierte Aufnahme ab. Bereits gespeicherte Perspektiven bleiben erhalten; eine unterbrochene letzte Übertragung blockiert keine Statusanzeige.

## 1.3.1

- Verbessert das Schließen verschachtelter Bildprüfdialoge und benennt die Schließen-Schaltflächen für die mobile Bedienung.
- Gibt auch die alte BLOB-Datenbank unmittelbar frei, wenn ihre letzte noch nicht archivierte Quellsession ausdrücklich geleert oder gelöscht wurde. Gesicherte Datensatzkopien und noch benötigte Originale bleiben geschützt.

## 1.3.0

- Dauerhafte Sammelsessions mit Pause, Fortsetzen und optionalen Zielen für weitere Kamerabilder.
- Getrennte Wurf- und Bildzahlen, verfügbare Kameraperspektiven und optionale Vorherbilder.
- Originalarchiv ohne automatische Quotenlöschung; bestehende Trainingsfotos und Einzelmarkierungen werden übernommen.
- Ursprüngliche Vorhersagen, automatisch übernommene Beschriftungen und spätere Korrekturen bleiben getrennt.
- Galerie mit Spitzenkorrekturen, verdeckten Positionen, Leerbildern, Ausschlüssen und Bearbeitungsverlauf.
- Statusfenster in der Kopfzeile sowie Bildsicherung für übersehene Würfe ohne zusätzliche Spielwertung.
- Unveränderliche Datensatzversionen aus mehreren Sessions und ZIP-Export mit versioniertem Manifest.
- Bestätigtes Leeren/Löschen einer Session erhält gesicherte Datensatzkopien.
- Eigenes Modelltraining ist noch nicht enthalten; diese Version dient zuerst der Prüfung der Bildsammlung mit echten Kameras und Würfen.

## 1.2.12

- Entfernt den verbrauchten Kamera-Kopplungscode auch aus dem übergeordneten HA-Einstieg. Dadurch bleibt die Kopplung beim Neuladen der gesamten HA-Seite erhalten.
- Andere Elternseiten, fremde Origins und abweichende Kopplungscodes werden nicht verändert.

## 1.2.11

- Kompakte, zentrierte Menükarten mit Symbol links neben Titel und Beschreibung.
- Neue Startkarte „Gerät verbinden“ mit QR-Code für die eigenständige Handy-Kameraansicht.
- QR-Kopplung unterstützt den authentifizierten Frontend-Einstieg von Reverse-Proxys, ohne die Ingress-Sitzung des Hauptgeräts weiterzugeben.
- Export und Import mit Checkboxen für Treffer-Effekte, einzelne Profile und Einstellungen.
- Informationen zu Auswahl, Spielanzahl, Dateigröße, Erstellungszeit und Importergebnis.
- Gleichnamige Profile werden nach ausdrücklicher Bestätigung einschließlich ihres Spielverlaufs ersetzt; lokale Profil-IDs bleiben erhalten.
- Teil-Sicherungen verwenden ZIP-Format 3. Bisherige ZIP- und JSON-Sicherungen bleiben importierbar.
- Nicht ausgewählte Bereiche und Profile bleiben erhalten; Effektmedien werden nur bei Effektauswahl übertragen.
- Portable Medienpfade für Sicherungen über Home Assistant Ingress.

# Änderungen

## 1.2.10

- Startseite mit Karten für Spielen, Spielerprofile, Statistiken und Einstellungen.
- Letzte lokale Begegnung mit Ergebnis und Revanche sowie Systemstatus auf der Startseite.
- Wartezeit nach drei Darts einstellbar. Der Standard bleibt fünf Sekunden.
- Profile lassen sich auch laden, wenn der laufende Server noch die bisherige API-Adresse verwendet.

## 1.2.9

- DartBrain-Header mit Startseiten-Button auch in den Spielerprofilen und bei der Kameraeinrichtung.
- Laufende Spiele erscheinen auf der Startseite unter „Spiel fortsetzen“.
- Profilansicht im App-Theme mit „+ Neu“ direkt neben der Suche.

## 1.2.8

- Neues DartBrain-Logo für den App-Store, den Browser und den iPad-Home-Bildschirm.
- Der Einstieg in ein lokales Spiel heißt „Spielen“.

## 1.2.7

- DartBrain mit lokalem HTTPS-Zugriff als Home-Assistant-App.
- Persistenter Speicher für Profile, Spielverläufe, Einstellungen und Effektmedien.
