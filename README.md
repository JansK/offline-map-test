# Offline map test

A one-page test of offline maps for a personal trip planner: MapLibre GL + OpenFreeMap (OpenStreetMap data).
Save a region (Kyoto preset, or any view), then go offline and the map still draws.
Tiles are stored in IndexedDB; a service worker keeps the app shell, fonts and icons.
