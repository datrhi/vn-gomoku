# Cờ Caro Việt Nam · VN Gomoku

Offline-first PWA for `caro.hieuintech.com`.

- **Offline:** two players on one device, or human vs Rust/WebAssembly bot (five difficulty levels).
- **Online:** create a room, share a six-character code, and play with a friend. The host holds X and starts the match; the guest holds O. Server validates every turn and move.
- **Rules per game:** enable/disable blocked ends, count board edges as blocks, and allow/disallow overlines. Defaults: exactly five; blocked at both ends does not win; edges are not blockers. No captures or Renju forbidden moves. Board size: 15 × 15.
- **PWA:** full offline gameplay after the initial cache completes, versioned atomic updates, automatic/manual downloads, safe activation, install prompt and iOS Web Clip instructions.
- **Mobile controls:** the board fits the visible viewport in portrait and landscape. Pinch/double-tap zoom is disabled. Tap a cell to preview its row/column, change or cancel the selection, then press **Đặt quân** to commit. Previews are never sent to the other player. Timed online games store the active player’s preview privately on the server for timeout placement.
- **Turn limit:** defaults to unlimited (`0`). Set an integer from 1 to 86400 seconds before starting any mode. Both sides get the same allowance per turn, shown above the board. At expiry, the selected empty square is committed; without a valid selection, a random empty square is used. Bot/hint work is cancelled on timeout and stale replies cannot add another move. Offline saves preserve remaining time; home pauses the offline clock and undo starts a full turn.
- Offline games save locally and reopen on the home screen with **Chơi tiếp**. Online games are independent of the offline save.

## Bot and hints

The engine runs locally in a cancellable Web Worker, with no AI server or model download. Hints always use Master, including in Easy/Medium games. Online hints stay disabled. A hint preselects its square, so **Đặt quân** plays it.

- Negamax/alpha-beta with iterative deepening, principal-variation move ordering, a fixed 65,536-entry transposition table and incremental Zobrist keys. Keys include the rules and side to move; the table lives for one request.
- Five-cell window evaluation recognizes broken threes/fours and rejects blocked-end and overline patterns that cannot win under the selected rules.
- Immediate wins/defences are examined before candidate pruning. Threatened positions at the depth horizon get up to four defensive extensions.
- Expert and Master also search continuous-four attacks (VCF). A successful proof checks every legal defender reply, including a counter-win or closing the far end of a Caro line. Budget exhaustion means unknown, not a proven loss. This is not a complete Gomoku solver, VCT or NNUE.

| Level | Maximum regular depth (plies) | Candidates/node | Positional allowance | Extra VCF allowance |
|---|---:|---:|---:|---:|
| Easy | 1 | 18 | 100 ms / 500 nodes | — |
| Medium | 2 | 18 | 250 ms / 3,000 nodes | — |
| Hard | 4 | 18 | 650 ms / 12,000 nodes | — |
| Expert | 6 | 20 | 1,200 ms / 35,000 nodes | 400 ms / 11,666 work units; up to 10 attacks |
| Master | 10 | 24 | 2,000 ms / 90,000 nodes | 667 ms / 30,000 work units; up to 16 attacks |

Time/node limits stop at whichever comes first. Wall time is sampled every 64 work units, so these are approximate search allowances, not UI deadlines. Easy/Medium retain score noise. Only completed depth iterations replace the last result; undo/home/new game terminate the worker and reject stale replies.

Rapfi was evaluated as an alternative. Its upstream rules are Freestyle, Standard and Renju; they do not implement this app's selectable blocked ends/edge semantics. This change therefore improves the existing MIT Rust engine rather than silently using Gomoku rules in a Caro game. No guarantee of a first-player win is made.

For a paired, reproducible native comparison, build `engine/examples/arena.rs` in both this branch and a baseline checkout (copy the example into the baseline), then run:

```sh
cargo build --manifest-path engine/Cargo.toml --release --example arena
node scripts/benchmark-ai.mjs /path/to/baseline/arena engine/target/release/examples/arena 4
```

The runner alternates colours, uses paired openings/rules, validates moves with the JavaScript rules, and reports timings and outcomes. An 80-ply cutoff is reported as unfinished, never a draw. Small samples do not establish a win rate or Elo. The initial [four-game native sample](benchmarks/2026-12-09-native.json) finished 3–1 for this engine; mean move times were 1,372 ms (new) and 149 ms (baseline). These are their configured Master budgets, not an equal-runtime comparison or an iOS/Android measurement.

## Room lifetime

If either player disconnects, the room keeps the board and whose turn it is. The game shows who disconnected. Unlimited games pause moves until both players reconnect. Timed games keep their server deadline: the connected player can continue on their turn and the server auto-plays when either side runs out of time, including when both are offline. The next turn gets its full allowance; delayed alarms do not replay missed turns in a burst. Players reconnect automatically when the network returns or when they reopen the app using the same browser profile. A room expires after both players have been offline for 24 hours.

Before starting a match, the host chooses who plays X and moves first. The other player plays O. The host chooses again before each rematch; assigned pieces survive reconnection. Existing rooms default to host X.

When the host explicitly leaves, the room closes. When the guest explicitly leaves, their slot opens and the host returns to the lobby. No spectators, accounts or matchmaking. Live online games do not apply app updates.

## Development

Node 24+, Rust (pinned in `rust-toolchain.toml`), and wasm-bindgen CLI 0.2.114:

```sh
npm ci
cargo install wasm-bindgen-cli --version 0.2.114 --locked
npm run build:engine
npm run dev
```

Generated WASM is checked in so `npm run build` needs only Node. After changing Rust, rebuild and commit the generated bindings and WASM together. Browser runtime has no React dependency or remote AI service.

```sh
npm run test:engine
npm run check
npm test
npx playwright install --with-deps chromium
npm run test:browser
```

Browser tests launch Wrangler locally and cover rule selection, local PvP, WASM bot, offline reload, real room create/join/turn validation/full rooms and host departure and reconnection after network loss or app closure. Turn-limit coverage includes selected/random timeout moves, cancellation, offline save/undo, late bot responses, and timed WebSocket play across a disconnection. `PWA_CHROMIUM` can select an installed Chromium executable. `TEST_ORIGIN` can target an already-running local server.

## Deploy

`wrangler.jsonc` creates Worker **vn-gomoku**, SQLite Durable Object **CaroRoom**, binding **ROOMS**, and custom domain **caro.hieuintech.com**. This is separate from Spider Solitaire and does not modify its Worker, routes or credentials.

```sh
npm run build
npx wrangler login
npm run deploy
```

The Cloudflare account must manage `hieuintech.com` and have Workers/Durable Objects available. The workflow tests and builds once, uploads `dist`, then deploys that artifact using the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets. Missing secrets fail deployment. The token has Individual Workers Editor access to **vn-gomoku only** and expires December 9, 2027. Deployment uploads a uniquely tagged version and activates that exact version at 100%, preserving the domain configured in the dashboard. Cloudflare Workers Builds can alternatively use `npm run build` then `npm run deploy`; the checked-in WASM avoids requiring Rust in that build environment.

Initial provisioning and new Durable Object migrations require `npx wrangler deploy` with an appropriately authorized operator. The initial `v1` migration is already applied. Routine CI uses the versions API, so it needs no zone-wide permission to change domains. Manage `caro.hieuintech.com` in the Worker dashboard.

Set `APP_ORIGIN` when building for a different production domain so the iOS Web Clip points to that origin. Use separate origins for separate applications; PWA cache/storage IDs are also prefixed `vn-gomoku`.

## Credits

- PWA foundation adapted from [datrhi/spider-solitaire](https://github.com/datrhi/spider-solitaire), source commit `5e47cffd3a8fe54fea70c018170f829d13d0cd3c`, derived from [btahir/stillplay](https://github.com/btahir/stillplay), MIT. Card-game modules/assets have been removed.
- Rust engine adapted from [tombelieber/gomoku](https://github.com/tombelieber/gomoku), commit `0d8f81e687a04c729b1dfe5b0ce028295528cc17`, MIT; license retained in `engine/LICENSE`. Modified for selectable Vietnamese Caro rules and bounded iterative search, tactical blocking and cancellation through a Worker.
- X/O geometric icon and paper theme created for VN Gomoku. `scripts/build-icons.py` reproduces the PNGs (Pillow required).

MIT; see `LICENSE` and `engine/LICENSE`.
