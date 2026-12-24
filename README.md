# Maulwurf

Ein Haus-Spiel für 3 bis 20 Leute: Die Bewohner erledigen Aufgaben, der Maulwurf schaltet sie heimlich aus.

## Spielen (über Render)

Einfach die `https://….onrender.com`-Adresse am Handy öffnen. Ein PC muss dafür **nicht** laufen.

- Nach längerer Pause braucht der Server etwa eine Minute zum Aufwachen, also den Link kurz vorher öffnen.
- Es läuft immer nur eine Runde pro Server. Teilt den Link nur mit Mitspielern.

Einrichtung bei Render: New → Web Service → dieses Repository, Build `npm install`, Start `npm start`, Instance Type „Free“.

## Alternativ am eigenen PC

```bash
npm install
```

```bash
npm start
```

Dann die angezeigte Adresse im selben WLAN öffnen. Nur in diesem Fall muss der PC anbleiben.

## Aufgaben

Kabel reparieren, Karte durchziehen, Daten übertragen, Steinschlag abwehren, Müll rauslassen, Antenne ausrichten,
Signal nachspielen, Fenster putzen, Sicherungen, Zahlenschloss, Mischpult, Code merken, Akku laden und eigene
echte Aufgaben. „Überraschung“ gibt jedem Raum wechselnde Spiele.

## Joker des Maulwurfs (je einmal pro Runde)

Augen zu (8 s), Einfrieren (10 s), eine Aufgabe sperren (45 s), Funkstille (25 s ohne Meldung) und eine
erledigte Aufgabe zurücksetzen.

## So wird gespielt

1. Zuerst beitritt = Host. Der Host zeichnet die Räume (Viereck ziehen) und setzt unter „Aufgaben setzen“ die Aufgaben auf die Karte.
2. „Raum-Zettel“: Code jeder Aufgabe auf einen Zettel schreiben und an die Stelle im Haus hängen.
3. Spiel starten. Aufgaben: in den Raum gehen, Zettel-Code eingeben, Mini-Spiel lösen.
4. Der Maulwurf tippt jemandem auf die Schulter und wählt den Namen aus. Die Person bleibt stumm dort.
5. Wer sie findet, tippt „Jemanden gefunden“. Oder jeder ruft einmal pro Runde eine Versammlung.
6. Reden, abstimmen.
7. Stromausfall: Jemand muss rechtzeitig in den angezeigten Raum und den Code eingeben.

Die Bewohner gewinnen mit allen Aufgaben oder wenn der Maulwurf rausgewählt ist. Der Maulwurf gewinnt,
wenn die Bewohner nicht mehr in der Mehrheit sind oder ein Stromausfall nicht behoben wird.

Die Karte zeigt Räume und eigene Aufgaben, aber keine Standorte: Im Haus ist GPS zu ungenau.

Der Grundriss wird auf dem Host-Handy gemerkt. Ein Neustart des Servers beendet die laufende Runde.
Verlassene Spiele räumt der Server nach 5 Minuten auf.
