# DartBrain für Home Assistant OS

DartBrain läuft als App auf dem Home-Assistant-Rechner. Öffne die HTTPS-Adresse aus
dem App-Protokoll direkt im Heimnetz. Kamera und Bilderkennung laufen auf dem
iPad oder Scoring-Handy. Profile, Spielverläufe und Medien speichert der Server.

## Installieren

1. Melde dich auf GitHub an und lade den Stand von `main` als ZIP herunter.
   [Repository herunterladen](https://github.com/einfall/ha-dartbrain/archive/refs/heads/main.zip)
2. Entpacke die ZIP und kopiere den Ordner `dartbrain` vollständig in die
   Samba-Freigabe `local_apps` oder per SSH nach `/local_apps`. Bei älteren
   Home-Assistant-Versionen heißt dieser Ordner `addons`.
   [Home Assistant zur Installation lokaler Apps](https://contributors.home-assistant.io/apps/first-app/)
3. Öffne **Einstellungen → Apps → App installieren**. Lade die Liste bei Bedarf neu.
   Wähle **DartBrain** unter den lokalen Apps, installiere und starte es. Home Assistant
   lädt beim ersten Build das Node-Basisimage und die npm-Abhängigkeiten.
4. Öffne am iPad die LAN-Adresse aus dem Protokoll, etwa
   `https://192.168.1.50:3001/`. Das Spiel ist direkt erreichbar.
   Lege die Adresse in Safari über **Teilen → Zum Home-Bildschirm → Als Web-App öffnen**
   ab, um DartBrain ohne Safari-Adressleiste zu starten.

Für Kamera und Import siehe [Konfiguration](dartbrain/DOCS.md).
Der vollständige DartBrain-Quellcode liegt unter [`dartbrain/source/`](dartbrain/source/).
