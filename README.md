# Cờ Caro Việt Nam · VN Gomoku

Offline-first PWA for `caro.hieuintech.com`.

- **Offline:** two players on one device, or human vs Rust/WebAssembly bot (five difficulty levels).
- **Online:** create a room, share a six-character code, and play with a friend. The host holds X and starts the match; the guest holds O. Server validates every turn and move.
- **Rules per game:** enable/disable blocked ends, count board edges as blocks, and allow/disallow overlines. Defaults: exactly five; blocked at both ends does not win; edges are not blockers. No captures or Renju forbidden moves. Board size: 15 × 15.
- **PWA:** full offline gameplay after the initial cache completes, versioned atomic updates, automatic/manual downloads, safe activation, install prompt and iOS Web Clip instructions.
- **Mobile controls:** the board fits the visible viewport in portrait and landscape. Pinch/double-tap zoom is disabled. Tap a cell to preview its row/column, change or cancel the selection, then press **Đặt quân** to commit. Previews stay on the device and are never sent to the other player.
- Offline games save locally and reopen on the home screen with **Chơi tiếp**. Online games are independent of the offline save.

## Room lifetime

The room is owned by its creator. Leaving, closing/reloading the host page, or a detected host socket disconnect closes all sockets and deletes the room. A silent network loss expires after the heartbeat grace (at most about 60 seconds). Mobile browsers suspending the host may also expire the room. There is no host transfer or reconnection to a deleted room.

Guest departure frees their slot and returns the host to the lobby. No spectators, accounts or matchmaking. Live online games do not apply app updates.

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

Browser tests launch Wrangler locally and cover rule selection, local PvP, WASM bot, offline reload, real room create/join/turn validation/full rooms and host departure/disconnect. `PWA_CHROMIUM` can select an installed Chromium executable. `TEST_ORIGIN` can target an already-running local server.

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
