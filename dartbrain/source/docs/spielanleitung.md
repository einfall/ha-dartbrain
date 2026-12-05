# DartBrain – Spielanleitung

DartBrain 1.15.17 · Stand: Dezember 2026

Diese Anleitung führt vom Spielstart bis zur Rundenübersicht. Die Abbildungen zeigen DartBrain bei iPad-Auflösung (1180 × 820 Pixel) mit den Beispielprofilen „Mr. Dick“ und „Mrs. Boobs“ sowie Testkamerabildern. Sie enthalten keine Daten einer laufenden Partie.

Die portable HTML-Fassung liegt unter [`src/client/public/spielanleitung/index.html`](../src/client/public/spielanleitung/index.html). Sie funktioniert mit ihren lokalen Bildern ohne externe Schriftarten oder Webdienste und lässt sich über den Browser drucken.

- [1. Von Home ins Spiel](#start)
- [2. Profile und Spieloptionen wählen](#vorbereiten)
- [3. Board, Würfe und Vollbild](#spielen)
- [4. Kameras verbinden und Livewerte lesen](#kameras)
- [5. Zoom und Kalibrierung je Kamera](#kalibrieren)
- [6. Bildsammlung und Datensätze](#sammlung)
- [7. Einen Wurf prüfen, ändern oder löschen](#korrigieren)
- [8. Checkout, Rundenübersicht und Ton](#runde)

<a id="start"></a>

## 1. Von Home ins Spiel

Öffne DartBrain auf deiner Spielanzeige, zum Beispiel dem iPad. Unter **Spielen** bereitest du eine lokale Partie vor. **Spielerprofile** verwaltet Namen und Profilbilder; unter **Statistiken** findest du gespeicherte Ergebnisse.

Unter **Home → Anleitung** öffnest du die Spielanleitung als eigene Seite in DartBrain. Oben kannst du die **PDF herunterladen**. Die **Einstellungen** öffnen ebenfalls als eigene Seite. Im Spiel erreichst du sie über das Zahnrad. Mit **Zurück** kommst du zur vorherigen Ansicht.

Eine unterbrochene Partie kannst du auf Home über **Spiel fortsetzen** öffnen. **Spiel beobachten** öffnet die Zuschaueransicht. Mit **Spiel beenden** in der passenden Spielzeile auf Home brichst du eine laufende Partie nach Bestätigung für alle Mitspieler ab; sie zählt für niemanden als Sieg oder Niederlage.

Eine andere **verbundene Spielanzeige derselben Installation** kann eine lokale Partie ebenfalls auf Home mit **Spiel beenden** nach Bestätigung abbrechen, auch wenn die ursprüngliche Anzeige offline ist. Dafür sind keine Einstellungsrechte nötig. Kamerageräte und reine Zuschauer erhalten dadurch keine Abbruchberechtigung.

Die persönliche Statistik zählt bereits die erste gewertete Aufnahme: Punkte, gewertete Darts und 3-Dart-Average bleiben auch nach einem Abbruch erhalten. Vollständige Legs zählen als Legs, Matchsiege und Niederlagen erst nach einer regulären Entscheidung. Fortsetzen zählt dieselben Würfe nicht doppelt; Korrekturen aktualisieren den gespeicherten Stand. Hauptmenü → Statistiken und Spielerprofile → Profil → Statistik zeigen dieselben Werte. Nicht regulär entschiedene Einträge sind als **Ohne Matchwertung** gekennzeichnet.

In der Statistik filtern **Gesamt**, **Letzte 30 Tage** und **Letztes Spiel** die Kennzahlen und Trefferverteilung gemeinsam. Die Prozente an der Scheibe beziehen sich auf alle gespeicherten Scheibentreffer der Auswahl. Die Sprungleiste für **Treffer-Heatmap**, **Trefferverteilung** und **X01 nach Legs** bleibt beim Scrollen sichtbar.

![Home mit Spielen, Spielerprofilen, Statistiken und Geräteverbindung.](../src/client/public/spielanleitung/bilder/01-home.jpg)

*Home mit Spielen, Spielerprofilen, Statistiken und Geräteverbindung.*

<a id="vorbereiten"></a>

## 2. Profile und Spieloptionen wählen

1. Tippe auf die gewünschten Profile. Erneutes Tippen entfernt eine Auswahl. Die Auswahlreihenfolge bestimmt die Startreihenfolge; längeres Drücken auf ein ausgewähltes Profil öffnet die Reihenfolge-Einstellung.
2. Tippe auf den farbigen Wert neben **Spielmodus**, um den Modus im Dialog auszuwählen. Bestätige Änderungen mit **Übernehmen**. Bei X01 legst du die **Startpunktzahl** fest, etwa 301 oder 501. Über **Eigene Startpunktzahl eingeben** kannst du einen anderen Wert wählen. In **Startregel** und **Abschlussregel** wählst du jeweils zwischen Straight und Double. Die Zeile **Bull-Wertung** zeigt die Punktwerte für Single Bull und Bullseye.
3. Lege unter **Legs zum Sieg** fest, wie viele Legs für einen Satz nötig sind. Die **Gewinnsätze** bestimmen, wie viele Sätze die Partie entscheiden.
4. Tippe unten auf **Spiel erstellen**. Die Leiste bleibt beim Scrollen sichtbar, und die letzte Spieloption lässt sich vollständig darüber anzeigen.

Änderungen an Spielart und Spieloptionen werden direkt im Browser dieses Geräts gespeichert. Beim nächsten Öffnen sind sie vorausgewählt, auch nach einem Browser-Neustart. Die Speicherung gehört zur verwendeten Adresse und zum Browserprofil: Home-Assistant-Ingress und Direktlink können getrennte Werte haben. Privates Surfen, gelöschte Websitedaten oder ein anderer Browser übernehmen diese Werte nicht.

![Spielvorbereitung mit ausgewählten Profilen, 501 Punkten und drei Legs pro Satz.](../src/client/public/spielanleitung/bilder/02-spiel-starten.jpg)

*Spielvorbereitung mit ausgewählten Profilen, 501 Punkten und drei Legs pro Satz.*

<a id="spielen"></a>

## 3. Board, Würfe und Vollbild

Die Spielansicht nutzt die verfügbare Bildschirmfläche. Auf Tablets wird die Scheibengröße an die tatsächlichen Status- und Bedienzeilen angepasst; auf kleinen Handys bleiben die unteren Karten durch Scrollen erreichbar. Auch bei verändertem App-Zoom bleibt die Bildschirmhöhe korrekt. Verbindungs- und Spielfehler erscheinen als schließbare **Notifikationen** über der Oberfläche und verschieben das Board nicht. Unaufgelöste Meldungen verschwinden nicht einfach nach einem Timer; eine wiederhergestellte Verbindung entfernt ihre Meldung automatisch.

Die Dartkarten zeigen deine aktuelle Aufnahme mit bis zu drei Würfen. Erfasste Treffer ändern die Restpunkte. Mit **Weiter** bestätigst du die Aufnahme; **Zurück** öffnet frühere Aufnahmen zum Prüfen. Trefferfotos erscheinen unter den Dartkarten, wenn passende Kamerabilder verfügbar sind.

Die gewählte Spielart, etwa **301 — Straight Out** oder **501 — Double Out**, steht direkt unter **BOARD**. Oben zeigt die kompakte Kopfzeile das Logo mit **DartBrain**.

Im Board-Widget liegt **Ansicht** direkt links neben dem Kamera-Symbol. Wähle dort die **Grafik** oder eine verbundene Kamera. Der Name darunter zeigt, welche Ansicht aktiv ist. Die Zahl am Kamera-Symbol zählt die verbundenen Kameras. Ein Tippen auf das Symbol öffnet das Kameramenü.

Unten links erklärt ein Symbol zusammen mit dem Text den Kamerastatus: **Scheibe nicht erkannt** verlangt eine Prüfung von Bild und Ausrichtung. **Scheibe nicht leer** bedeutet, dass die Erkennung auf das Entfernen der Darts wartet. Ist die Scheibe tatsächlich leer und die Sperre bleibt bestehen, kannst du unten rechts **Board ist leer** wählen und bestätigen. Das hebt die Kamerasperre für diese Aufnahme auf; Punkte bleiben unverändert.

Unten rechts zeigen zwei Kamera-Pills die tatsächlich dargestellten FPS und die empfangene Datenrate der ausgewählten Vorschau. Die lokale USB-Vorschau zeigt **Lokal · 0 MB/s**; das ist keine Messung des USB-Anschlusses. Externe Live- oder Einzelbild-Vorschauen zeigen ihre gemessene Bild- und Datenrate. Bei einem neuen Bild alle 1,5 Sekunden ergibt das ungefähr **0,7 FPS**. Die Werte werden kurz gemittelt und wechseln mit der Kamera; bis zum ersten Messwert steht **–**. Bei der grafischen Scheibe sind die Pills ausgeblendet. Die Sende-Messwerte im Kameramenü bleiben eine andere Messgröße.

Der Button **Spiel beenden** erscheint nicht mehr in der Kopfzeile laufender lokaler Partien. Über **Startseite** gelangst du zu deren Spielzeile mit Fortsetzen, Beobachten und Beenden.

Das Vollbild-Symbol in der Kopfzeile schaltet die gesamte Spieloberfläche in den nativen Vollbildmodus, wenn der Browser ihn freigibt. Erneutes Tippen beendet ihn. Das Symbol bleibt auch auf Home erreichbar. Auf dem iPhone unterstützt Safari kein Element-Vollbild für die gesamte Spieloberfläche. Fehlt die Unterstützung oder verweigert der Browser die Freigabe, zeigt DartBrain eine sichtbare Anleitung; die Alternative **Spielansicht vergrößern** füllt nur das Browserfenster. Sie kann keine Adressleiste ausblenden. Es wird kein separater Video-Player geöffnet.

Für eine Ansicht ohne Safari-Adressleiste öffnest du den direkten DartBrain-Link außerhalb der eingebetteten Home-Assistant-Ansicht in Safari. Wähle **Teilen → Zu Home-Bildschirm hinzufügen**, aktiviere **Als Web-App öffnen**, falls diese Option erscheint, und tippe auf **Hinzufügen**. Starte danach über das neue Home-Bildschirm-Symbol. Die Systemstatusleiste kann weiterhin sichtbar sein. Eigenständig gestartete DartBrain-Web-Apps verwenden über den Vollbildknopf nur die Fenstervergrößerung und öffnen keinen zusätzlichen nativen Vollbildmodus mit Safari-X. Eine schon aktive native Vollbildsitzung kannst du weiterhin über den Knopf verlassen. Das große X im nativen Safari-Vollbild gehört zum Browser und lässt sich durch DartBrain nicht ausblenden. Installiere deshalb den direkten DartBrain-Link, nicht die Home-Assistant-Einbettung. Bereits eigenständig als Web-App gestartete Ansichten bekommen die Installationshilfe nicht erneut angezeigt.

![Spieloberfläche mit grafischer Scheibe, Dartkarten und Restpunkten der Beispielspieler.](../src/client/public/spielanleitung/bilder/03-spiel.jpg)

*Spieloberfläche mit grafischer Scheibe, Dartkarten und Restpunkten der Beispielspieler.*

<a id="kameras"></a>

## 4. Kameras verbinden und Livewerte lesen

Ein öffentlich angebotenes Livebild eines Mitspielers wird erst nach deiner Zustimmung angezeigt. **Ansicht → Grafik** bleibt eine ausdrückliche Grafik-Auswahl. Über **Ansicht → Livebild im Spiel** kannst du ein bereits angenommenes Bild erneut wählen; die Zustimmung wird dadurch nicht erneut angefragt. Beschriftung und Empfangswerte folgen dem angezeigten Feed. Das Kameramenü steuert weiterhin ausschließlich eigene gekoppelte Kameras.

1. Öffne das Kamera-Symbol im Board-Widget. Auf Home und unter Spielen führt **Einstellungen → Kamera → Kameramenü öffnen** zum selben Menü; in der Kopfzeile gibt es keine Kamera- oder Bildsammlungssymbole mehr. Für ein weiteres Handy wähle **Gerät verbinden**, öffne die angezeigte Kamera-Adresse auf dem Handy und gib den angezeigten Kopplungscode ein.
2. Erlaube den Kamerazugriff auf dem Kameragerät. Gib dem Gerät einen eindeutigen Namen, etwa iPhone links. Für eine USB-Kamera am iPad wähle die entsprechende lokale Kamera im Dropdown.
3. Wähle im Kameramenü den Geräte-Tab. Beim Öffnen ist das gerade im Board angezeigte Gerät ausgewählt. Im Tab stehen Kamera-Auswahl, Vorschau, Zoom und Kalibrierung zusammen. Auch eine externe Handy-Kamera lässt sich dort vom iPad aus einstellen.

**Livevideo** nutzt bevorzugt eine private WebRTC-Videospur. Board und Kameramenü verwenden für dieselbe Kamera dieselbe Übertragung. Solange noch kein aktuelles Videobild dargestellt wird oder die Übertragung stockt, übernimmt die gekennzeichnete **Einzelbild-Vorschau**. Sobald Livevideo wieder tatsächlich angezeigt wird, enden die regelmäßigen Einzelbildabrufe. Die Videoverbindung hängt von Browser und Netzwerk ab; Einzelbilder bleiben die Rückfalllösung.

**Kamerabilder im Spiel teilen** steht einmal oberhalb der Tabs und gilt für alle gekoppelten Geräte. Die Freigabe lässt sich ausschalten. Sie steuert Trefferfotos und freigegebenes Livebild für andere Spielteilnehmer. Deine private Kameravorschau, Zoom und Kalibrierung bleiben ohne diese Freigabe nutzbar. Trainingsaufnahmen benötigen dagegen die Medienfreigabe der Kamera.

Die Übertragungsanzeige am Kameragerät und im ausgewählten Tab der Spielanzeige verwendet dieselben Messwerte des Kamerageräts. Die Werte werden laufend über ein Drei-Sekunden-Fenster aktualisiert. Eine kurzzeitige Verzögerung zwischen den Anzeigen ist bei der Übertragung möglich.

| Anzeige | Bedeutung |
| --- | --- |
| Live · Auflösung · FPS · MB/s | Aktuell gesendete Livebilder. FPS zählt tatsächlich übertragene Bilder pro Sekunde, nicht die angefragte Kamera-Bildrate. |
| Verbunden · kein Livestream | Das Gerät ist verbunden, sendet im Messfenster aber keine Bilder. |
| Nur Trefferfotos · MB/s | Es wurden ausschließlich Trefferfotos übertragen; eine FPS-Angabe entfällt. |
| Kalibrierungsbild · MB/s | Übertragung eines Vorschaubilds zur Kalibrierung. |
| Übertragungswerte nicht aktuell | Es ist kein frischer Messwert eingetroffen. |

MB/s sind dezimale Megabyte pro Sekunde der gesendeten Bild-Nutzdaten; bei nativen Videospuren werden RTP-Nutzdaten gezählt. IP-, TCP- und TLS-Overhead wird nicht mitgezählt. Bei mehreren Empfängern zählen gesendete Bytes je Empfänger; die Video-FPS zählen dasselbe Bild nur einmal. Die Anzeige ersetzt deshalb keine Messung der gesamten Netzwerkauslastung.

![Kameramenü mit einem Tab je Gerät und Übertragungswerten der ausgewählten iPhone-Kamera.](../src/client/public/spielanleitung/bilder/04-kameramenue.jpg)

*Kameramenü mit einem Tab je Gerät und Übertragungswerten der ausgewählten iPhone-Kamera.*

### Erkennung einstellen und unsichere Würfe prüfen

Unter **Kameras → Geräte-Tab** findest du die **Spitzenerkennung – Mindestkonfidenz (%)**. Standard ist **80 %**. Kleinere Werte lassen schwächere Spitzen zu, können aber zusätzliche Fehlzählungen auslösen. Die getrennte Scheibenkonfidenz betrifft die erkannten Scheibenmarkierungen.

**Bestätigungsbilder** speichert je Kamera, wie viele passende frische Bilder einen neuen Treffer bestätigen müssen: **1 Bild** übernimmt den bisherigen schnellen Weg nach Bewegung, **2 Bilder** ist die empfohlene Voreinstellung, **3 Bilder** prüft länger. Regelmäßige Kontrollbilder und eine leere Scheibe benötigen weiterhin mindestens zwei passende Bilder. Eine höhere Zahl verzögert die Anzeige etwas und kann kurz sichtbare Spitzen zurückhalten.

Bekannte Darts werden bei schwankender Sicherheit weiter zugeordnet. Ein wiederholt unsicherer zusätzlicher Punkt wird nicht automatisch als Wurf gezählt: **Wurf unsicher – bitte prüfen** erscheint auf der Spielanzeige rechts unter der Scheibe. Dort stehen die erreichte Konfidenz der Spitze und der eingestellte Mindestwert. Das Kameragerät zeigt den Hinweis ebenfalls. Prüfe die Dart-Einträge und ergänze oder korrigiere sie. Die Meldung verschwindet, wenn die Situation aufgelöst ist. Kameraabbrüche werden auch bei grafischer Board-Ansicht gemeldet; bei wieder laufender Kamera erscheint kurz eine Bestätigung. Wechsle bei einem Kameraausfall auf **Manuell werten** und spiele dieselbe Partie per Board oder Dartkarten weiter. Schließe die laufende Aufnahme ab, bevor du zur Kamera-Wertung zurückkehrst. Die Kamera wartet dann auf eine leere Scheibe.

Diese Prüfung kann keine unsichtbare Spitze rekonstruieren und nicht jedes dauerhaft falsch erkannte Objekt unterscheiden. Bei verdeckten Darts helfen Ausrichtung, Licht und die manuelle Korrektur. Alle genannten Erkennungswerte bleiben für die gewählte Kamera gespeichert und lassen sich auch vom gekoppelten iPad ändern.

![Erkennungseinstellungen mit Prozentwerten und Bestätigungsbildern.](../src/client/public/spielanleitung/bilder/10-erkennung.png)

<a id="kalibrieren"></a>

## 5. Zoom und Kalibrierung je Kamera

1. Wähle zuerst den richtigen Geräte-Tab und die gewünschte Kamera. Prüfe, ob die gesamte Scheibe gut ausgeleuchtet und unverdeckt im Bild liegt.
2. Stelle **Kamera-Zoom** so ein, dass die Scheibe ausreichend groß bleibt, ohne den relevanten Rand abzuschneiden.
3. Wähle **Kalibrieren**. Lege die grünen Linien im Vorschaubild auf die Drähte der Scheibe und passe bei Bedarf die Linsenkorrektur an. Dabei wird genau ein frisches Bild in Modellauflösung mit dem aktuellen Zoom und Erkennungsbildausschnitt eingefroren. Es bleibt beim Setzen der Punkte stehen. **Bild aktualisieren** fordert bewusst eine neue Aufnahme an.
4. Wähle **Speichern** oder verwirf den Entwurf mit **Abbrechen**.

Bei unterstützten Kameras kannst du **zwei Finger direkt auf der bewegten Vorschau auseinander- oder zusammenziehen**, um den angebotenen Geräte-Zoom einzustellen. Das geht auch für ein gekoppeltes iPhone oder Android-Gerät vom iPad aus. Ein Finger kann weiterhin scrollen. Der Zoom wird je Kamera gespeichert; im eingefrorenen Kalibrierbild ist die Geste gesperrt. Gibt die Kamera keinen Geräte-Zoom frei, zeigt DartBrain einen Hinweis; der digitale Kamera-Zoom-Regler bleibt verfügbar. Die Kamera beziehungsweise ihr Treiber bestimmt, ob der angebotene Zoom optisch oder intern digital arbeitet.

Nach **Speichern** oder **Abbrechen** kehrst du zur bewegten Vorschau derselben Kamera zurück. Wechselst du zur Grafik und ist auch das Kameramenü geschlossen, endet die private Vorschau. Die lokale Wurferkennung und Trefferübermittlung auf dem Handy bleiben aktiv.

Während der Kalibrierung wertet die ausgewählte Kamera keine Würfe aus. Die Einstellungen werden für diese Kamera gespeichert. Eine andere Kamera behält ihre eigene Auswahl, ihren Zoom und ihre Kalibrierung. Eine Kalibrierung ist kein Beweis, dass eine leere Scheibe erkannt wurde: Entferne vor dem Weiterspielen alle Darts und prüfe den Status im Board.

![Kalibrierung der externen iPhone-Kamera direkt in der Vorschau auf der Spielanzeige.](../src/client/public/spielanleitung/bilder/05-kalibrieren.jpg)

*Kalibrierung der externen iPhone-Kamera direkt in der Vorschau auf der Spielanzeige.*

<a id="sammlung"></a>

## 6. Bildsammlung und Datensätze

Öffne im Kameramenü den Tab **Bildsammlung & Modelltraining**. Alle bisherigen Funktionen für Sessions, Bildprüfung, Exporte, Datensatzstände und den 100-Wurf-Praxistest liegen dort.

1. Wähle **Neue Session**, vergib einen Namen und stelle ein Bildziel oder **Ohne Limit** ein. Eine Session kann mehrere Partien umfassen.
2. Mit **Aufnahme pausieren** und **Aufnahme fortsetzen** steuerst du die Sammlung. Gezählt werden neue Nachherbilder je Kamera; Vorherbilder und wiederholte Uploads zählen nicht zum Ziel.
3. Unter **Bilder prüfen** kontrollierst du Bilder und Beschriftungen. Bei Bedarf kannst du einen übersehenen Wurf oder eine wirklich leere Scheibe zusätzlich sichern.
4. Exportiere die Session als ZIP oder sichere aus ausgewählten Sessions eine feste Datensatzversion. Gesicherte Datensätze behalten ihren eigenen Bild- und Beschriftungsstand.

Die App sammelt und prüft Trainingsmaterial. Ein tatsächlicher Modelltrainingsauftrag ist noch nicht angebunden. Ein gespeicherter Datensatz startet kein Training und ersetzt kein Originalmodell. Originalbilder bleiben lokal archiviert, bis du sie gezielt entfernst; bei Speichermangel pausiert die Aufnahme mit einem Hinweis.

![Eigener Tab Bildsammlung & Modelltraining mit einer benannten Beispielsession.](../src/client/public/spielanleitung/bilder/06-bildsammlung.jpg)

*Eigener Tab Bildsammlung & Modelltraining mit einer benannten Beispielsession.*

<a id="korrigieren"></a>

## 7. Einen Wurf prüfen, ändern oder löschen

Tippe auf **Dart 1**, **Dart 2** oder **Dart 3**, um genau diesen Wurf zu prüfen. Unter **Alle** siehst du bei genügend Platz die Scheibe über der Punkteauswahl. **Punkte** und **Scheibe** zeigen jeweils nur die gewählte Eingabe. DartBrain merkt sich die Auswahl pro Browser. Bei einem vorhandenen Kamerabild kannst du die Trefferposition außerdem direkt im Bild korrigieren.

Mit **Wurf prüfen** an einer Dartkarte öffnest du den erkannten Wert und das Trefferbild, sofern eines vorliegt. Bestätige den angezeigten Wert, öffne die Korrektur oder entferne eine Doppelzählung.

**Miss** ist ein tatsächlich geworfener Dart ohne Punkte. **Wurf löschen** entfernt dagegen einen fälschlich erfassten Wurf; spätere Würfe derselben Aufnahme rücken nach und der Spielstand wird neu berechnet. Die Löschoption gibt es auch bei der Punkteauswahl früherer Aufnahmen nach **Zurück**.

Gespeicherte Wurfbilder stehen bei der Prüfung früherer Aufnahmen wieder zur Verfügung, soweit Bilder erfasst und weiterhin vorhanden sind. Beim Löschen eines Wurfs bleiben archivierte Originalbilder erhalten; die Beschriftung des gelöschten Darts wird aus der weiteren Verwendung ausgeschlossen.

![Punkteauswahl mit Miss und Wurf löschen für einen ausgewählten Dart.](../src/client/public/spielanleitung/bilder/07-wurf-korrigieren.jpg)

*Punkteauswahl mit Miss und Wurf löschen für einen ausgewählten Dart.*

<a id="runde"></a>

## 8. Checkout, Rundenübersicht und Ton

Unter **Einstellungen → Spiel → Kamera-Checkout zuerst prüfen** kannst du lokale X01-Finishes vor dem Siegereffekt prüfen. **Checkout bestätigen** öffnet nach dem Effekt die Rundenübersicht. Über **Würfe korrigieren** gelangst du zuerst zu den Dartkarten zurück. Bei deaktivierter Option löst ein Checkout seine Trefferregel sofort aus. **Checkout** und **Bust** haben Vorrang vor Regeln für Double, Triple oder andere Treffer. Sind für einen Effekt mehrere GIFs hinterlegt, wird eines zufällig ausgewählt. Bei längerem Ton bleibt das letzte GIF-Bild bis zum Tonende sichtbar.

Nach den Checkout-Effekten erscheint die Rundenübersicht mit **🏆 Mr. Dick ist der Gewinner!** beziehungsweise dem Namen des Rundensiegers. Der Gewinner steht mit Profilbild, Pokalsymbol und hervorgehobener Überschrift im aktiven DartBrain-Theme; Farben und Kartenflächen passen sich auch beim Wechsel zwischen hell und dunkel an. Wähle die Spieler-Tabs mit Profilbild, Namen und Restpunkten, um die jeweilige Runden-Heatmap und die getroffenen Felder anzusehen. Die Heatmap zeigt Kameratreffer und im Trefferbild bestätigte Positionen; reine Punkteingaben haben keine gemessene Position. Die zusätzliche Trefferverteilungs-Grafik erscheint hier nicht.

Die Aktionen unten bleiben beim Scrollen sichtbar. **Weiter** bestätigt den Übergang in die nächste Runde. Am natürlichen Matchende heißt die Abschlussaktion **Spiel abschließen**. **Spiel beenden** bricht die Partie ab. Über **Treffer prüfen / korrigieren** kommst du vor der Bestätigung zurück zu den Würfen.

Treffer und Effekte geben Ton automatisch mit der Lautstärke des Geräts wieder. Es gibt keinen separaten App-Stummschalter. Prüfe bei fehlendem Ton die Gerätelautstärke, Stummschaltung, den ausgewählten Audioausgang und die Browserfreigabe. Ein Browser kann die erste Tonwiedergabe bis zu einer Interaktion mit der Spieloberfläche blockieren. Tippe nach dem Öffnen oder der Rückkehr zur App einmal auf die Spieloberfläche. DartBrain versucht die Audioausgabe nach Unterbrechungen erneut zu aktivieren. Eine Effektregel benötigt eine eigene Tonquelle: Ein GIF ohne hinterlegten Ton bleibt absichtlich stumm. Im Spielprotokoll werden tonlose Regeln, Ladefehler, Browserblockaden und eine stehengebliebene Audio-Uhr unterschieden; ein gestarteter Audioknoten beweist keine hörbare Ausgabe am Gerät.

![Rundensieg mit Gewinner, wählbaren Spieler-Tabs, Heatmap und dauerhaft sichtbaren Aktionen.](../src/client/public/spielanleitung/bilder/08-rundenuebersicht.jpg)

*Rundensieg mit Gewinner, wählbaren Spieler-Tabs, Heatmap und dauerhaft sichtbaren Aktionen.*

### Caller · lokal gespeicherte Sprachausgabe

Unter **Einstellungen → Caller** findest du die **Stimmenbibliothek**. Die zehn angebotenen Quellen sind Russ Bray, Shorty Seyler, Bayrisch, Lothar, Georgeno, Haulpinks, Male English, Daniel, Vicki und Hannah. Mit dem Download-Symbol lädst du ein Paket auf den DartBrain-Server. Du kannst auch alle Quellen in eine Warteschlange aufnehmen oder ein eigenes ZIP importieren. Dateizahl und Größe stammen aus dem tatsächlich installierten Paket, nicht aus Beispielwerten. Identische Audiodateien werden nur einmal gespeichert.

Während des Downloads erscheinen Fortschritt, geprüfte und geladene Dateien sowie Hinweise auf fehlende Dateien. Fehlende einzelne Nummern brechen einen URL-Download nicht ab. ZIP-Stimmen können eine innere ZIP-Datei und eine CSV-Zuordnung enthalten; DartBrain übernimmt diese Zuordnung. **Erneut herunterladen** ersetzt ein vorhandenes Paket erst nach erfolgreicher Prüfung. Bei einem Fehler bleibt das funktionierende Paket nutzbar. Fehlgeschlagene manuelle Importe lassen sich aus der Liste entfernen.

Wähle eine **lokal verfügbare aktive Stimme** und aktiviere den Caller. **Zufällige Stimme** verwendet nur installierte Pakete und hält zusammengesetzte Ansagen in derselben Stimme. **Lautstärke** steuert die Caller-Verstärkung, die Gerätelautstärke bleibt maßgeblich. Einzelwurfansagen, Aufnahmesummen, Checkout-Hinweise, Spielereignisse und Spielerwechsel lassen sich getrennt wählen. Ein Checkout-Hinweis verwendet die vom Spiel vorgegebene Checkout-Möglichkeit und setzt bei vorhandenen Dateien beispielsweise **You require** und **120** zusammen. **Hörprobe abspielen** prüft die gewählte lokale Stimme.

**Bestehende Sounds unter Treffer und Effekte haben für dasselbe Ereignis Vorrang.** Gibt es dort einen passenden individuellen Sound, entfällt die automatische Caller-Ansage dafür. Eine rein visuelle Regel verhindert den Caller nicht. Verschiedene Tonereignisse teilen eine begrenzte Warteschlange und werden nacheinander abgespielt. Bereits gespeicherte Würfe werden nach Neuladen oder Wiederverbindung nicht erneut vorgelesen.

Unter **Treffer und Effekte → Sound → Caller** kannst du ein installiertes Paket und eine einzelne vorhandene Datei suchen, vorhören und zuordnen. Bei großen Paketen wird die Dateiliste gefiltert angezeigt. Die Auswahl wird als eigener lokaler Effektsound gespeichert: Das spätere Löschen des Caller-Pakets zerstört diese Trefferregel nicht.

**Caller exportieren** sichert die globalen Einstellungen als JSON; optional lassen sich ausgewählte lokale Pakete in eine ZIP-Sicherung aufnehmen. **Caller-Sicherung importieren** stellt sie wieder her. Fehlt bei einem reinen Einstellungsimport die ausgewählte lokale Stimme, bleibt sie deaktiviert, bis eine verfügbare Stimme gewählt wird. Für große Bibliotheken wähle mehrere kleinere Exporte. Die Einstellungen gelten installationsweit; das Wiederherstellen eines Browserlayouts überschreibt sie nicht.

Die Audiodateien liegen persistent im DartBrain-Datenverzeichnis unter **sounds/callers** und überstehen Updates oder Container-Neubauten. Beim Spielen und Vorhören werden ausschließlich Dateien des DartBrain-Servers geladen; Internet wird nur zum bewussten Herunterladen benötigt. Es gibt keine direkte externe Wiedergabe und keinen Rückfall auf eine entfernte Sprachquelle. Fehlt eine Ansage im gewählten Paket, meldet DartBrain dies, statt eine fremde Stimme zu laden. Ein nicht erreichbarer DartBrain-Server kann ohne lokale Verbindung keine neuen Audiodateien liefern.

Die Umsetzung unterstützt Dateinamen und CSV-Zuordnungen aus [Tools for Autodarts](https://github.com/creazy231/tools-for-autodarts) und [Autodarts Caller](https://greasyfork.org/en/scripts/487034-autodarts-caller/code), ohne fremde Erweiterungen einzubinden oder Sprachdateien mit DartBrain weiterzuverteilen. Die Nutzungsrechte der Stimmenpakete richten sich nach dem jeweiligen Anbieter. Safari kann die erste Wiedergabe bis zu einer Berührung blockieren; nutze die Hörprobe direkt auf deinem iPad. Die Caller-Lautstärke verwendet denselben Web-Audio-Pfad mit Verstärkungsregler wie die vorhandene Tonwiedergabe.

![Caller mit lokaler Stimmenbibliothek und getrennten Ansageoptionen.](../src/client/public/spielanleitung/bilder/11-caller.png)

![Stimmenbibliothek mit einem lokal installierten Beispielpaket für Russ Bray.](../src/client/public/spielanleitung/bilder/12-caller-bibliothek.png)

![Lokal importiertes Beispielpaket für Daniel mit Testdaten.](../src/client/public/spielanleitung/bilder/13-caller-daniel.png)

<a id="themes"></a>

## 9. Darstellung und Farbstile

**Hell · Studio** ist die Voreinstellung auf neuen Geräten und bei ungültigen oder nicht verfügbaren gespeicherten Werten. Eine ausdrücklich gewählte Darstellung bleibt nach einem Update erhalten.

Unter **Home → Einstellungen → Darstellung** wählst du den Farbstil. Im Spiel erreichst du dieselbe Auswahl über das Zahnrad. Zusätzlich zu Dunkel, Klassisch, Arena und Studio gibt es **Hell · Nordlicht** (kühles Blau), **Hell · Lavendel** (Violett) und **Hell · Wald** (Grün). Die Auswahl gilt je Browser/Gerät; Spielanzeige und Kameraansicht speichern getrennt. Direktlink und Home-Assistant-Ingress können getrennte Werte haben. Ohne verfügbaren Webspeicher bleibt die gewählte Darstellung bis zum Neuladen nutzbar.

![Spielansicht in Hell · Nordlicht.](../src/client/public/spielanleitung/bilder/09-theme-nordlicht.png)

![Spielansicht in Hell · Lavendel.](../src/client/public/spielanleitung/bilder/09-theme-lavendel.png)

![Spielansicht in Hell · Wald.](../src/client/public/spielanleitung/bilder/09-theme-wald.png)

## Bilder reproduzieren

Die Aufnahmen entstehen in einer temporären lokalen Testinstanz mit Beispielprofilen und den Testfotos unter `tests/media`. Der opt-in Test `tests/e2e/spielanleitung-capture.spec.ts` erfasst die Spiel- und Kameraabläufe in der iPad-Auflösung 1180 × 820:

```sh
DARTBRAIN_CAPTURE_GUIDE=1 npx playwright test -c playwright.guide.config.ts
```

Bei einem systemseitigen Chromium kann zusätzlich `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium` gesetzt werden. Der Test bleibt bei normalen Testläufen übersprungen.

Die Farbstil-Aufnahmen zeigen dieselbe Spielansicht mit unterschiedlicher Darstellung. Die Caller-Aufnahmen verwenden lokal installierte Beispielpakete in der isolierten Testinstanz.
