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

## Standort, Geräte und Geheimfach

- **Treffpunkt und Standort:** Der Host setzt 🚩 auf den Plan. Dort beginnt jede Runde: Richtung Karten-Oberkante
  schauen und den Knopf tippen. Danach
  schätzt das Handy den Weg aus Schritten und Kompass. Das ist ungenau; mit „Standort korrigieren“
  tippst du deinen Punkt wieder an die richtige Stelle.
- **Planen im Gehen:** Der Host sieht seinen Punkt im Editor und setzt Raum-Ecken und Aufgaben dort, wo er steht.
  Alle Mitspieler sehen die fertige Karte.
- **Aufgaben öffnen:** ab 1 m Abstand mit „Öffnen“; ist eine Wand im Weg, mit „Trotzdem öffnen“.
- **Mit Zetteln (zweiter Modus):** Der Host stellt „Mit Zetteln“ ein, druckt die Codes und hängt sie auf. Dann öffnen
  Aufgaben nur mit dem Code.
- **Allein testen:** Der Host kann in der Lobby Bots dazuholen (mindestens drei Spieler). Sie laufen, erledigen
  Aufgaben, melden Gefundene und stimmen ab.
- **Wieder einsteigen:** Mit demselben Namen kommst du in eine laufende Runde zurück, als Geist, wenn du vorher
  ausgeschaltet warst.
- **Garten:** Läufst du über den Rand hinaus oder schiebst einen Raum dorthin, wird die Karte größer.
- **Attrappen:** Der Maulwurf hat Aufgaben, die echt aussehen, aber nicht zum Fortschritt zählen.
- **Herzmonitor und Lagekarte** werden wie Aufgaben platziert und für 15 s geöffnet.
- **Geheimfach:** Rolle, Anschlag, Sabotage und Joker sieht man nur nach langem Drücken.

## Joker des Maulwurfs (je einmal pro Runde)

Augen zu (8 s), Einfrieren (10 s), eine Aufgabe sperren (45 s), Funkstille (25 s ohne Meldung) und eine
erledigte Aufgabe zurücksetzen.

## So wird gespielt

1. Zuerst beitritt = Host. Der Host fügt die Räume hinzu (oder läuft sie ab), setzt den Treffpunkt 🚩 und unter „Aufgaben setzen“ die Aufgaben auf die Karte.
2. Spiel starten. Aufgaben: hingehen, „Öffnen“, Mini-Spiel lösen.
3. Der Maulwurf tippt jemandem auf die Schulter und wählt den Namen aus. Die Person bleibt stumm dort.
4. Wer sie findet, tippt „Jemanden gefunden“. Oder jeder ruft einmal pro Runde eine Versammlung.
5. Reden, abstimmen.
6. Stromausfall: Jemand muss rechtzeitig in den angezeigten Raum und „Reparieren“ tippen.

Die Bewohner gewinnen mit allen Aufgaben oder wenn der Maulwurf rausgewählt ist. Der Maulwurf gewinnt,
wenn die Bewohner nicht mehr in der Mehrheit sind oder ein Stromausfall nicht behoben wird.

Auf der Karte siehst du nur deinen eigenen Punkt; andere zeigt allein die Lagekarte, ohne Namen.

Der Grundriss wird auf dem Host-Handy gemerkt. Ein Neustart des Servers beendet die laufende Runde.
Verlassene Spiele räumt der Server nach 5 Minuten auf.
