# DartBrain einrichten

Die beiden Menüpunkte **Home Assistant (MQTT)** und **Treffer-Effekte** findest du im
Zahnrad der Spielanzeige. Die Kamera mit der Erkennung hat ein eigenes Zahnrad.
Verwende auf dem iPad die HTTPS-Adresse deines eigenen DartBrain-Servers.

## iPad mit USB-Kamera in einem Browserfenster

1. Starte den Server im Heimnetz, zum Beispiel auf Windows mit `node dartbrain.mjs` im
   entpackten Startpaket. Der Rechner verwaltet die Partie, Profile und Einstellungen.
2. Verbinde die USB-Kamera mit dem iPad. Öffne in Safari die im Terminal angezeigte
   **HTTPS-Adresse des Rechners**. Bei der Standardkonfiguration lautet sie beispielsweise
   `https://192.168.1.50:3001`. Verwende die tatsächliche Adresse deines Rechners.
3. Tippe auf **USB-Kamera auf diesem Gerät verwenden**. Erlaube den Kamerazugriff und wähle
   deine externe Kamera aus der Liste. Richte die Scheibe anhand der Vorschau aus.
4. Starte das lokale Spiel. Die Erkennung läuft auf dem iPad, während die Spielanzeige im
   selben Tab offen bleibt. Das Kameramenü ist auch während des Spiels erreichbar.
   Nach dem Neuladen kannst du über **USB-Kamera wieder starten** die Erkennung fortsetzen.
   Wurde die Kamera abgezogen, schließe sie wieder an und wähle sie erneut.
5. Unter **Kameraeinstellungen** kannst du das Modell wechseln, **Regelmäßige Kontrollbilder**
   aktivieren und das **Objektiv kalibrieren**. Für den **Modell-Selbsttest** lass die Kamera
   laufen und mach eine Wurfpause. Der Test prüft zwei mitgelieferte Referenzfotos.

Safari benötigt einen sicheren Kontext und die Kamerafreigabe für diese Website. Bei
Zertifikatsproblemen verwende für die lokale Serveradresse ein Zertifikat, dem dein iPad
vertraut. Die Kameraauswahl zeigt die Geräte an, die Safari für diese Seite bereitstellt.

### Kameradiagnose

Starte den Server mit `node dartbrain.mjs --camera-debug`. Wenn du aus dem Quellcode
arbeitest, baue den Client mit `npm run build` und starte mit `npm start -- --camera-debug`.
Öffne auf dem iPad den HTTPS-Diagnoselink aus dem Serverterminal in Safari. Lass die USB-Kamera
angeschlossen, tippe auf **USB-Kamera auf diesem Gerät verwenden** und wähle die interne Kamera,
falls die USB-Kamera fehlt. Wenn die Vorschau schwarz bleibt, lass den Tab noch etwa 15 Sekunden
offen. Der Diagnoselink bleibt bei Neustarts mit `--camera-debug` gleich, solange du dieselbe
Serveradresse und denselben DartBrain-Datenordner verwendest.

Im Kamerabereich bestätigt **Kameradiagnose aktiv**, dass der Server Meldungen empfangen hat.
Das Protokoll landet auf dem Rechner in `.dartbrain/camera-debug.log`. In PowerShell kannst du
es mit `Get-Content .dartbrain/camera-debug.log -Wait` live verfolgen, sobald der erste
Eintrag vorliegt. Es enthält die von Safari gemeldeten Kameranamen, Fehler und Zeitpunkte
vom Kamerazugriff bis zum ersten Videobild und Start der Erkennung. Kamerabilder werden für
die Diagnose weder übertragen noch gespeichert. Ein Neustart ohne `--camera-debug` schaltet
die Diagnose wieder ab.

## Ein lokales 301 mit Legs spielen

Öffne **Spielen**. Tippe auf die farbigen Werte, wähle unter **Spielmodus** den Modus **x01** und bei **Startpunktzahl** die
**301**. Über **Eigene Startpunktzahl eingeben** kannst du einen anderen Wert festlegen.
Tippe unter **Spieler auswählen** auf die Profile. Die Nummer markiert die Startposition.
Ein zweiter Tipp nimmt die Person aus der Partie. Über die Positionsnummer kannst du die
Wurfreihenfolge ändern. Tippe anschließend auf **Spiel erstellen**.

Unter **Legs zum Sieg** wählst du, wie viele Legs eine Person zum Satzgewinn braucht.
Voreingestellt sind zwei Legs. Bei drei benötigten Legs kann ein Duell beispielsweise
mit 3:0, 3:1 oder 3:2 enden. Bei mehr als zwei Spielern gilt dasselbe Gewinnziel pro Person.

Mit **Gewinnsätze** legst du separat fest, wie viele Sätze ein Spieler für den Matchsieg
braucht. Neue lokale Partien starten mit **drei Gewinnsätzen**. Im Duell entspricht das
**Best of 5 Sätze**. Bei 2:2 entscheidet der fünfte Satz. Spielen mehr als zwei Personen
mit, gewinnt ebenfalls die erste mit drei Sätzen. Dafür können mehr als fünf Sätze nötig
sein. Für eine kurze Partie kannst du **Gewinnsätze** auf **1** stellen.

Ein Leg beginnt für alle bei 301. Wer zuerst genau null erreicht, gewinnt dieses Leg.
Mit der **Abschlussregel** **Double Out** muss der letzte Pfeil ein Doppel treffen (bei 40 Rest
zum Beispiel D20). Mit Kamera wird das Leg gewertet, sobald du die Pfeile herausziehst
und die leere Scheibe erkannt wird. Bei manueller Eingabe bestätigst du die Aufnahme.
Anschließend startet automatisch das nächste Leg, sofern die Partie noch offen ist.
Alle beginnen wieder bei 301. Im Duell wechselt innerhalb eines Satzes das Anwurfrecht.
Unter jedem Spielernamen zeigt die Reihe **Legs** die gewonnenen Legs des aktuellen Satzes
in Gelb. Die Reihe **Sätze** zeigt gewonnene Sätze in Grün. Beginnt ein neuer Satz, werden
die gelben Punkte geleert und die grünen bleiben stehen. Im Endergebnis siehst du die
gelben Punkte des entscheidenden Satzes.

Der Server speichert die lokale Partie nach jeder gewerteten Eingabe, auch mitten in einer
Aufnahme und nach einer Korrektur. Das Haus rechts im DartBrain-Header bringt dich zur
Startseite. Dort findest du **Spiel fortsetzen**, solange eine Partie läuft.
Unter **Letzte Begegnung** steht das Ergebnis des zuletzt abgeschlossenen lokalen Spiels.
Mit **Revanche starten** spielst du erneut mit denselben Spielern und Regeln.
Unter **Einstellungen → Spiel** kannst du die Wartezeit nach drei Darts ändern. Standard sind fünf Sekunden.
Fällt das WLAN aus, warte auf die Wiederverbindung.
Nach einem Serverneustart verwende dieselbe Serveradresse und denselben Browser mit seinen
gespeicherten Website-Daten. Die Frist für eine offene lokale Partie beträgt 30 Tage und beginnt nach
einer Spieleingabe oder der Wiederaufnahme erneut. Öffnest du im selben Browser einen
Zuschauer- oder Einladungslink, kannst du deine lokale Partie später auf der Startseite wieder aufnehmen.

Wenn du einen Kamerabesuch von Hand abschließt, ziehe alle verbliebenen Darts heraus.
Die Kamera wartet auf eine leere Scheibe, bevor sie für den nächsten Spieler zählt. Hat
die Kamera nur einen Pfeil gezählt und sieht die Scheibe danach wiederholt leer, prüfe
die Aufnahme. Bei zwei tatsächlichen Fehlwürfen genügt **Mit Fehlwürfen abschließen**.

Um eine laufende lokale Partie abzubrechen, tippe auf **Spiel beenden** und bestätige
mit **Partie beenden**. Mit **Weiterspielen** kommst du zur selben Aufnahme zurück.
Ein Abbruch auf dem gemeinsam genutzten iPad ergibt keinen Sieg und keine Niederlage
in den Profilstatistiken.

## Einen einzelnen Wurf korrigieren

Tippe in der laufenden Aufnahme auf die Punktzahl des falschen Darts. Die Scheibe im Dialog
zeigt seine bisherige Position. Tippe auf die richtige Stelle oder halte den Finger gedrückt,
ziehe ihn auf das gewünschte Feld und lass los. Das geht auch bei drei geworfenen Darts.
Korrigiere den Wurf, bevor du die Aufnahme abschickst oder die Darts aus der Scheibe ziehst.

Die anderen Pfeile behalten ihre Plätze. Ergibt die Korrektur schon mit einem früheren Pfeil
ein Checkout oder einen Bust, wertet das Spiel die Aufnahme bis zu diesem Pfeil. MQTT und
Treffer-Effekte reagieren einmal auf den ursprünglichen Wurf. Bei **Double In** zeigt die
Aufnahmesumme die gewerteten Punkte. S20 gefolgt von D20 ergibt beim Einstieg 40 Punkte.
Bei einem Bust beträgt die gewertete Aufnahmesumme null.

### Knappe Treffer auf dem Kamerabild prüfen

Bei einem Kameratreffer dicht am Draht erscheint **Treffer prüfen**. Tippe auf den Wurf, um
die erkannte Position vergrößert anzusehen. Die Markierung richtet sich nach dem Abstand zur
Feldgrenze auf der kalibrierten Scheibe (bis zu 3 mm). Du kannst die Aufnahme wie gewohnt weiterspielen.

### Checkout-Hilfe für 301 und 501

Die **Checkout-Hilfe** ist in der x01-Lobby voreingestellt. Auf der Karte des aktiven Spielers
erscheint ein Weg auf null, sobald der Rest mit den noch verfügbaren Darts erreichbar ist.
Bei Double-out ist das Maximum mit drei Darts **170** (T20, T20, Bull), mit zwei Darts **110**
(T20, Bull) und mit einem Dart **50** (Bull). Bei 169 Rest gibt es keinen gültigen Dreierweg.
Ohne Double-out sind mit drei Darts bis zu **180** möglich. Nach jedem Treffer und jeder
Korrektur wird neu gerechnet. Bei 40 Rest wird beispielsweise D20 angezeigt. Triffst du S20
und hast noch einen Dart, wechselt der Vorschlag zu D10.

## Lokale Spielerprofile

Unter **Spielerprofile** kannst du ein Profil anlegen, einen Namen eingeben und ein Bild aus
der Vorschau wählen. Die 659 Avatarbilder stammen aus dem verknüpften Vodi-Katalog. Beim ersten
Laden der Bilder benötigt das Gerät Internetzugang. Ein Profil lässt sich auch ohne Bild anlegen.

Füge beim Start eines lokalen Spiels ein Profil zur Spielerliste hinzu. Gäste können wie bisher
ihren Namen eingeben. DartBrain ordnet abgeschlossene Partien über eine feste Profil-ID zu.
Du kannst später den Namen oder das Bild ändern und behältst deine Ergebnisse. Geräte, die
denselben DartBrain-Server öffnen, sehen dieselben Profile. Frühere Spiele mit einem
gleichlautenden Gastnamen werden keinem Profil zugeordnet.

Tippe auf ein Profil, um Siege, gewonnene Legs und den Spielverlauf zu sehen. Wähle bei
**Spielvariante** zum Beispiel **301**. Bei x01 werden Punkte pro Dart und der 3-Dart-Average
aus den Gesamtpunkten und den gewerteten Darts der ausgewählten Spiele berechnet. Profile und
Ergebnisse liegen in `profiles.sqlite` im DartBrain-Datenverzeichnis.

Die Formkurve zeigt den Verlauf pro x01-Spiel und den nach gewerteten Darts gewichteten
3-Dart-Average. Für den Vergleich zweier vollständiger Gruppen werden die letzten zehn
gewerteten Spiele den zehn davor gegenübergestellt. Mit dem Filter **301** oder **501** kannst
du eine Spielvariante für sich betrachten.

Tippe während eines Spiels auf das Profilbild oder den Namen in der Spielerkarte. Das
Statistikfenster bleibt mit dem laufenden Spiel verbunden. Die laufende Partie und die
gespeicherte Bilanz werden separat angezeigt. Wenn du das Fenster schließt, bist du direkt
wieder in derselben Aufnahme.

Der Direktvergleich verwendet die festen IDs der Profile und der abgeschlossenen Spiele.
In einer Zweierpartie erhält der Gewinner einen Sieg gegen seinen Gegner. In einer
Mehrspielerpartie erhält der Gesamtsieger einen Sieg gegen jeden anderen Teilnehmer.
Waren zwei Spieler beide unterlegen, zählt ihre Begegnung ohne Sieg im direkten Vergleich.
Gäste und gelöschte Profile erscheinen nicht als Gegner. Für neu abgeschlossene Partien
kannst du im Spielverlauf den Satzstand aufklappen und die gewonnenen Legs je Satz sehen.
Der Direktvergleich zeigt auch die gewonnenen und verlorenen Sätze. Bei früheren Spielen
ohne aufgezeichneten Satzstand erscheint ein entsprechender Hinweis.

## Globale Sicherung wiederherstellen

Öffne **Einstellungen → Sicherung & Wiederherstellung**.
Mit **Sicherung erstellen** und **ZIP-Datei herunterladen** sicherst du Profile, abgeschlossene
Spiele sowie die im Dialog aufgeführten Einstellungen. **Effektmedien einschließen** fügt die
Mediendateien so hinzu, wie DartBrain sie für die Wiedergabe gespeichert hat. Ohne die Medien fällt die ZIP kleiner aus. Fehlen beim Import benötigte
Effektdateien auf dem Zielserver, bleiben dessen Trefferregeln erhalten. Vorhandene
JSON-Sicherungen lassen sich ebenfalls einlesen. Das ZIP-Format dieser Version unterstützt
Archive unter 4 GiB. Größere Mediensammlungen kannst du zusammen mit dem vollständigen
Datenverzeichnis bei beendetem Server sichern.

Die Zuordnung von MQTT und Trainingsbildern zur bisherigen Spielanzeige bleibt bei einem
Import vom PC erhalten. Möchtest du eine Zuordnung auf das gerade verwendete Gerät
verschieben, wähle für die betreffende Funktion **Dieser Spielanzeige zuordnen**. Der Dialog
zeigt den Namen der bisherigen und der neuen Scheibe. Unter MQTT oder Trainingsbildern
kannst du jeder Spielanzeige über **Diese Scheibe benennen** einen Namen geben.
MQTT-Passwörter und Zugangsschlüssel bleiben auf dem jeweiligen Rechner. Trainingsbilder
und die lokale Praxismessung haben eigene Exporte. Für einen Serverumzug mit einer noch
laufenden Partie übertrage bei beendetem Server das vollständige Datenverzeichnis.

Beim Import zeigt eine Vorschau, wann jedes Profil in der Datei und auf dem Server zuletzt
geändert wurde. Neue Profile und neuere Profilstände sind zur Übernahme vorgeschlagen.
Bei einem älteren Stand bleibt das lokale Profil vorausgewählt. Du kannst für jede Zeile
entscheiden, ob du die Profilfelder übernimmst, nur fehlende Spiele ergänzt oder das Profil
ganz überspringst. Die Übernahme der Einstellungen lässt sich separat auswählen. Erst
**Auswahl importieren** schreibt die Auswahl. Bereits vorhandene Spiele werden anhand
ihrer ID erkannt. Bei einer Namenskollision berücksichtigt der Import alle ausgewählten
Profile. Gibt es auf dem Ziel bereits einen Ben und du importierst zwei weitere Profile mit
den Namen Ben und Ben (2), behält Ben (2) seinen Namen. Der zusätzliche Ben erhält
den nächsten freien Namen, hier Ben (3).

## Trainingsbilder lokal sammeln

Unter **Einstellungen → Training → Sammelsessions** legt **Neue Session** eine benannte,
dauerhafte Sammlung an. Eine Session kann mehrere Partien und Spielabende umfassen. Pro
Spielanzeige ist eine Session ausgewählt. Ein Wechsel pausiert die bisherige Aufnahme;
bereits angeforderte Kamerabilder behalten die ursprüngliche Zuordnung.

**Aufnahme pausieren/fortsetzen** und **Trainingsbilder lokal speichern → Speichern**
verwenden denselben Serverzustand. Beim Fortsetzen sind **Ohne Limit**, ein neues Ziel
**Weitere Bilder** oder die noch offenen Bilder eines früheren Ziels möglich. Ziele zählen
neu gesicherte Nachherbilder je Kamera. Vorherbilder und Uploadwiederholungen zählen nicht.
Bereits angeforderte Perspektiven werden vollständig zugeordnet, auch wenn dadurch das
Ziel überschritten wird. Würfe und Kamerabilder werden getrennt angezeigt.

Die Kamera benötigt Medienfreigabe. Das unveränderte quadratische Modellbild kann auch die
Umgebung der Scheibe enthalten. Pro physischem Wurf werden die verfügbaren Kameras angefragt;
Spielwertung und Bildübertragung bleiben getrennt. Die Aufnahme funktioniert auch mit einer
Kamera. Wenn verfügbar, gehört das letzte ruhige Vorherbild dazu. **Übersehenen Wurf sichern**
fordert frische Bilder an, ohne einen Dart zum Spiel hinzuzufügen. **Leere Scheibe sichern**
ist eine ausdrückliche Leerbildmarkierung und setzt eine tatsächlich leere Scheibe voraus.

Originale Modellvorhersagen bleiben unverändert. Ohne Spielkorrektur werden die erkannten
Spitzen automatisch übernommen; eine zusätzliche Bestätigung im Spiel ist nicht nötig.
Eine Feldkorrektur bestätigt den Spielwert, aber keine neue Bildkoordinate. Für eine exakte
Position wähle im normalen Wurfdialog die passende Kameraperspektive und markiere die
sichtbare Eintrittsstelle. Ein sichtbarer Dart außerhalb des äußeren Doppeldrahts ist ein
**Miss mit 0 Punkten**. Eine fehlende sichtbare Spitze allein erzeugt keinen weiteren Wurf.

**Bilder prüfen** zeigt alle Ansichten mit Modell, Zeitpunkt, Herkunft und Prüfstand.
Die Galerie kann einzelne Spitzen ergänzen oder ausschließen, **Verdeckt / Position
unbekannt** setzen, ein Leerbild bestätigen oder ein falsches Beispiel ausschließen.
Es gibt Ansichten für ursprüngliche Vorhersagen, frühere Bearbeitungsstände und vorhandene
Vorherbilder. Galerieänderungen verändern keine Spielstände. **Gesamtes Bild unabhängig
geprüft** ist eine gesonderte manuelle Erklärung und kein automatisches Qualitätsurteil.

Die Schaltfläche **Sammlung** mit Bildstapel-Symbol in der Kopfzeile öffnet den Status über der laufenden Partie. Es zeigt
Aufnahme, Ziel, Kamerazustände und Speicher und führt zu Galerie oder Trainingseinstellungen.
Das Öffnen und Schließen verändert den Spielstand nicht.

Originalbilder werden im DartBrain-Datenverzeichnis unter `training-archive` unveränderlich
mit SHA-256 adressiert. `training-collections.sqlite` enthält Zuordnungen, Vorhersagen,
Korrekturen und Datensatzversionen. Es gibt keine automatische Verdrängung bei 1.000 Bildern
oder 512 MiB. Bei Speichermangel pausiert die Aufnahme. Bisherige Daten aus `training.sqlite`
werden einer **Bisherigen Sammlung** zugeordnet; die alte Datei wird erst entfernt, wenn
jedes noch verwendete Original dauerhaft archiviert ist. Frühere Einzelmarkierungen bleiben
als solche erkennbar. Die App-Daten gehören zur Home-Assistant-Sicherung der App.

**Als ZIP exportieren** enthält unveränderte PNGs und eine versionierte `manifest.jsonl`,
Version 2, mit einem Eintrag je Kamerabild, Bildgeometrie, Kameramodell, Vorhersagen,
Markierungen, Herkunft und vorhandener Vorheransicht. Der separate Python-Export unterstützt
weiterhin alte Datenbanken und verwendet eine bereits vorhandene neue Sammlung:

```sh
python3 scripts/export-training.py .dartbrain/training-collections.sqlite dart-training-export
```

**Datensatzstand sichern** übernimmt die ausgewählten Sessions in eine unveränderliche
Version. Identische Originalbilder kommen darin einmal vor; ihre Quellzuordnungen bleiben
enthalten. Neue Aufnahmen und spätere Korrekturen gehören zu einer folgenden Version.
**Session löschen** oder **Sammlung leeren** zeigen vorab Bildanzahl, Vorherbilder und bereits
betroffene Datensatzversionen. **Nein** verändert die Aufnahme nicht. **Ja** entfernt nur
die angekündigten Quelldaten. Leeren erhält den Sessionnamen mit pausierter Aufnahme.
Datensatzkopien und heruntergeladene ZIPs bleiben erhalten. Nicht mehr referenzierte
Archivdateien werden freigegeben.

Diese Version enthält Sammlung, Prüfung, Archiv und Datensatzversionen. Das Erstellen eines
eigenen Modells, ein pausierbarer Trainingsprozess und die Qualitätsfreigabe eigener Modelle
sind noch nicht implementiert. Die beiden mitgelieferten Modelle bleiben unverändert.

### Die Erkennung mit 100 echten Würfen messen

Öffne in **Einstellungen → Training** den **100-Wurf-Praxistest**. Trage für jeden
aufeinanderfolgenden Wurf das an der Scheibe abgelesene Feld und die erste Kameraanzeige ein.
Beispielsweise ist ein echtes T20, das die Kamera als S20 wertet, ein falsch gewerteter
Wurf. Hat die Kamera gar keinen Dart gemeldet, wähle **Kein Dart erkannt**. Steckt der
Pfeil am Draht oder verdeckt ein anderer Dart die Spitze, kannst du das markieren.
Zusätzliche Zählungen werden für denselben Wurf separat erfasst.

Du kannst die Messreihe unterbrechen, einzelne Einträge korrigieren und sie als CSV
herunterladen. Die Einträge bleiben in diesem Browser. Exportiere die CSV, bevor du dort
eine neue Messreihe startest oder die Website-Daten löschst.

## Einstellungen im Heimnetz

Am Serverrechner sind die Einstellungen über `localhost` direkt verfügbar. Für ein Gerät im
Heimnetz trägst du seine IP-Adresse in `.dartbrain/settings-clients.json` ein. Die Datei enthält
eine JSON-Liste wie `["192.168.1.96"]`. Starte den Server danach neu und öffne DartBrain auf
dem Gerät über die WLAN-Adresse des Servers.

Skripte können weiterhin den Schlüssel aus `.dartbrain/admin.key` als Bearer-Token verwenden.
`DARTBRAIN_DATA_DIR` legt das Datenverzeichnis fest. `DARTBRAIN_ADMIN_KEY` überschreibt den
Schlüssel für Skripte und benötigt mindestens 16 Zeichen.

## Home Assistant mit Mosquitto verbinden

1. Öffne **Home Assistant (MQTT)** auf der Spielanzeige, zu deren Scheibe die
   Lichtreaktionen gehören. Die gespeicherte Verbindung ist an diesen Browser gebunden.
2. Trage den vom DartBrain-Server erreichbaren Broker-Host, Port, MQTT-Benutzer und
   Passwort ein. Üblich sind `1883` für MQTT und `8883` für MQTT mit TLS.
3. Teste die Verbindung, aktiviere MQTT und speichere. Das voreingestellte Topic
   `dartbrain/wurf` kannst du ändern.
4. Wähle in Home Assistant unter **Einstellungen → Geräte & Dienste → MQTT** die
   Funktion zum Mithören eines Topics. Trage das Treffer-Topic ein und wirf einen Pfeil.

Ein Beispiel für die Meldung beim zweiten Pfeil einer Aufnahme:

```json
{
  "event_type": "dart_hit",
  "match_id": "match1",
  "player_id": "p1",
  "dart_id": "7fba4645-1ec6-40cb-b372-43c5e22b4391",
  "dart_number": 2,
  "source": "camera",
  "label": "T20",
  "points": 60,
  "mult": 3,
  "base": 20
}
```

Für einen MQTT-Auslöser auf Triple 20 verwendest du das Topic `dartbrain/wurf`, die
Wertvorlage `{{ value_json.label }}` und die Nutzlast `T20`. Triple 19 heißt `T19`,
das innere Bull `DB` und das äußere Bull `SB`. Ein manuell eingetragener Dart trägt
`source: "manual"`. Drei T20 ergeben drei Ereignisse mit eigenen IDs. Meldungen werden
live mit QoS 0 und ausgeschaltetem Retain verschickt. Bei unterbrochener Verbindung zählt
das Spiel weiter. Nach dem Wiederverbinden empfängt Home Assistant die nächsten Würfe.
[MQTT-Auslöser in Home Assistant](https://www.home-assistant.io/triggers/mqtt/)

### Endgültiges Ergebnis einer Aufnahme

Das **Aufnahme-Topic** ist standardmäßig `dartbrain/aufnahme`. Dort veröffentlicht
DartBrain nach dem Abschicken oder Herausziehen der Pfeile eine Meldung mit
`event_type: "visit_finalized"`. Auch die letzte Aufnahme eines Legs oder Matches
wird veröffentlicht. Für eine Automation auf einen sofortigen Treffer verwende das
Treffer-Topic. Für den bestätigten Stand im Dashboard verwende das Aufnahme-Topic.
Beide Topics sind unabhängig einstellbar. Mit einem leeren Aufnahme-Topic schaltest
du die Abschlussmeldung aus.

`player_name` bezeichnet den Spieler, `total_points` die gewerteten Punkte in x01
oder Count-Up. `darts` enthält die erfassten Pfeile in Wurfreihenfolge mit denselben
`dart_id`s wie die Einzelmeldungen. Nach einer Korrektur von T20 auf D20 trägt
der Dart `label: "D20"`, `points: 40` und `corrected: true`. Bei drei Treffern
T20, D20 und T19 ergibt das 157 Punkte. Für einen MQTT-Sensor in Home Assistant:

```yaml
mqtt:
  sensor:
    - name: "DartBrain letzte Aufnahme"
      state_topic: "dartbrain/aufnahme"
      value_template: "{{ value_json.total_points }}"
      json_attributes_topic: "dartbrain/aufnahme"
```

Bei einem Bust sind `voided` wahr sowie `total_points` und alle `credited_points`
null Punkte. Pfeile vor einem erfolgreichen Double-in oder nach einem vorgezogenen
Checkout bleiben in ihrer ursprünglichen Position mit null gewerteten Punkten.
Ungeworfene Plätze werden weggelassen. Für Modi mit eigener Wertung wie Whac-A-Mole
werden `total_points` und `credited_points` als JSON-`null` gesendet.

## Treffer-Effekte anlegen

Öffne **Treffer-Effekte** und füge eine Regel hinzu. Wähle ein Feld oder die Punkte
eines einzelnen Pfeils. Eine Regel für 18 Punkte reagiert auf S18, D9 und T6. Legst du
zusätzlich eine Regel für T6 an, hat für dieses Feld die Feldregel Vorrang.

Aktiviere **Sound**, **GIF / Video** oder beide. Für jede Auswahl kannst du eine eigene
Datei bis 24 MiB hochladen oder einen öffentlichen HTTP(S)-Medienlink importieren.
Für eine Medienadresse im Heimnetz kannst du den Host einschließlich Protokoll und Port am Server freigeben, etwa mit `DARTBRAIN_MEDIA_ORIGINS=http://homeassistant.local:8123`. Mehrere Adressen trennst du mit Komma. Die Freigabe gilt für private LAN-Adressen dieses Hosts und wird bei Weiterleitungen erneut geprüft. Alternativ verwende den Dateiauswahldialog. Unterstützte Formate sind
MP3, WAV, M4A und Ogg für Ton sowie GIF, MP4 und WebM für das Bild. Spiele die Vorschau ab und
speichere die Regel. Aktiviere den Ton durch Antippen auf der Spielanzeige. Beim Wurf
erscheint das Bild einmal bildschirmfüllend. Nach dem letzten Bild ist der Spielstand
wieder sichtbar, während ein längerer Sound zu Ende spielt.

Für die optionale **GIPHY-Suche** hinterlegst du unter **Treffer-Effekte →
GIPHY-App-Schlüssel (optional)** deinen GIPHY-Web-App-Schlüssel und speicherst.
Alternativ setzt du beim Serverstart `DARTBRAIN_GIPHY_API_KEY`; diese Servervorgabe
hat Vorrang vor dem gespeicherten Wert. Der Browser verwendet ihn für seine direkten GIPHY-Aufrufe.
Suche nach einem Begriff, tippe auf eine animierte Vorschau und übernimm das GIF in
die Regel. DartBrain speichert die GIF-ID. Für diese Bilder benötigt die Spielanzeige
Internetzugang. Sicherungen enthalten die GIF-IDs, aber keinen App-Schlüssel.
Gespeicherte und importierte GIF-IDs bleiben ohne App-Schlüssel nutzbar. DartBrain löst
über GIPHYs öffentlichen oEmbed-Endpunkt nur die GIF-Metadaten auf. Vorschaubild und
Animation werden direkt von der zurückgegebenen GIPHY-Adresse im Browser geladen;
DartBrain speichert und transportiert diese GIPHY-Bilder nicht. Auch eine fehlgeschlagene
API-Abfrage mit vorhandenem Schlüssel verwendet diese Auflösung. Der App-Schlüssel
bleibt für die GIF-Suche erforderlich. Die Browserisolation für die Kameraerkennung
bleibt unverändert; es wird kein Fremd-Iframe eingebettet.
Hochgeladene Medien werden lokal vom DartBrain-Server ausgeliefert.
[GIPHY-App-Schlüssel einrichten](https://developers.giphy.com/docs/api/quick-start-guide/)

Unter **Quelle für Sound → Myinstants durchsuchen** kannst du Sounds direkt in DartBrain
anhören und übernehmen. Für einen Produktionszugang setzt du beim Serverstart
`DARTBRAIN_MYINSTANTS_API_TOKEN` auf deinen Myinstants-API-Token. Ohne Token nutzt die
Suche das anonyme Testkontingent. [Myinstants-API und Zugang](https://www.myinstants.com/api/v1/)

Unter **Quelle für Sound → Voicy durchsuchen** findest du weitere Soundclips. Die Vorschau
läuft in DartBrain. **Übernehmen** lädt die MP3 lokal herunter und **Speichern** ordnet sie der
Regel zu. Titel und Original-URL bleiben an der Regel sichtbar.

## Zusätzliche Prüfung der ruhigen Scheibe

Aktiviere auf dem iPad unter **Kameraeinstellungen → Regelmäßige Kontrollbilder** den
zweiten Erkennungsmodus. Auf dem separaten Kameragerät heißt die Einstellung **Settings →
Camera and AI → Periodic board checks**. Er prüft die ruhige Scheibe zusätzlich bis zu zweimal pro
Sekunde. Eine Änderung muss sich in zwei Modellprüfungen bestätigen. Dieser Modus
kann einen Einschlag erfassen, der den Bewegungsauslöser verfehlt hat, und erhöht
den Rechenbedarf. Die Einstellung gehört zur jeweiligen Kamera.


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
