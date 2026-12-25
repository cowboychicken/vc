# VC_13 architecture

How the game is built, why, and where the sharp edges are. For commands and the short list of rules to follow when changing things, start with [AGENTS.md](../AGENTS.md). For the card rules themselves, see [VC_Game_Rules.md](./VC_Game_Rules.md).

## 1. The big picture

```
 browser (React)                                   Node server (for online rooms)
 ───────────────                                   ────────────────────────────
 App ─► LandingPage ─► OnlineApp                   app.ts  HTTP routes + long poll
                           │                        rooms.ts RoomManager (all the logic)
                           ├─ useRoom                   │  uses ▼
                           ├─ presenter             ┌──────────────────────────┐
                           └─ net/client ─────────► │ src/engine  (pure rules) │
                                fetch / long poll   │ src/bots    (pure bots)  │
                                                    └──────────────────────────┘
 LocalGame (retained in source, not exposed by App) ─► GameScreen
```

- **One engine, two homes.** `src/engine` and `src/bots` are plain TypeScript with no DOM and no Node APIs. The retained local-game module runs them in the browser; online rooms run the same code on the server, which acts as the referee. The public app currently exposes multiplayer only.
- **One screen, two sources.** `GameScreen` only knows how to draw a `PlayerView` for "my seat" and report a `Move`. `OnlineApp` feeds it from the network; the unmounted `LocalGame` module feeds it from a local reducer.
- **Nothing is stored server-side for rooms; Daily Deals persist to JSON.** Rooms live in memory and disappear when everyone leaves (or the server restarts). Daily Deal attempts, Regular Bot challenger runs, and player profiles are saved in `data/daily.json` (`DAILY_FILE`). The browser stores a name, colour, persistent `playerToken` (`vc13.playerToken` / `vc13_token` cookie), settings and seat tokens in `localStorage`.

## 2. The engine (`src/engine`)

| File | Responsibility |
| --- | --- |
| `cards.ts` | Card ids (0 to 51; strength = `rank * 4 + suit`), `makeRng` (mulberry32), seeded Fisher–Yates shuffle, dealing. |
| `combos.ts` | `classify(cards)` into single, pair, triple, run, four of a kind or pair run; `beats(prev, next, rules)`. |
| `rules.ts` | Miền Nam specifics: bomb power, which bombs chop which 2s, instant wins, the 3♠ opening, and `RuleOptions` (house rules). |
| `legal.ts` | `allCombos(hand)` and `legalPlays(hand, table, opening)`. |
| `game.ts` | `GameState`, `newGame`, `applyMove`, `legalMoves`, `viewFor`, `PlayerView` helpers (`legalMovesForView`, `canPass`, `explainIllegalPlay`). |
| `dealCode.ts` | `encodeDeal` / `decodeDeal`. |

Key properties:

- **Deterministic and immutable.** `applyMove(state, move)` returns a new state. The only randomness is the shuffle, from a 32-bit seed. The same seed and leader always produce the same deal.
- **`GameState` is private, `PlayerView` is public.** `viewFor(state, seat)` returns your hand, everyone's *card counts*, the table, pass flags and history. Other hands are revealed only once the game is over. Bots, the UI and the wire protocol only ever see a `PlayerView`.
- **House rule.** `RuleOptions.bombsBeatAnything` (default `false` in the engine; the UI defaults it on). When on, a bomb beats any play, and a bomb beats a bomb only by ending in a higher card. The flag lives on the game state, so it can change between games and replays.
- **Deal code.** `XXXX-XXXX`: a 32-bit seed and a leader (0 = nobody, so the 3♠ holder opens; 1–4 = seat 0–3), packed into 7 Crockford base-32 digits plus a check digit with odd weights, so any single-character typo is rejected. House rules are not part of it. Decoding is forgiving (case, dashes, `O`→`0`, `I`/`L`→`1`).

## 3. Bots (`src/bots`)

- A `Bot` is `{ name, choose(view, legalMoves, rng) }`. It gets only its own `PlayerView`, so it cannot cheat.
- `randomBot` (level **easy**) picks any legal move. `heuristicBot` (level **normal**) goes out if it can; otherwise it plays the cheapest candidate by a cost that prefers low cards and longer combinations, avoids breaking pairs, triples and quads, and saves 2s and bombs (though it will chop a 2). When following, it passes if even its best play is too expensive. When an opponent is down to 2 cards or fewer it turns "desperate" and spends 2s and bombs freely; against a single last card it answers with its highest single and avoids leading singles. It knows nothing the `PlayerView` doesn't show.
- `botMove(game, bot, rng)` adapts a `Bot` to a full `GameState`, and `playOut` simulates whole games (used by tests and for future bot evaluation).
- **Adding a smarter or trained bot:** implement `Bot`, add it to `BOT_BY_LEVEL` and `BOT_LEVELS` in `levels.ts`, and widen `BotLevel` and `parseBotLevel` (`src/net/protocol.ts`). The UI rows (`BotLevelRow`) read the same list. A learned policy would need the same inputs a human has: the `PlayerView`, including `history`.

## 4. The UI (`src/ui`)

```
App ─┬─ LandingPage
     └─ OnlineApp ───────────────┐
          └ useRoom              ├──► GameScreen ─ Board (Opponent, Felt, GameOver), CardFace
             └ presenter ───────┘          ▲
                                            └─ PlayersContext (who sits where, names, colours, away)
```

- **`GameScreen`** owns the local interaction only: selected cards, hint, status line, and "click anywhere else clears the selection". A blue "YOUR TURN" indicator briefly enlarges once when the player can act, or remains still with reduced motion. It receives `view`, `turnShown`, callbacks and a `gameOverActions` node, so the two modes differ only in what they pass.
- **Presentation.** `dealPresentation.ts` reveals one card at a time around the viewer's seat (30 ms per card), then shows a 650 ms opening message. A normal winning play remains visible for 750 ms before the end screen. Reduced motion skips the animated deal and winning-play delay, but retains the opening message.
- **Record and history.** Online, `online/RoomStats.tsx` opens a room-lifetime participant leaderboard from the header record. The retained local-game module tracks a local session record. `Board.tsx` renders up to five recent moves as player names and cards (including suits), or a pass; `game-presentation.css` reveals extra rows only when the table has room.
- **Identity UI.** `profile.ts` gives a first-time visitor a random funny name (`FUNNY_NAMES`) and colour, saved in `vc13.profile`, so creating or joining a room never asks for anything. In an online room, your own seat row in `SeatList` (`Table` tab) lets you edit your name inline (auto-saved on blur, Enter, or dialog close) and pick your colour directly. `ProfileEditor` provides the same auto-saving fields in the Landing `Settings` dialog and the `Daily` tab. The room code shows in the middle of the header (`GameScreen`'s `headerCenter`) and at the top of the `Table` menu tab alongside an invite-link copy control.
- **Copying codes.** Every shown deal code or room code is a `CopyCode` (`CopyCode.tsx`): tap or click to copy it, with a short "copied" message from the single `ToastHost` mounted in `App`. Room links use `?room=CODE`, and the `Table` tab includes a `Copy invite link` action.
- **Rules.** The Rules button in the header opens `RulesDialog` (`Rules.tsx`) over the online game; tapping outside it, Escape or × closes it. The gear opens the menu. The rules are not a menu tab.
- **End screen.** `GameOver` (`Board.tsx`) lists the winner and each opponent in seat order: the winner's row shows their last play (`winningPlay` in `engine/game.ts`, or the dealt hand after an instant win) with a muted "(winning hand)" note, and each opponent's row shows what they still held (your own losing hand is omitted because it remains visible at the bottom). Online, the next game starts automatically 25 seconds after the game ends, or sooner if the host starts it; the final 10 seconds are counted down. Deals cannot be replayed. Back to menu leaves the room.
- **Cards and sorting.** Table cards match the player's card size and show their combination label; long combinations scroll horizontally on narrow screens. Each opponent shows a card count and current-round status. Opponent names in the game message use the logo font for quick recognition. Beside the message, Sort cycles through rank ascending, rank descending and suit; the player's card count appears below the hand. The sort choice is saved on this device and does not change game state.
- **`PlayersContext`** (`players.tsx`) says who is at each seat. `relSeat`/`seatAt` rotate the table so *you* are always at the bottom (left, top and right follow clockwise). Single player uses `LOCAL_PLAYERS`; online builds it from the room with `playersFromRoom`.
- **`turnShown`** exists so a bot's seat lights up *before* its card lands. `LocalGame` does this with a two-step timer. Online, the presenter drives it (section 6).
- **Landing page.** `LandingPage.tsx` groups multiplayer Quick Play (with live public-table summary) and friend play (creating a private room or joining by code) above an unboxed Daily Deal strip and readable game/rules text. Its topbar includes `Rules` and `Profile & settings` dialogs. Quick Play joins an open public room with a present human and bot seat (filling fuller tables first), or creates and starts a public room if none qualifies. `index.html` provides crawlable fallback text, title/description, social metadata and JSON-LD, while `public/robots.txt` and `public/sitemap.xml` serve crawlers.
- **`Menu.tsx`** is a generic tabbed dialog (or single-title dialog when one tab is passed) plus reusable rows (`PublicTableRow`, `BombRow`, `BotLevelRow`, `PersonalRows`). In online play, the menu uses `Table | Settings` tabs; only the host can change room visibility, rules, or bot level, while personal settings remain available to each player. `LocalGame` and `OnlineApp` assemble their own tabs, but only `OnlineApp` is reachable from `App`.
- **Settings and storage** (`settings.ts`, `profile.ts`, `online/seats.ts`) are small wrappers around `localStorage`, each tolerant of storage being blocked or corrupt. Keys: `vc13.settings` (speed, hints, hand sort, move log, dark mode and the unused local-game options), `vc13.profile`, `vc13.rooms`.
- **URLs** (`url.ts`): the public app reads `?room=ABC234` to open an online room. Deal-code parsing remains for the local-game module, which is not linked from the public app flow.
- **Dark mode.** `Settings.darkMode` (default off) is applied by `App` as a `theme-dark` class on its wrapper, plus the `theme-color` meta tag. The Settings tab row and the three-quick-tap logo egg both write the same saved setting, so the choice survives reloads. The logo smile appears after three seconds of hover/focus.
- **Turn clock.** `online/TurnClock.tsx` shows `· Ns` next to the status line while it is my turn, and only for the last 10 seconds. `OnlineApp` fixes the deadline (`turnEndsAt`) when each response arrives, because the clock itself mounts only after playback has caught up and would otherwise run late by that long. It also shows a toast when a strike is added (`StrikeNotice`). Both only read `RoomInfo`; the server decides when time is up.
- **Responsive layout:** `styles.css` and `game-presentation.css`, with a phone layout under 700 px (a square table with the top opponent just above it).

## 5. Online play: the model

The server is a **relay and referee**, not a push service. The idea that makes it simple: with at most four people, each client just *asks* for news.

- A room keeps an append-only list of **frames**. A frame is "the game after this step" (a deal or a move). Stored frames hold a full `GameState`; what goes on the wire is `viewFor(state, seat)` for the asking seat.
- Each client remembers the last frame number `since` and the room revision `rev` it has seen, and long-polls `GET /api/rooms/:code/updates?since=N&rev=R&wait=2`. The server answers the moment there is something newer, or after `wait` seconds with "nothing new". Then the client asks again. The two-second maximum also keeps active players present under the five-second disconnect timeout.
- Anything you *do* (move, start, settings, profile) is a `POST` that returns the same shape as a poll, so your own screen updates without waiting for the next poll.
- Frames are retained (the newest 40) and at most 12 are sent per response. A client that fell far behind just jumps to the newest.

### Identity

There are no accounts. Joining returns a random 128-bit **seat token**; the client keeps it in `localStorage` (`vc13.rooms`, six newest rooms) and sends it as `Authorization: Bearer <token>`. The server looks the seat up by token (constant-time compare), so no seat number is ever sent. Present the saved token when joining again and you get your seat back if it is still yours. Quick Play sends the saved room tokens too: it still chooses randomly, but reclaims the seat if the selected room recognizes its token, including in an otherwise full room. A kicked token excludes that room from Quick Play. Leaving or a five-second disconnect gives up the seat but keeps the token locally: returning to the same room on that device joins an available seat with the same participant stats, provided the room still exists. Once left, the token cannot act until it joins again. Tokens are never included in room info or stats. A name and a colour are just display settings. Names are unique among current seats (a clash becomes "Sam 2"), and bot names are always reserved.

### Endpoints

All `/api/rooms*` calls need the header `x-vc13-version: <PROTOCOL_VERSION>` (otherwise `426 outdated`). Errors are `{ error, message }` with codes `bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `outdated`, `rate_limited`, `too_large`, `server_error`.

| Call | Who | Does |
| --- | --- | --- |
| `GET /api/health` | anyone | `{ ok, rooms }`, used by the container healthcheck. |
| `GET /api/rooms` | anyone | Public lobby summary (`{ openTables, playersOnline }`). |
| `POST /api/rooms` | anyone | Create a room (name, colour, optional rules, bot level, and `visibility`: `"public"` or `"private"`). You become the host in seat 0. Rate limited per IP. |
| `POST /api/rooms/quickplay` | anyone | Join an open public room (filling fuller tables first) or reclaim a saved seat, or create and start a public room if none qualifies. Accepts up to six room tokens. Creation is rate limited per IP. |
| `GET /api/rooms/:code` | anyone | Peek: `RoomInfo` without joining (404 if gone). |
| `POST /api/rooms/:code/join` | anyone | Take the lowest bot seat (even mid-game), or reclaim yours with `token`. `409` if full. |
| `GET /api/rooms/:code/updates?since&rev&wait` | member | Long poll. Marks you as present. |
| `POST /api/rooms/:code/move` | member | Play or pass. Validated by the engine. |
| `POST /api/rooms/:code/start` | host | Start the first or next game with a random deal (a body with `dealCode` is rejected with `400`). Only from `lobby` or `over`. (The client creates a room and starts it at once, so there is no lobby screen.) |
| `POST /api/rooms/:code/settings` | host | Rules (only between games), bot level (any time), and room visibility (any time). |
| `POST /api/rooms/:code/profile` | member | Change your name and colour. |
| `POST /api/rooms/:code/kick` | host | Replace another human with a bot and reject that player's saved room token. With no accounts, a player can still return as a new participant. |
| `POST /api/rooms/:code/leave` | member | Give up the seat; a bot takes it over. |

Types, validators, name/colour rules and room-code handling are all in `src/net/protocol.ts`, shared by client and server.

### Room behaviour

- **Phases:** `lobby` (only for an instant between creating a room and the client's first start) → `playing` → `over` → (host starts, or automatically after 25 seconds) `playing` …
- **Seats:** the host starts in seat 0. Empty seats are regular bots named by seat: `Deck Luthor`, `Foldtron` and `Low Key` for seats 1 to 3 (and `Boba Sweat` if seat 0 is ever vacated). A joiner takes the lowest bot seat.
- **Daily Deal:** `DailyStore` (`server/daily.ts`) generates a unique deterministic daily seed (`src/engine/daily.ts`) for each UTC date (tracking used seeds/deal codes in `data/daily.json` so deals don't repeat), runs the three Regular Bots (`Deck Luthor`, `Foldtron`, `Low Key`) once per day from Seat 0 via `simulateDailyChallengers`, and records human attempts against the three Daily Deal Bosses (`Dr. Boom`, `Foldemort`, `Darth Fader`). Only a player's first finished attempt each day counts as official; later runs are recorded as practice retries. `GET /api/daily`, `POST /api/daily/result`, and `POST /api/daily/profile` power the Daily Board and multi-day history.
- **Quickplay:** a public room must have at least one present human and either a bot seat or the player's existing seat (private rooms are excluded). Rooms that rejected a saved token are excluded. Among eligible public rooms, fuller tables are filled first. If none qualifies, the server creates and starts a new public room for the player.
- **Kicking:** only the host can kick another human. Their seat becomes a bot; the old token is denied if it tries to reclaim the seat, but no account-level ban is possible.
- **Player stats:** `RoomManager` tracks each human participant by room token and each bot by its fixed seat, independently of seat changes. A finished game counts once for everyone who occupied a seat during it, including mid-game arrivals and leavers; its win goes to the winning seat's occupant at the end. A bot replacing a player who left counts separately. Renames update the participant's displayed name. Stats persist only in the room's memory and are lost with the room. To bound history, a room admits at most 100 distinct human participants over its lifetime; returning participants do not consume another slot.
- **Who leads:** the first game opens with the 3♠ holder. Later games are led by the previous winner. The deal is always random: online play never loads a deal from a code (`RoomManager.start` takes an optional deal code only so tests can fix a deal; the HTTP layer never passes one).
- **Bots run on the server.** After every human action the server plays all consecutive bot turns (`advanceBots`) and stops at a present human or the end of the game. The client is shown them as separate frames, flagged `bot: true`.
- **Automatic next game.** The server schedules a new deal 25 seconds after each game ends, including instant wins, regardless of the winner or number of humans. The one-second `sweep` starts it if humans remain; a host can still start sooner. The timer belongs to the finished game and is not reset when a player joins. `RoomInfo.nextGameInMs` gives clients the remaining time at response time.
- **Disconnect timeout.** The one-second `sweep` removes a human after 5 s without server contact, replaces their seat with a bot and advances the game. A returning player can rejoin with their saved token if the room and a free seat remain. Network interruptions and suspended tabs can trigger this timeout. The `away` wire field remains for compatibility and is always false.
- **Turn timer and strikes.** When a human becomes the one to move, the server arms a deadline of `turnMs` (25 s) plus `turnGraceMs` (4 s, so the client's playback of earlier moves doesn't eat into the player's time); in a `private` room with only one human seated, the turn clock stays paused until another player joins or the room is made public. `sweep` (every second) checks it. On timeout a bot plays that move (the frame is flagged `bot: true`) and the seat gains a *strike*. At `maxStrikes` (3) the seat becomes a bot, the token is added to `kickedTokens` as `idle` (its saved token gets `403` with its own message), and the host role moves on if needed. If no humans remain, the room is deleted. Strikes live on the seat, so leaving or being replaced resets them, and a move does not clear them. Disconnected seats are removed before turn timeouts are checked. `RoomInfo` carries `turn` (`seat`, `endsInMs`, `limitMs`), `maxStrikes` and each seat's `strikes`.
- **Host handover.** If the host leaves or disconnects, the host role moves to the lowest-numbered remaining human. It does not move back when the old host returns.
- **Expiry.** A room is deleted as soon as its last human leaves or is removed. At most 200 rooms exist at once.

## 6. Showing what happened (the presenter)

The server answers instantly, so a human's move and the following bot moves arrive as one batch. `net/presenter.ts` is a small pure reducer + scheduler that replays a batch so it feels like single player: a bot's seat lights up, then its card lands, then a short gap. Timing is the *viewer's own* bot-speed setting (`BOT_TIMING`), so two players can watch at different speeds.

- First sight of an existing game (joining or reloading) shows the latest frame immediately. Creating a room or having quickplay create a fallback room instead plays its first deal before queued moves, unless the viewer has fallen too far behind.
- A new deal is presented client-side before queued moves; a move by a person shows at once. The server never waits for the animation.
- A winning move is held for 750 ms before a queued next deal, even if the host starts it immediately.
- More than 6 frames waiting (`MAX_ANIMATED` in `presenter.ts`) jumps to the latest; on initial room creation (`animateInitialDeal`), up to 7 frames (the deal plus 6 moves) are animated before jumping.
- Frames are de-duplicated by number, so overlapping responses never replay a move.

`useRoom` (`ui/online/useRoom.ts`) is the glue: it joins or creates once, runs the poll loop, applies responses (monotonic `rev`), feeds the presenter and exposes actions.

Resilience built into the loop:

- Network errors back off 0.5 s → 8 s and show a "Reconnecting…" banner. After a failure the next request uses `wait=0`, so the banner clears as soon as the server answers.
- The poll is cut short and restarted when the tab becomes visible or the browser goes back online.
- `401` means the server forgot the seat: the client tries one join with the saved token to retain participant stats if possible. A kicked player's saved token gets `403` and is cleared, so an intentional retry can join as a new participant. `404` means the room is gone; `426` means the page is out of date. Failures offer *Try again* / *Back to menu*.
- A poll that returns at once with nothing new is slowed to one per second, so a bug can never turn into a tight request loop.
- Leaving is explicit: it stops polling first, then tells the server. The stored token remains so a player who rejoins that room can recover their stats; it no longer authorizes actions until rejoining.

## 7. Server internals (`server/`)

| File | Role |
| --- | --- |
| `rooms.ts` | `RoomManager`: every rule of the room model above. It has no HTTP in it and takes injectable `now`, `randomInt` and `randomToken`, which is why it is tested with a fake clock. |
| `app.ts` | `createApi`: routing, the version check, body limit (4 KB), per-IP create rate limit (20 per 10 min), the long poll (wakes on `subscribe` notifications), error mapping, and a 1 s housekeeping `sweep` (disconnects, host handover, turn timeouts, room expiry). |
| `static.ts` | Serves `dist/` with path-traversal protection and an SPA fallback to `index.html`. |
| `limits.ts` | A sliding-window `RateLimiter`. |
| `index.ts` | Production entry point: reads env, creates the HTTP server, handles `SIGTERM`/`SIGINT` (closes idle connections, cuts long polls after 3 s). |

In `npm run dev`, a Vite plugin (`roomApi` in `vite.config.ts`) loads `server/app.ts` through `ssrLoadModule` and mounts it on the dev server, so there is one port and no proxy. It is created once when Vite starts, so restart Vite after editing `server/`.

Hardening in place: seat tokens are random and compared in constant time; input is validated and size-limited; names are stripped of control, zero-width and bidi characters; colours are ids from a fixed contrast-checked palette; client IPs are only trusted from proxy headers when `TRUST_PROXY=true`; responses are `cache-control: no-store`; the server never serialises a `GameState`.

## 8. Build and deployment

`npm run build` produces `dist/` (the web app, about 82 kB gzipped) and `dist-server/index.js` (one file using only Node built-ins, so it runs without `node_modules`).

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Listen port. |
| `HOST` | `0.0.0.0` | Listen address. |
| `STATIC_DIR` | `dist` | Folder served for the web app. |
| `TRUST_PROXY` | `false` | Read the client address from `cf-connecting-ip` / `x-forwarded-for`. Set `true` only behind your own proxy. |

The `Dockerfile` is a two-stage `node:22-alpine` build that copies only `dist/` and `dist-server/`, runs as the unprivileged `node` user, and has a healthcheck on `/api/health`. `docker-compose.yml` adds Traefik labels (placeholders marked `CHANGE`) for the intended setup: **Cloudflare Tunnel → Traefik (plain HTTP entrypoint) → container**, with Tailscale only for SSH.

Things to remember when hosting:

- Cloudflare closes a quiet request at about 100 s. The long poll is 2 s, below both that and the 5 s disconnect timeout. Keep the server's keep-alive (65 s) above any proxy's idle timeout.
- One process holds all rooms. Don't run several replicas without sticky routing or shared state; for four friends a single container is the right size.
- Restarting the container ends all games (clients see a clear message and can make a new room).
- What was verified: the Docker image builds, runs as `node`, reports healthy, stops in under a second on `SIGTERM`, and rate-limits per forwarded IP. A real Cloudflare Tunnel and Traefik were **not** tested here, so confirm in your environment that long polls pass through (a 2 s request should complete, and `/api/health` should answer through the public hostname).

## 9. Testing

`npm test` runs Vitest with no browser. The layers:

| File | Covers |
| --- | --- |
| `engine.test.ts`, `game.test.ts` | Combinations, chops, instant wins, turn/pass/reset flow, hidden hands, card conservation. |
| `bots.test.ts` | Bots only ever return legal moves; seeded games terminate. |
| `dealCode.test.ts` | Round trips, typo rejection, forgiving input. |
| `dealPresentation.test.ts` | Deal-animation progress, counts around the table, opening messages, and reduced motion. |
| `profile.test.ts` | Default funny-name list uniqueness and cleaning rules. |
| `session.test.ts` | The single-player reducer. |
| `protocol.test.ts` | Names, colours, room codes, validators. |
| `rooms.test.ts` | The whole room model with a fake clock: join, leave, Quick Play matching, host kick, host handover, disconnect removal, turn timer and strikes, settings, start, expiry, hidden hands per seat, long-poll subscriptions. |
| `http.test.ts` | Real HTTP against an ephemeral server: routing, Quick Play and kick endpoints, version check, limits, long-poll wake-up, static serving, `robots.txt` and `sitemap.xml`. |
| `presenter.test.ts` | Frame playback order and timing as pure data. |
| `uiFeedback.test.ts` | Hand sort cycling, card counts, status text, next-game countdown, and turn indicator rendering. |

There is no component-test harness. UI behaviour was checked in a real browser: two players (one desktop-sized, one phone-sized) creating, joining, playing whole games, rejoining after a reload, changing name/colour, losing and regaining the network, and leaving; plus the production bundle.

Not covered by automated tests (checked by hand, or not at all):

- **Three-tap dark mode and the three-second logo smile** (`Logo.tsx`, `.theme-dark` in `styles.css`). The toggle and the smile delay were checked in a browser on the landing page; the dark theme was not reviewed on every screen (end-of-game dialog, menu, room stats). In particular, `.room-stats-bubble` and `.room-stats-tail` in `game-presentation.css` currently use light-only `#fff`/`#000` rules without `.theme-dark` overrides.
- **Host-only room settings.** Guests see the bomb and bot-level controls disabled (`SettingsTab` in `OnlineApp.tsx`). The server enforces this with `403` (tested in `rooms.test.ts`), but the disabled UI is only checked by reading the code.
- **Landing page, Quick Play button flow and the kicked-player message.** The server side is tested; the client behaviour (`LandingPage.tsx`, `useRoom.ts`) is not.
- **Search metadata.** Tests check that `robots.txt` and `sitemap.xml` are served, not that `index.html` metadata or the crawlable text stays in step with the landing page.

## 10. Decisions and trade-offs

- **Long polling over WebSockets.** For four players and one move every few seconds, polling is enough, works through any proxy, needs no extra dependency, and fails in obvious ways. A WebSocket or SSE channel could replace `updates` later without changing the frames model.
- **Server-authoritative.** It costs nothing extra (the engine is already pure) and removes a whole class of bugs and cheating. Clients never see other hands.
- **In-memory rooms, no database.** Games are short and casual. Persistence would add operations work for little value.
- **No accounts.** A name and colour on the device plus a seat token per room is all the identity the game needs.
- **Shared code over a shared schema.** Client and server import the same TypeScript types and validators, so the wire format can't drift. `PROTOCOL_VERSION` handles the remaining case of an old page talking to a new server.
- **Client-side pacing.** Keeping delays out of the server keeps it simple and lets each player choose their own speed.

## 11. Known limitations, dormant code, and next steps

- No spectators, chat, rematch vote, or per-room passwords (rooms are protected only by an unguessable 6-character code, about a billion combinations, which is fine for casual play).
- No scoring across games beyond a win count per seat, and no chop payments (Miền Bắc and other variants would go behind the `rules.ts` seam).
- **Stronger bots & RL:** improve the heuristic bot (card counting from `history`, hand planning) or train an RL policy (see [AI_RL_Environment.md](./AI_RL_Environment.md)). Any new bot plugs in through `Bot` and `BOT_BY_LEVEL` (`src/bots/levels.ts`) with no server changes.
- If the server ever needs to scale beyond one process, rooms would need sticky routing or a shared store.
- A kick can't be made permanent: with no accounts, a kicked player can rejoin with a fresh identity. The same goes for a player removed after three strikes.
- A solo player removed for running out of time sees "That room doesn't exist any more." because the room is deleted with them. The removed-for-time message only shows when other people are still in the room.
- The turn timer is a flat 25 s with a 4 s allowance (`ManagerOptions`: `turnMs`, `turnGraceMs`, `maxStrikes`); it is not a room setting. A player who is slow only because of a very slow connection can still be timed out.
- **Dormant single-player code:** `LocalGame.tsx`, `session.ts`, and deal-code URL loading remain in the source and tests, but are unmounted from `App.tsx` and `LandingPage.tsx` with no current timeline to re-expose.
- **UI testing & persistence:** UI behaviour has no component-test harness (see section 9), and stats live in room memory only (no persisted cross-session stats or login).
