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
