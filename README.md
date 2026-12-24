# Maulwurf

Ein Haus-Spiel für 3 bis 20 Leute: Die Bewohner erledigen Aufgaben, der Maulwurf schaltet sie heimlich aus.

## Starten

Nur im selben WLAN (kein Internet-Umweg):

```bash
npm start
```

Auch aus anderen Netzen (mobile Daten), ohne Konto:

```bash
npm run internet
```

Das Fenster zeigt die Adresse, die alle am Handy öffnen. Der PC muss dabei anbleiben.
Für `npm run internet` braucht es das Programm
[cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/):
die Linux-Datei als `cloudflared` in diesen Ordner legen und ausführbar machen (`chmod +x cloudflared`).
Die Internet-Adresse ist bei jedem Start neu. Teilt sie nur mit euren Mitspielern.

Falls im WLAN nichts lädt, blockiert die Firewall Port 3100, oder das Handy ist im Gäste-WLAN.

## So wird gespielt

1. Zuerst beitritt = Host. Der Host zeichnet die Räume (Viereck ziehen), gibt Namen und Aufgaben.
2. „Raum-Zettel“: Code jedes Raums auf einen Zettel schreiben und in den echten Raum hängen.
3. Spiel starten. Aufgaben: in den Raum gehen, Zettel-Code eingeben, Mini-Spiel lösen.
4. Der Maulwurf tippt jemandem auf die Schulter und wählt den Namen aus. Die Person bleibt stumm dort.
5. Wer sie findet, tippt „Jemanden gefunden“. Oder jeder ruft einmal pro Runde eine Versammlung.
6. Reden, abstimmen.
7. Stromausfall: Jemand muss rechtzeitig in den angezeigten Raum und den Code eingeben.

Die Bewohner gewinnen mit allen Aufgaben oder wenn der Maulwurf rausgewählt ist. Der Maulwurf gewinnt,
wenn die Bewohner nicht mehr in der Mehrheit sind oder ein Stromausfall nicht behoben wird.

Die Karte zeigt Räume und eigene Aufgaben, aber keine Standorte: Im Haus ist GPS zu ungenau.

Der Grundriss wird auf dem Host-Handy gemerkt. Ein Neustart des Servers beendet die laufende Runde.
