# Brain Upgrade

A daily timetable and progress tracker for one person. It holds the 17-block schedule, ticks off activities, keeps a calendar of past days, runs a focus timer and gives you five short brain exercises.

There is no sign-up. On first run the app asks for your name and saves it in the local SQLite file. That name is cached in the browser too.

## Run it

You need Node 22 or newer. `better-sqlite3` needs it for the prebuilt SQLite binary.

```bash
cp .env.example .env
npm install
npm run dev
```

Open <http://127.0.0.1:3000>.

For a production start:

```bash
npm start
```

## What is where

- `server/` — Express, SQLite, routes, validation and business rules.
- `public/` — vanilla HTML, CSS and ES modules. No framework and no build step.
- `tests/` — API tests using Vitest and Supertest.
- `data/brain-upgrade.sqlite` — the database file, created on first start.

The frontend keeps today's tasks, ticks, goals, notes, training and settings in `localStorage`. If the server is away, those writes wait in a small queue and replay when it answers again. Older calendar and stats pages show an offline notice.

Dates are sent by the browser as local `YYYY-MM-DD` strings. The server does not turn a UTC timestamp into a calendar day.

## Scripts

```bash
npm run dev        # start with file watching
npm start          # start once
npm test           # API tests
npm run check:copy # scan user-facing copy for banned phrases
```

## Tests

```bash
npm test
```

The suite covers first boot, name saving, idempotent ticks, streaks across a month boundary, February 2024, deleted tasks keeping past totals, malformed imports and validation errors.

## Environment

| Name | Default | Use |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address |
| `APP_ORIGIN` | `http://127.0.0.1:3000` | Allowed browser origin |
| `DB_PATH` | `./data/brain-upgrade.sqlite` | SQLite file path |
| `NODE_ENV` | `development` | Set to `production` when deployed |

The app binds to localhost by default. If you put it on a public address, add an auth proxy or real accounts first. Right now anyone who can reach the port can change the data.

## Deploy

### Small VPS

Install Node 22, clone the project, then:

```bash
cp .env.example .env
npm install
npm start
```

Set `HOST=0.0.0.0`, set `APP_ORIGIN` to your real URL, and put Caddy or nginx in front with HTTPS. A systemd service is enough to keep it running.

### Fly.io or Render

Use a persistent volume for `/data` and point `DB_PATH` at a file on that volume. Without a volume, SQLite reverts on restart. Set `NODE_ENV=production`, `HOST=0.0.0.0` and `APP_ORIGIN` to the public URL.

## Backup

The SQLite file is the whole app. While the server is stopped, copy it somewhere safe:

```bash
cp data/brain-upgrade.sqlite backup/brain-upgrade-$(date +%F).sqlite
```

You can also back it up while the server is running:

```bash
sqlite3 data/brain-upgrade.sqlite ".backup 'backup/brain-upgrade.sqlite'"
```

For a portable JSON backup, use **Settings → Export JSON**. **Choose backup** restores it. The import replaces current data, so export first.

## Notes on the design

- Bento panels use CSS Grid and radial-gradient masks for the concave notches.
- The headline connector lines are measured from the real letters and redrawn on resize and font load.
- All 17 activity illustrations and the hero figure are original inline SVG.
- Motion is small and stops under `prefers-reduced-motion`.
- Fonts are vendored in `public/assets/fonts/` with their licences. No CDN is used.
"# Brain_Rot" 
"# Brain_Rot" 
"# Brain_Rot" 
