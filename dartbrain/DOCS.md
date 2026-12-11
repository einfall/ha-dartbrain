# DartBrain

## Direktzugriff im Heimnetz

Öffne die HTTPS-Adresse aus dem App-Protokoll mit der LAN-IP deines
Home-Assistant-Rechners. Der Standardport ist `3001` und lässt sich in der
App-Konfiguration unter `https_port` ändern. DartBrain nutzt das
Host-Netzwerk, damit sein lokales HTTPS-Zertifikat die LAN-IP enthält. Die
Spieloberfläche öffnet sich ohne Anmeldung an Home Assistant. Halte den Port im
Heimnetz.

## Zertifikat für die Kamera

Mit leeren Zertifikatsoptionen legt DartBrain ein lokales Zertifikat in seinem
Datenverzeichnis ab. Safari benötigt für den Kamerazugriff eine als sicher
anerkannte HTTPS-Verbindung. Für ein bereits vertrauenswürdiges Zertifikat lege
Zertifikat und Schlüssel im Home-Assistant-Verzeichnis `/ssl` ab und setze in der
App-Konfiguration beispielsweise:

```yaml
certificate: fullchain.pem
private_key: privkey.pem
```

Öffne DartBrain über den Hostnamen oder die IP-Adresse, die das Zertifikat abdeckt.
Ein lokal selbst ausgestelltes Zertifikat wird beim Neustart wiederverwendet,
solange es zur Adresse passt und gültig ist.

Für einen Home-Assistant-Proxy mit fest hinterlegtem Zertifikat kann der
Administrator bei leeren Zertifikatsoptionen ein festes Paar unter
`/data/dartbrain/tls/certificate.pem` und `/data/dartbrain/tls/private-key.pem`
im privaten App-Datenspeicher hinterlegen. Der Schlüssel benötigt Modus
`0600`. Bei einem Adresswechsel oder vor Ablauf das Paar und die
Zertifikatskopie des Proxys gemeinsam ersetzen. Die TLS-Prüfung bleibt aktiv.


## Spielprofile und Sicherungen

Profile, Spielstände, lokale Medien und Einstellungen liegen dauerhaft unter
`/data/dartbrain` und sind Teil einer Home-Assistant-Sicherung dieser App.

Für den DartBrain-Sicherungsimport, Trainingsbilder und die Servereinstellungen
trägst du die IP des iPads oder des Administrationsrechners in der App-Konfiguration ein.
Verwende auf diesem Gerät die LAN-IP des Home-Assistant-Rechners als HTTPS-Adresse.

```yaml
settings_clients:
  - "192.168.1.42"
```

Starte die App nach einer Konfigurationsänderung neu. Öffne danach in DartBrain
**Einstellungen → Sicherung & Wiederherstellung** und wähle deine vorhandene
ZIP- oder JSON-Sicherung aus.


## Ausgewählter Export und Import (ab 1.2.11)

Unter **Einstellungen → Sicherung** lassen sich Treffer-Effekte, einzelne Profile
und Einstellungen getrennt per Checkbox auswählen. Profile enthalten ihren
Spielverlauf. Effektmedien lassen sich zusätzlich ein- oder ausschließen.
Die Vorschau nennt Profile, Spiele, Trefferregeln, Medien, Datum und Dateigröße.
Passwörter, Zugriffsschlüssel und Trainingsfotos sind weiterhin nicht enthalten.

Beim Import werden gleichnamige Profile ohne Beachtung der Groß-/Kleinschreibung
zugeordnet. Die Vorschau zeigt die betroffenen Namen und verlangt vor dem
Überschreiben eine Bestätigung. Dabei werden Profildaten und gespeicherter
Spielverlauf ersetzt; die bestehende lokale Profil-ID bleibt erhalten.
Nicht ausgewählte Profile bleiben unverändert. Sind lokale Daten seit der
Vorschau verändert worden, muss die Vorschau erneut geprüft und bestätigt werden.

Neue Teil-Sicherungen haben ZIP-Format 3 und benötigen mindestens DartBrain
1.2.11. Vorhandene ZIP-Dateien mit Format 2 und ältere JSON-Sicherungen können
weiterhin eingelesen werden. Die bestehende Freigabe für Einstellungszugriffe
ist auch für die neuen Funktionen erforderlich.


## Handy als weitere Kamera verbinden (ab 1.2.11)

Die Startkarte **Gerät verbinden** öffnet einen QR-Code und einen kopierbaren
Kopplungslink. Öffne diesen Link auf dem Handy, das als Kamera dienen soll.
Für jedes weitere Handy öffnest du die Karte erneut oder erzeugst einen neuen
Code; ein Code kann nur einmal verwendet werden. Bis zu fünf Geräte lassen
sich gleichzeitig koppeln, beispielsweise drei Handys aus verschiedenen Winkeln.

Der Link öffnet die bereits vorhandene separate Kameraansicht `/scorer`.
Auf einem neuen Handy beginnt sie mit der Einrichtung von Gerätename, Kamera
und Erkennung. Danach stehen Kamerawahl, Start/Stopp, Einstellungen und
Linsenkalibrierung zur Verfügung. Die Dartscheibenerkennung richtet die
Scheibe im Kamerabild aus. Spielstart, Profile und Statistiken bleiben auf dem
Hauptgerät. Die Kamera wird erst nach Einrichtung und Freigabe auf dem Handy
verwendet; ein physisches Gerät und eine erkennbare Scheibe sind hierfür nötig.

Verwende auf dem Handy eine vertrauenswürdige HTTPS-Adresse. Bei Zugriff über
Home Assistant muss das Handy Home Assistant erreichen und bei Bedarf selbst
anmelden können. Der QR-Code übernimmt die Adresse, über die du DartBrain
geöffnet hast; ein lokaler Direktlink benötigt Heimnetz oder VPN.

Ein Reverse-Proxy kann in die HTML-Seite ein Meta-Element mit dem Namen
`dartbrain-scorer-entry` einsetzen. Sein Inhalt ist ein gleichursprünglicher
Frontend-Pfad (zum Beispiel `/dartbrain/app`). Der Kopplungslink führt dann
über diesen Einstieg mit `index=scorer?code=…`, damit das neue Handy seine
eigene authentifizierte Ingress-Sitzung aufbaut und deren übergeordnete
Home-Assistant-Seite aktiv bleibt. Ohne dieses Meta-Element verwendet DartBrain
seinen nativen `/scorer`-Pfad beziehungsweise einen vorhandenen Ingress-Präfix.

Ab Version 1.2.12 entfernt die Kamera nach dem Einlösen den einmaligen
Kopplungscode auch aus diesem HA-Einstieg. Ein Neuladen der gesamten HA-Seite
verwendet dadurch die gespeicherte Gerätekopplung statt des verbrauchten Codes.


## Sammelsessions und Bildarchiv (ab 1.3.0)

**Einstellungen → Training** verwaltet benannte Sessions, Aufnahmeziele, Bildprüfung,
ZIP-Exporte und unveränderliche Datensatzversionen aus mehreren Sessions. Aufnahme und
Pause gelten dauerhaft für die zugeordnete Spielanzeige. Das Kamera-Symbol in der Kopfzeile
zeigt denselben Zustand. Unveränderte Vorhersagen werden automatisch übernommen;
Spielkorrekturen behalten ihre getrennte Herkunft und verändern die Originale nicht.

Verfügbare Kameras liefern eigene Ansichten zum selben Wurf. Ein ausgefallener Upload hält
kein Spiel an. Die Originalfotos werden dauerhaft unter `/data/dartbrain/training-archive`
archiviert, die Zuordnungen liegen in `training-collections.sqlite`. Die frühere automatische
Bereinigung bei 1.000 Bildern oder 512 MiB entfällt. Bei Platzmangel pausiert die Aufnahme.
Bisherige Fotos und Einzelmarkierungen werden verlustfrei übernommen. Die Home-Assistant-
Sicherung dieser App umfasst das Archiv; die allgemeine Profil-/Effektsicherung enthält
weiterhin keine Trainingsfotos.

Vor **Sammlung leeren** oder **Session löschen** zeigt DartBrain die betroffenen Fotos und
bereits gesicherte Datensatzversionen an. Datensatzkopien bleiben erhalten. Ein fertig
heruntergeladenes ZIP liegt außerhalb der Sammlung und bleibt ebenfalls erhalten.

Diese Ausbaustufe erstellt noch keine eigenen Erkennungsmodelle. Zuerst müssen Zuordnung
und Korrekturen mit echten Würfen und den tatsächlich verwendeten Kameras geprüft werden.
Die Originalmodelle 960 und 1280 px bleiben auswählbar und unverändert.


## Kameras vom iPad einstellen (ab 1.4.0)

Die Schaltfläche **Ansicht** im Kopf der Board-Karte öffnet die Auswahl **Grafik**, **iPad-Kamera**
und der hier verwendeten Handy-Kameras. Die iPad-Kamera zeigt zusätzlich den Namen der
angeschlossenen USB- oder eingebauten Kamera. Handy-Namen werden im eigenen Kamerafenster
vergeben. Die gewählte Perspektive und die Schaltfläche für ihre Einstellungen tragen
denselben Gerätenamen.

**Kameraeinstellungen** zeigt das Bild der ausgewählten Kamera und deren unterstützte
Bedienelemente: digitaler Zoom, gegebenenfalls optischer Zoom, Auswahl einer Kamera auf
diesem Gerät, Modell, Mindestkonfidenzen und regelmäßige Scheibenprüfung. Für die
Linsenkalibrierung wird ein exakt zu den Hilfslinien passender Bildausschnitt eingefroren.
**Kalibrierung übernehmen** speichert auf diesem Kameragerät; **Kalibrierung abbrechen**
verwirft den Entwurf. Die anderen Kameras behalten ihre eigenen Werte. Während der
Kalibrierung liefert diese Kamera keine Spielwürfe.

Auf jedem Handy muss die DartBrain-Kameraansicht geöffnet und mit dieser Spielanzeige
gekoppelt sein. Kamerazugriff und Live-Medien müssen dort erlaubt sein. Betriebssystem-
Berechtigungen und ein geschlossener oder vom Betriebssystem angehaltener Browser lassen
sich vom iPad aus nicht freischalten. Eine Verbindung über den normalen HTTPS-Einstieg
wird weiterhin benötigt.

Die eigene Vorschau bleibt privat und ist von der für Mitspieler oder Zuschauer
nominierten Board-Kamera getrennt. Wird gerade diese Kamera privat eingestellt, wird
ihr Livebild währenddessen nur der eigenen Spielanzeige angeboten. Beim Verlassen der
Vorschau wird die vorherige öffentliche Auswahl wieder verwendet. Abbruch, Verlust der
Vorschau oder Verbindungswechsel beenden einen offenen Kalibrierungsentwurf.


## Navigation und Kamerabedienung (ab 1.4.2)

**Spielen**, **Spielerprofile** und **Statistiken** besitzen denselben Seitenkopf
mit Zurück-Pfeil. Die Statistik aus einem Profil führt zunächst zurück zu diesem
Profil. Die Profilliste und Statistik zeigen **Zuletzt gespielt** aus der jüngsten
abgeschlossenen gespeicherten Partie; eine Profiländerung setzt das Datum nicht neu.
Ohne archivierte Partie steht dort **Noch kein abgeschlossenes Spiel**.

**Kameras** in der DartBrain-Kopfzeile öffnet die Geräteverwaltung und startet allein
noch keine Kamera. Die eigene USB-Kamera kann dort ausdrücklich aktiviert werden.
**Ansicht** an der Board-Karte wählt Grafik oder Livebild. Das Zahnrad am gewählten
Gerätenamen öffnet dessen Einstellungen. **Sammlung** mit Bildstapel-Symbol zeigt
Aufnahmestatus und Trainingsbilder; es ist von den Kamerageräten getrennt.


## Spiel beobachten und Sitzungsprotokolle (ab 1.5.0)

Im Hauptmenü steht neben **Spiel fortsetzen** die Option **Spiel beobachten**.
Andere laufende lokale Partien erscheinen in **Laufende Spiele beobachten**.
Ein Klick öffnet einen eigenen Zuschauertab mit synchronisiertem Spielstand und Board.
Die iPad-Spielanzeige behält ihren Sitz. Freigegebene Kamerabilder folgen den vorhandenen
Medieneinstellungen; private Kameravorschauen werden nicht freigegeben. Die Ansicht
überträgt die laufende Partie, keine Betriebssystemmenüs oder Touchbewegungen des iPads.
Ohne verbundene Spielanzeige ist der Einstieg deaktiviert; eine bereits geöffnete
Beobachtung zeigt den letzten empfangenen Stand mit Offline-Hinweis. Zuschauer können
keine Würfe ändern und weder Kameras noch Bildsammlung bedienen. **Beobachtung beenden**
verlässt nur die Zuschaueransicht.

Unter **Einstellungen → Log** ist **Logging** für die neu eingeführten Protokolle
standardmäßig eingeschaltet. Die Auswahl gilt am Server für alle neuen Ereignisse
und bleibt über Neustarts gespeichert. Frühere Erkennungen lassen sich nicht
nachträglich rekonstruieren; vorhandene laufende Partien erhalten einen Ausgangsstand.
Würfe, Punktestände vor/nach Änderungen, Korrekturen, Kameraentscheidungen und
Bildübertragungen werden mit Spiel-, Wurf-, Kamera-, Scan- oder Bild-ID verknüpft.
Bei Überlastung werden Diagnoseeinträge begrenzt; Zähler und Speicherfehler erscheinen
im Log-Status. Die Spielwertung ist vom Diagnoseprotokoll unabhängig.

**Live-Ansicht pausieren** hält nur die Anzeige an. **Logging aus** beendet dagegen
die weitere Aufzeichnung; vorhandene Protokolle bleiben lesbar. Eine Partie auswählen,
Ereignisse aufklappen, geladene Einträge durchsuchen oder frühere Seiten laden.
Die Oberfläche hält höchstens 1.000 Zeilen gleichzeitig und erlaubt trotzdem das
Zurückblättern in die gesamte gespeicherte Historie. **Sitzungslog exportieren**
lädt einen endlichen JSONL-Stand mit Schema-Version herunter.

Das Log enthält Metadaten und Erkennungswerte, keine Fotos oder Videos.
**Originalbild öffnen** funktioniert für tatsächlich vorhandene Bild-IDs aus der
separaten Trainingsbildsammlung. Ohne gespeichertes Bild bleibt nur der Ereignisnachweis;
Logging allein schaltet die Bildsammlung oder eine Kamera nicht ein.

Aufbewahrung: 30 Tage und ein Ereignisbudget von 100 MiB, je nachdem, was zuerst erreicht
wird. Älteste Log-Einträge werden bereinigt; SQLite-Seiten und laufende Transaktionen
können kurzfristig zusätzlichen Platz benötigen. Originalbilder, gesicherte Datensätze,
Modelle und Spielarchive werden dadurch nicht gelöscht. Die native App-Sicherung enthält
das lokale Diagnoseverzeichnis; der JSONL-Export eignet sich für eine gezielte Analyse.


## Spielerauswahl in Statistiken (ab 1.5.2)

Unter **Statistiken** stehen die Profile als Karten mit Avatar, Name und letztem
Spieldatum nebeneinander. Die markierte Karte bestimmt die Statistik darunter.
Passen nicht alle Profile nebeneinander, nach links/rechts wischen oder die
Seitenpunkte antippen. Das Blättern allein wechselt die ausgewählte Statistik
nicht; dazu die gewünschte Profilkarte antippen. Mit Tastatur wählen die Pfeile
links/rechts sowie Pos1/Ende ein Profil und bringen es ins Bild.


## Lokale Partie im Hauptmenü beenden (ab 1.5.3)

Neben **Spiel fortsetzen** und **Spiel beobachten** steht **Spiel beenden**.
Der Dialog nennt die Mitspieler der gewählten Partie. **Abbrechen** schließt ihn
ohne Änderung. **Ja, Spiel beenden** bricht nur diese Partie für alle Mitspieler
ab; es gibt dafür keinen Sieg und keine Niederlage. Gespeicherte Bilder und Logs
bleiben erhalten. Die Partie ist danach nicht mehr fortsetzbar. Auch eine auf
einer anderen Anzeige laufende lokale Partie kann über die freigegebene
DartBrain-Oberfläche beendet werden; eine Zuschauerverbindung allein verleiht
keine Berechtigung zum Abbruch.


## Checkout und Rundenübersicht (ab 1.6.0)

Bei einem gültigen lokalen X01-Checkout startet die Feier bereits am entscheidenden
Treffer. Unter den passenden Checkout-/Runden-/Satz-/Spielregeln wird eine Regel und
bei mehreren GIPHY-Bildern darin ein GIF zufällig gewählt. Der spätere Abschluss
spielt dieselbe Feier nicht erneut ab. Anschließend zeigt ein Dialog **🏆 Name ist der
Gewinner!**. Die Profil-Tabs darunter zeigen Avatar, Name und Restpunkte aller
Mitspieler. Ein Tab wählt dessen Heatmap und Trefferzählung dieser Runde aus;
das Trefferverteilungsdiagramm entfällt. Nur der Inhalt scrollt: **Spiel beenden**
und **Weiter** bleiben am unteren Rand sichtbar.

**Weiter** bestätigt den Checkout und beginnt die nächste Runde.
Bei der letzten Runde heißt die Aktion **Spiel abschließen**. **Spiel beenden**
bestätigt zuerst die gewonnene Runde und verlässt anschließend die Partie.
**Treffer prüfen / korrigieren** schließt die Übersicht für eine Korrektur; über
**Rundenübersicht öffnen** beziehungsweise Weiter geht es zurück. Countdown und
Herausziehen der Darts starten nach einem Checkout keine Runde eigenständig.
Die Heatmap verwendet gemessene beziehungsweise bestätigte Bildpositionen;
Feldkorrekturen ohne markierte Spitze werden in der Feldverteilung gezählt.

## Eigene Bildsammlung über direkten LAN-Zugriff

Eine lokale Spielanzeige kann mit ihrem privaten Fortsetzen-Nachweis und ihrer
HTTP-only Anzeige-Identität die eigene Sammlung freigeben. Die Freigabe bleibt im
privaten App-Datenverzeichnis gespeichert, damit Sammelsessions auch nach dem Spiel
und nach einem Neustart weiter bedienbar sind. Andere Anzeigen, Zuschauer und reine
Kamerageräte erhalten dadurch keinen Zugriff auf diese Sammlung. Allgemeine
Einstellungen, Importe, Serversteuerung und Operatorrechte bleiben separat geschützt.
Das ersetzt keine fehlende Medienfreigabe der Kamera. Originalfotos, ursprüngliche
Vorhersagen und mitgelieferte Modelle werden durch diese Änderung nicht ersetzt.


## Vollbild und aktuelle Kamerabilder (ab 1.6.1)

Auf dem iPad nutzt der Vollbildknopf eine fensterfüllende Spielansicht und öffnet
keinen nativen Videoplayer. Browserleisten können dabei sichtbar bleiben. Der
Knopf beziehungsweise Escape beendet diese Ansicht; auf Desktop-Browsern bleibt
das normale Dokument-Vollbild verfügbar. Wird es abgelehnt, greift die
fensterfüllende Ansicht als Rückfall.

Nach einer Browserpause wird die laufende Kamera-Wiedergabe wieder angestoßen.
Jede Erkennung wartet auf ein neues Videobild. Bleibt die Quelle stehen, erscheint
„Kein aktuelles Kamerabild“, und dieses alte Bild wird weder gewertet noch als
leere Scheibe gemeldet. Die normalen Sicherheitsprüfungen für eine leere Scheibe
bleiben erhalten; keine erzwungene Leerfreigabe und keine zusätzlichen Fehlwürfe.

Die Kalibrierung arbeitet ausdrücklich mit einem **Standbild** der ausgewählten
Kamera, damit Bild und grüne Linien zusammenpassen. **Kalibrierungsbild erneuern**
fordert ein frisches Bild an. Wenn die Kamera keines liefert, wird das gemeldet;
alte Koordinaten werden nicht als neue Messung ausgegeben. Kamera/USB-Verbindung
prüfen und gegebenenfalls Kamera beenden/starten, falls der Browser die Wiedergabe
nicht wieder aufnimmt. Nach dem Update DartBrain auf dem iPad neu laden.


## Ton, Trainingsvorschauen und Wurf löschen (ab 1.6.2)

Bei aktivierten Treffer-Effekten mit Soundregel bietet die laufende Partie
**Ton aktivieren** beziehungsweise **Ton testen**. Bei 0 % heißt der Knopf
**Ton einschalten** und setzt nach ausdrücklich gewähltem Einschalten auf 100 %.
Die übrigen Lautstärkeeinstellungen bleiben erhalten. Nach Browser-Unterbrechungen
wird die Audiofreigabe erneut versucht. Unterstützt der Browser die Audio Session
API, wird beim Aktivieren Wiedergabe angefordert. Ton bleibt abhängig von
Gerätelautstärke, Ausgabeziel und Browserfreigabe; GIFs selbst können stumm sein.
Nur passende Soundregeln spielen einen Ton, nicht automatisch jeder Single-Treffer.
Die Spiel-Logs erfassen bei verbundener Kamera Audiozustand, Lautstärke und
Lade-/Dekodierfehler; Medienadressen und Zugangsdaten werden nicht protokolliert.

Die Dartvorschauen können die gespeicherten Trainings-Originale laden. Dafür muss
das betreffende Bild bereits in der eigenen Sammlung gesichert sein; neue Uploads
werden kurz abgewartet. Die Anzeige benötigt dafür keine öffentliche Live-Medien-
Freigabe und bleibt nach dem Neuladen verfügbar. Bilder anderer Anzeigen bleiben
durch deren private Anzeige-Identität geschützt. Ohne Trainingsbild bleibt die
vorhandene Treffer-Vorschau beziehungsweise die manuelle Korrektur nutzbar.

Ab 1.6.3 zeigt **Zurück** auch die Wurfbilder früherer Aufnahmen. Ohne Sammlung
bleiben bereits empfangene Live-Fotos im aktuellen Browser bis zum Verlassen der
Partie verfügbar (höchstens 512 Fotos oder 32 MiB; ältere Fotos werden freigegeben).
Diese Vorschauen überstehen kein Neuladen. Gespeicherte Trainings-Originale werden
zusätzlich nachgeladen, auch bei pausierter Sammlung und unabhängig davon, ob die
betrachtete Aufnahme bearbeitet werden darf. Bereits früher verlorene Live-Fotos
lassen sich ohne gespeichertes Original nicht nachträglich wiederherstellen.

**Wurf löschen** ist bei einem vorhandenen eigenen Wurf in der **offenen Aufnahme**
neben Miss sowie in Foto-/Scheibenkorrektur verfügbar. Die Aktion entfernt genau
diesen Wurf und berechnet die Aufnahme neu; nachfolgende Würfe rücken auf, behalten
aber ihre Identität. Löschen ist kein Miss mit null Punkten. Abgeschlossene
Aufnahmen werden dadurch nicht verändert. Die zugehörige Trainingsmarkierung wird
als ausgeschlossen gespeichert; Originalbilder, Vorhersagen und bereits gesicherte
Datensatzversionen werden nicht gelöscht. Veraltete oder fremde Löschanfragen werden
abgewiesen; eine wiederholte Anfrage kann keinen weiteren Wurf entfernen.


## Zwei Kameras, Leerprüfung und private Vorschau (ab 1.6.4)

Nach Weiter meldet der Server den Zustand der Leerprüfung auch den externen
Handykameras desselben Boards. Jede aktive Kamera prüft mit aktuellen Bildern,
bis die leere Scheibe bestätigt ist. Eine neue Meldung mit Spitzen widerruft die
frühere Leermeldung dieser Kamera. Kameras werden nicht allein wegen einer
Wartezeit aus der Wertung entfernt; die Scheibe wird nicht ungeprüft freigegeben.

Die Kameraeinstellungen laden zusätzlich eine private JPEG-Vorschau der
gewählten Kamera etwa alle 1,5 Sekunden. Damit ist die Vorschau auch ohne
VideoEncoder oder funktionierenden WebRTC-Videostream verfügbar. Die Bildgröße
passt sich dem bestehenden 16-KiB-Nachrichtenlimit an. Private Bilder gehen nur
an die zugeordnete Anzeige, bei freigegebenen Medien; sie werden nicht im
Sitzungslog gespeichert. Nach ausbleibenden Antworten verschwindet die letzte
Vorschau nach fünf Sekunden. Eine Kalibrierung zeigt ausdrücklich ein Standbild.
Die Steuerfreigabe läuft ohne weitere Vorschauanfragen nach zwölf Sekunden aus.

Nach diesem Update müssen bereits geöffnete Spiel- und Kameraseiten neu geladen
werden, damit beide Geräte den neuen Ablauf verwenden. Wenn das Modell in einem
aktuellen Bild einer tatsächlich leeren Scheibe weiterhin Spitzen meldet, sind
Bild, Blickwinkel und Kalibrierung zu prüfen; der Leerprüfschutz bleibt bestehen.
