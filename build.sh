#!/bin/sh
set -eu
cd "$(dirname "$0")"
rev=74cd92640d83c437a3678df7304606f58b6f340b
if [ ! -d .deps/rune/.git ]; then
  git init -q .deps/rune
  git -C .deps/rune fetch --depth=1 https://github.com/anomalyco/rune.git "$rev"
  git -C .deps/rune checkout -q --detach FETCH_HEAD
fi
test "$(git -C .deps/rune rev-parse HEAD)" = "$rev"
test "$(wasm-bindgen --version)" = "wasm-bindgen 0.2.129"
export RUSTFLAGS="--remap-path-prefix=$HOME=/build --remap-path-prefix=$PWD=/project"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
sh host/build.sh
cargo build --locked --release --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir public/rune "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/side_hub.wasm"
cp .deps/rune/crates/rune-text/assets/web/*.ttf .deps/rune/crates/rune-text/assets/Inter-LICENSE.txt public/rune/
cp .deps/rune/LICENSE public/rune/Rune-LICENSE.txt
