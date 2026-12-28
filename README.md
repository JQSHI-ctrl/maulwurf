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

## So wird gespielt

1. Wer zuerst beitritt, ist Host. Er zeichnet die Räume (gleicher Name = ein Raum) und setzt Aufgaben auf die Karte. Der Treffpunkt 🚩 ist freiwillig.
2. Spiel starten. Alle checken per Knopf in dem Raum ein, in dem sie gerade sind („Unterwegs“ für den Weg). Aufgaben lassen sich nur im eingecheckten Raum öffnen.
3. Jeder hat oben links groß seinen 2-stelligen Code. „Code eingeben“ sieht bei allen gleich aus: Der Maulwurf
   schaltet damit aus, der Sanitäter schützt, jeder meldet damit eine Leiche.
4. Das Handy des Opfers zeigt „LEICHE“ samt Code. Außerdem kann jeder einmal pro Runde eine Versammlung rufen.
5. Meeting: Wer ist gestorben, wo war ich zuletzt, reden, abstimmen. Danach sind Tote Geister.

Die Bewohner gewinnen mit allen Aufgaben oder wenn der Maulwurf rausgewählt ist. Der Maulwurf gewinnt,
wenn die Bewohner nicht mehr in der Mehrheit sind oder eine Alarm-Sabotage nicht repariert wird.

## Aufgaben nach Kategorie

- **Überwachung:** Cams (wer in dem Raum gerade beobachtet wird, sieht eine Warnung; ein Kill ist live zu sehen), Herzmonitor, Lagekarte (Anzahl je Raum).
- **Zeitaufgabe:** Lauf-Aufgabe: in Raum A starten, vor Ablauf in Raum B einchecken. Braucht mindestens 2 Räume.
- **Technik, Haushalt, Köpfchen:** die Mini-Spiele. „Überraschung“ wechselt jedes Mal.

Der Maulwurf bekommt eigene Fake-Aufgaben, die nicht zum Fortschritt zählen.

## Spezialrollen (zufällig verteilt)

- **Detektiv:** bekommt beim Melden einer Leiche als Einziger Hinweise (Todeszeit, Raum, Sabotage).
- **Sanitäter:** einmal pro Runde Schild per Code. Der Kill schlägt fehl, die Abklingzeit beginnt neu.
- **Köder:** 10 s nach seinem Tod geht für alle der Alarm los, mit seinem letzten Raum.

## Sabotage und Joker

Blackout (15 s kein Raum-Überblick für die Bewohner, nur Melden per Code), Alarm-Sabotage (muss repariert werden),
dazu einmalige Joker: Augen zu, Einfrieren, Sperren, Funkstille, Zurücksetzen.

## Host-Werkzeuge

Pause (alle Uhren stehen, weiter mit 10 s Countdown), Runde beenden, Spieler entfernen (⚙️).

## Testen

- **Testmodus (allein):** in der Lobby „🧪 Testmodus“. Ein Übungsraum mit allen Aufgaben; über den 🧪-Knopf
  wechselst du die Rolle, löst Blackout, Meeting, Leiche oder Beobachtung aus und siehst die Codes der Bots.
- **Mit Bots:** in der Lobby Bots hinzufügen und normal starten.
- **Regeln prüfen:** `npm test`

## Hinweise

- Neu laden oder kurz offline ist kein Problem: Die Sitzung wird gemerkt. Mit demselben Namen kommt man auch zurück.
- Vibrieren geht auf Android, iPhones unterstützen es im Browser nicht.
- Der Grundriss wird auf dem Host-Handy gemerkt. Ein Neustart des Servers beendet die laufende Runde.
