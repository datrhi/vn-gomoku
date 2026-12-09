import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error || result.status !== 0) throw result.error || Error(`${command} failed`);
}
run('cargo', ['build', '--manifest-path', 'engine/Cargo.toml', '--target', 'wasm32-unknown-unknown', '--release', '--locked']);
mkdirSync(resolve(root,'app/wasm'), { recursive: true });
run('wasm-bindgen', ['--target','web','--out-dir','app/wasm','--out-name','gomoku_engine','engine/target/wasm32-unknown-unknown/release/gomoku_engine.wasm']);
