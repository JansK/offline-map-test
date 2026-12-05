# Offline map test

A one-page test of offline maps for a personal trip planner: MapLibre GL + OpenFreeMap (OpenStreetMap data).
Save a region (Kyoto preset, or any view), then go offline and the map still draws.
Tiles are stored in IndexedDB; a service worker keeps the app shell, fonts and icons.

The real app lives in [`app/`](app/README.md). The files at the top level are the offline map test, served by GitHub Pages.
