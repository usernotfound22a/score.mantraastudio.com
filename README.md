# Cricket Live Score + YouTube Live Stream Overlay System

A complete, self-hosted cricket scoring engine and OBS browser-source overlay suite inspired by CricHeroes. It runs on Node.js + Express + Socket.IO + SQLite, needs no paid services, and starts with one command.

## What is included

- Mobile-first scorer panel with ball-by-ball buttons, extras, wickets, free hits, undo, bowler changes, innings breaks, and Super Over.
- Automatic score engine: strike rotation, overs, run rates, target, projected score, win probability, partnerships, fall of wickets, extras, player and bowler figures.
- Ten transparent OBS overlay pages driven by Socket.IO (sub-200 ms updates, auto-reconnect, no refresh).
- Player database with career statistics, leaderboards, teams, series, points table and NRR.
- Automatic match reports: result, scorecard, top performers, turning point, over-by-over graph, wagon wheel, partnership chart, Man of the Match, PDF, shareable SVG and YouTube description with timestamps.
- Optional integrations: external live score API, OBS WebSocket scene switching, YouTube Live title updates.
- English / Hindi / Nepali UI, dark/light dashboard, admin and scorer roles, JSON/CSV backup, documented REST API.

## Architecture

```
Browser (scorer / admin / overlays)
        |  REST (JSON)          |  Socket.IO rooms: match:<id>, overlays
        v                       v
Express API  ----------------> SQLite (better-sqlite3, WAL)
        |                       ^
        |                       | every ball committed as a transaction
        +--> Scoring engine (state machine + rebuild-on-undo)
        +--> Live stats / Career stats / Points / Report generator
        +--> Optional: CricAPI connector, OBS WebSocket, YouTube API
```

Every delivery is written to the `balls` table in the same transaction that updates the innings state. On refresh or crash the UI re-requests `/api/matches/:id/state`; nothing is kept only in memory. Undo marks the last ball as undone and deterministically rebuilds the innings from the remaining ball log.

## Folder structure

```
cricket-live-overlay/
├── Dockerfile
├── .env.example
├── package.json
├── README.md
├── server/
│   ├── index.js                 # Express bootstrap, static pages, graceful shutdown
│   ├── config.js                # Environment configuration
│   ├── db/
│   │   ├── database.js          # SQLite connection, schema, migrations, helpers
│   │   ├── schema.sql           # Idempotent tables and indexes
│   │   └── seed.js              # Teams, squads, users and demo matches
│   ├── engine/
│   │   ├── rules.js             # Cricket rules and numeric helpers
│   │   ├── scoring.js           # Match lifecycle + ball state machine + undo
│   │   ├── live.js              # Live score, CRR/RRR, probability, scorecard
│   │   ├── career.js            # Career stats, profiles, leaderboards
│   │   ├── points.js            # MVP points formula
│   │   └── report.js            # Report, PDF, share SVG, YouTube text
│   ├── integrations/
│   │   ├── index.js             # Broadcasts scores/events/theme/control
│   │   ├── cricapi.js           # Optional external score polling
│   │   ├── obs.js               # Optional OBS WebSocket scene switching
│   │   └── youtube.js           # Optional YouTube Live title updates
│   ├── realtime/socket.js       # Socket.IO rooms and subscriptions
│   ├── routes/api.js            # All REST endpoints
│   └── utils/
│       ├── auth.js              # HMAC tokens, bcrypt password checks, roles
│       ├── export.js            # JSON/CSV backup helpers
│       ├── backup-cli.js        # npm run backup
│       └── logger.js
├── public/
│   ├── index.html               # Landing page / status / overlay URL list
│   ├── api-docs.html            # REST + Socket API documentation
│   ├── css/app.css              # Tailwind-friendly custom styles and animations
│   ├── js/common.js             # API, socket, theme, i18n helpers
│   ├── js/overlays.js           # Shared overlay render helpers
│   ├── scorer/                  # Mobile scorer panel
│   ├── admin/                   # Admin dashboard
│   ├── overlay/                 # scorebar, batsman, lastballs, boundary,
│   │                            # summary, target, toss, result, player
│   └── assets/                  # Local SVG logos / player placeholder
├── tests/
│   └── scoring.test.js          # Automated engine tests (node:test)
└── data/                        # Created on first run: cricket.db (gitignored)
```

## Quick start

Requirements: Node.js 20+ (Node 22 recommended), npm.

```bash
npm install
npm start
```

Open <http://localhost:3000>. The first run creates `data/cricket.db`, seeds two teams with 13 players each, two users, a sample series, one completed demo match and one ready-to-score match.

Default logins (change them in `.env` before exposing the server):

| Role | Username | Password |
| --- | --- | --- |
| Admin | `admin` | `admin123` |
| Scorer | `scorer` | `scorer123` |

Copy `.env.example` to `.env` to override ports, passwords, database path and integrations:

```bash
cp .env.example .env       # Windows: copy .env.example .env
```

Sample data:

| Match id | Description |
| --- | --- |
| `demo_completed` | Finished 20-over match with full scorecard, result, MOTM and report |
| `demo_setup` | Ready to start from the scorer panel |

## Use the scorer from a phone on the same Wi-Fi

1. Find the computer's LAN IP, e.g. `192.168.1.20` (`ipconfig` on Windows, `hostname -I` on Linux/macOS).
2. Start the server with `HOST=0.0.0.0` (default) and allow port 3000 through the firewall.
3. On the phone open `http://192.168.1.20:3000/scorer`.
4. Log in as `scorer` / `scorer123`. The token is kept in the phone's browser storage.
5. Every ball is posted immediately. If the Wi-Fi drops, balls are queued locally and replayed in order when the connection returns.
6. For HTTPS/public use, put the app behind a reverse proxy with TLS. Never expose the default passwords publicly.

## OBS Browser Source setup

In OBS: **Sources → + → Browser**, then for each overlay:

- URL: `http://localhost:3000/overlay/<name>?match=demo_completed` (use the server IP if OBS runs on another machine).
- Width: `1920`, Height: `1080`.
- Check **Transparent background**.
- Custom CSS (optional, ensures a clean canvas):

```css
html, body { background: transparent !important; margin: 0; overflow: hidden; }
```

- Uncheck **Shutdown source when not visible** for the boundary popup so queued events are not lost.
- Set browser source hardware acceleration as preferred.

Overlay URLs:

| Path | Purpose |
| --- | --- |
| `/overlay/scorebar` | Bottom TV-style score bar |
| `/overlay/batsman` | Striker, non-striker and bowler card |
| `/overlay/lastballs` | This-over ball-by-ball dots |
| `/overlay/boundary` | Animated FOUR / SIX / WICKET / milestone popup |
| `/overlay/player?id=<playerId>` | Player profile card (also `/overlay/player/:id`) |
| `/overlay/summary` | Full scorecard |
| `/overlay/target` | Chase bar with RRR and win probability |
| `/overlay/toss` | Toss and both playing XIs |
| `/overlay/result` | Result and Man of the Match |

Test the popup without scoring: `http://localhost:3000/overlay/boundary?preview=six` (also `four`, `wicket`, `milestone`).

Overlays subscribe to Socket.IO rooms `overlays` and `match:<id>`. Events:

```js
score:update      // full live state
overlay:event     // { events: [{ type, label, playerId, overLabel }] }
theme:update      // theme object
overlay:control   // { visible, overlay } to hide/show from the admin dashboard
scene:change      // match status changed
external:score    // external API score, when enabled
```

Overlays are public read-only; scoring and admin APIs require a token.

## Going live on YouTube

1. Start the stream in YouTube Studio and copy the video id.
2. Generate a Google OAuth client (web application) in Google Cloud, add your redirect URI, and obtain a refresh token for a Google account with permission to manage the video.
3. In `.env` set `AUTO_UPDATE_YOUTUBE=true`, `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN` and `YOUTUBE_VIDEO_ID`.
4. Restart the server. While the match is live, the title updates at most once every 20 seconds to e.g. `MT 145/4 (15.2) - KK | Live Cricket Score`.
5. Use `GET /api/matches/:id/report/youtube` for a ready-to-paste description with timestamps for every boundary, wicket and milestone.
6. In OBS use the same overlay URLs as browser sources; add a webcam/camera source for the live feed and arrange the scorebar at the bottom.

## Optional integrations (.env)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT`, `HOST` | `3000`, `0.0.0.0` | HTTP listener |
| `APP_URL` | `http://localhost:3000` | Base URL used in generated YouTube text |
| `DB_PATH` | `./data/cricket.db` | SQLite file |
| `AUTH_ENABLED` | `true` | Enable token login |
| `SESSION_SECRET` | dev value | HMAC signing secret; change it |
| `ADMIN_PASSWORD`, `SCORER_PASSWORD` | `admin123`, `scorer123` | Seeded passwords (applied on seed) |
| `PUBLIC_SCORER` | `false` | Allow unauthenticated scorer page on a trusted LAN |
| `AUTO_SYNC_CRICKET_API`, `CRICAPI_KEY`, `CRICAPI_MATCH_ID`, `SYNC_INTERVAL_MS` | off | Poll CricAPI/RapidAPI and broadcast `external:score`; manual scoring still works |
| `AUTO_SWITCH_SCENES`, `OBS_WS_URL`, `OBS_WS_PASSWORD`, `OBS_SCENE_*` | off | Switch OBS scenes on setup/live/break/result |
| `AUTO_UPDATE_YOUTUBE`, `YOUTUBE_*` | off | Live title updates |
| `DEFAULT_LANGUAGE` | `en` | `en`, `hi` or `ne` |
| `INNINGS_BREAK_SECONDS` | `0` | Auto-start the second innings after N seconds (`0` = manual button) |

Theme (colors, font, team logos, sponsor) is stored in the database and editable in `/admin`. Changes broadcast `theme:update` immediately.

## Scoring behavior

- Legal balls: 0/1/2/3/4/6; wides and no-balls do not count as legal balls.
- No-ball adds a penalty run and makes the next delivery a free hit; only a run-out is allowed on a free hit.
- Odd runs (including byes and leg-byes) rotate strike; the ends swap after every completed over.
- Wickets support bowled, caught, lbw, run out (either batter), stumped, hit wicket, hit the ball twice and handled the ball. Caught, run out and stumped require a fielder; every wicket requires the incoming batter.
- At 10 wickets or the over limit the innings closes, the target is `first innings runs + 1`, and the second innings is created. A tie offers a Super Over (6 legal balls / 2 wickets per side).
- Targets are DLS-free: plain target plus an optional manual revise via `POST /api/matches/:id/revise-target`.
- Win probability is a documented logistic heuristic comparing actual runs to a linear "par" score; it is informative, not an official DLS value.

## Reports, exports and leaderboards

- `GET /api/matches/:id/report` – full JSON report.
- `GET /api/matches/:id/report/pdf` – PDF download.
- `GET /api/matches/:id/report/share.svg` – 1200×630 share image (open it in a browser and save as PNG).
- `GET /api/matches/:id/report/youtube` – title, description and timestamps.
- `GET /api/export/json` and `GET /api/export/csv?table=balls` – admin backups; `npm run backup` writes timestamped files to `exports/`.
- `GET /api/leaderboard/batsmen|bowlers|mvp` and `/api/players/:id/profile`.
- `POST /api/points/:seriesId/recalculate` – points table and NRR from completed matches.

MVP points formula: runs ×1, fours ×2, sixes ×4, 50/100 bonuses (20/35), strike-rate bonus above 100, wickets ×18, four/five-wicket and economy bonuses, catches ×6, run-outs ×10, stumpings ×8.

## REST API

Full documentation with curl examples is served at <http://localhost:3000/api-docs.html>. Quick examples:

```bash
# Login
curl -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"scorer","password":"scorer123"}'

# Get live score (public)
curl http://localhost:3000/api/matches/demo_completed/state

# Record a ball (token from login)
curl -X POST http://localhost:3000/api/matches/demo_setup/ball \
  -H 'Content-Type: application/json' -H 'Authorization: Bearer <TOKEN>' \
  -d '{"bowlerId":"p_k08","runs":4}'

# Undo
curl -X POST http://localhost:3000/api/matches/demo_setup/undo \
  -H 'Authorization: Bearer <TOKEN>'
```

## Docker

```bash
docker build -t cricket-overlay .
docker run -p 3000:3000 -v cricket-data:/app/data \
  -e SESSION_SECRET=change-me -e ADMIN_PASSWORD=admin123 cricket-overlay
```

The container includes a health check and stores the SQLite file in `/app/data`.

## Testing checklist

Automated:

1. `npm test` — engine tests cover strike rotation, wides/no-balls, free hit, run-out on free hit, over completion, undo rebuild, report/PDF, career stats and token verification.

Manual end-to-end:

1. Start with a clean DB (`rm -rf data` / delete the `data` folder) and `npm start`; confirm both demo matches and 26 seeded players exist.
2. Open `/`, verify the current match score renders and all nine overlay links copy correctly.
3. Log into `/scorer` as `scorer`; select `demo_setup`, press **Start**, choose openers and first bowler.
4. Score a `4`, a wide with 1 extra run, and a no-ball; verify the score, legal-ball count and free-hit badge. Try a bowled wicket on a free hit — it must be rejected. Then record a run-out.
5. Complete an over; verify the bowler prompt appears, strike swapped, and the last-balls dots update in `/overlay/lastballs`.
6. Press **Undo**; verify score, striker, bowler and ball dots return to the previous state.
7. Refresh `/scorer` mid-innings; verify the state is restored from the database.
8. Simulate offline: stop the server, score three balls, restart it; verify the queued balls replay automatically without duplicates.
9. Add `/overlay/scorebar` as an OBS browser source (1920×1080, transparent); score a boundary and verify the popup in `/overlay/boundary` fires within ~200 ms.
10. Use `/admin` to change the theme colors and sponsor text; verify every open overlay updates without refresh.
11. Switch language to Hindi and Nepali; verify translated labels appear after a page reload.
12. Finish the match; verify `/overlay/result` shows the result and MOTM, and `/overlay/summary` shows both scorecards.
13. Download the PDF and share SVG; confirm the YouTube description includes timestamps for wickets and boundaries.
14. Recalculate the demo series points table; verify NRR and points.
15. If OBS WebSocket is enabled, confirm scene changes at start, innings break and result.

## Troubleshooting

- **Overlay shows "Connecting..."** — confirm the server is reachable from the OBS machine and use its LAN IP instead of `localhost`.
- **401 on scorer actions** — log in again; tokens expire after 7 days. Ensure `AUTH_ENABLED` matches the UI expectation.
- **Database locked** — only one server process should use a given `DB_PATH`; stop duplicate instances.
- **No YouTube updates** — check OAuth scopes, refresh token and that the video id belongs to the authenticated account; server logs warn on every failure without interrupting scoring.
- **Different match on overlays** — append the same `?match=<id>` to every browser source or set the match once on the landing page (stored in `localStorage`).

## License

MIT. Use it freely for your local streams and tournaments.
