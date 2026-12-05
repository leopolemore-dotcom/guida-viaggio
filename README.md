# Guida di viaggio (PWA cifrata)

Sito statico da usare sul telefono durante un viaggio: programma del giorno, meteo, mappa dei luoghi, eventi e informazioni pratiche. Funziona offline dopo la prima apertura e si installa sulla schermata Home.

I contenuti del viaggio **non sono in questo repository**: la pagina pubblicata in `docs/` è cifrata con [StatiCrypt](https://github.com/robinmoisson/staticrypt) (AES-256, PBKDF2) e si apre solo con la password del gruppo.

- `src/` — codice dell'app (HTML, CSS, JS), senza dati
- `public/` — service worker, manifest e icone
- `strumenti/build.mjs` — unisce codice e dati, cifra e scrive `docs/`
- `docs/` — sito pubblicato con GitHub Pages

Servizi usati senza chiave: Open-Meteo (meteo), open.er-api.com (cambio), OpenStreetMap + Leaflet (mappa).
