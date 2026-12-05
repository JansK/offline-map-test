# Trip planner

A personal Wanderlog-style trip planner with an MCP server, so Claude can read and edit trips.

- **App:** React + MapLibre (OpenFreeMap tiles, OpenStreetMap data), served by a Cloudflare Worker.
- **Data:** Cloudflare D1. Tables are created on first request.
- **Claude connector:** `https://<your-worker>/mcp`, with OAuth sign-in (your password, then an Allow screen).
- **Place search:** Photon (OpenStreetMap). **Travel times:** OSRM at routing.openstreetmap.de, with a straight-line estimate as fallback.

## MCP tools
`list_trips`, `get_trip`, `create_trip`, `update_trip`, `add_day`, `set_day_title`, `add_list`,
`search_places`, `add_place`, `update_place`, `move_place`, `remove_place`.

## Deploy (Cloudflare Workers Builds)
1. Cloudflare dashboard → Workers & Pages → Create → Import a repository → this repo.
2. Root directory: `app`. Build command: `npm run build`. Deploy command: `npx wrangler deploy`.
   The D1 database and KV namespace are created automatically on the first deploy.
3. After it deploys: the Worker's Settings → Variables and Secrets → add a **Secret** named `OWNER_PASSWORD`.
4. Open the `*.workers.dev` address and sign in with that password.
5. In Claude, add a custom connector with the address `https://<your-worker>.workers.dev/mcp`.

## Local development
```sh
cd app
npm install
echo 'OWNER_PASSWORD=dev-password' > .dev.vars
npm run dev        # or: npm run build && npx vite preview
npm run typecheck
```
