# -- WIP -- DartBrain für Home Assistant OS

**Aktuelle Version auf `main`: [1.15.18](dartbrain/config.yaml).**

## DartBrain auf dem iPad

**Startseite**

<img src="dartbrain/source/src/client/public/spielanleitung/bilder/01-home.jpg" width="780" alt="DartBrain-Startseite im iPad-Querformat mit Menü, letzter Begegnung und Systemstatus.">

Eine X01-Beispielpartie mit **MR. Dick** und **Mrs. Boobs**.

**Querformat (1180 × 820)**

<img src="docs/images/dartbrain-ipad-landscape.jpg" width="780" alt="DartBrain-Beispielpartie im iPad-Querformat mit Spielstand, Würfen und Dartscheibe.">

**Hochformat (820 × 1180)**

<img src="docs/images/dartbrain-ipad-portrait.jpg" width="470" alt="Dieselbe DartBrain-Beispielpartie im iPad-Hochformat.">

## Installieren

[![App-Repository zu Home Assistant hinzufügen](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Feinfall%2Fha-dartbrain)

Der Button öffnet den Dialog mit vorausgefüllter Repository-Adresse. Für das private
GitHub-Repository nutze die lokale Installation per ZIP.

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
