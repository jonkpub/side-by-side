# Side by Side

Side by Side is a small, self-hosted game room for families. Pick someone,
invite them to a game, and talk while you play. Both players use a browser.
One computer keeps the score.

[![Owl invites Fox to play on a tablet and phone](docs/demo.webp)](https://github.com/jonkpub/side-by-side/releases/download/v0.1.0/side-by-side.mp4)

[Watch the demo](https://github.com/jonkpub/side-by-side/releases/download/v0.1.0/side-by-side.mp4)
(30 seconds, MP4) · [Still image](docs/demo.png) · [How it works](docs/design.md) · [Running on two devices](docs/hosting.md)

**Status** — Experimental. I built this for a small group of people who
know each other. Run it on a trusted machine and keep it off the public internet.

## Try it

With Node.js 22 or newer, run the following commands.

```sh
git clone https://github.com/jonkpub/side-by-side.git
cd side-by-side
node server.mjs
```

Open [127.0.0.1:4317](http://127.0.0.1:4317) in two fresh tabs. Choose
**Owl** in one and **Fox** in the other. Pick **Four in a row** as Owl,
then accept the invitation as Fox. The first move belongs to Owl.

There are no npm runtime dependencies. The default shelf uses HTML.
The optional WebAssembly build adds the illustrated shelf shown on the
tablet in the demo and a read-only window viewer.

## What works

- Play Four in a Row, chess, Dots & Boxes, or Reversi. In Animal Pairs
  you work together to uncover eight matching pairs.
- Drag the message button to either edge. Tap it to reply without leaving
  the board.
- Start a voice or video call. The other player answers before the call
  connects. Shrink the call to keep playing.
- With the viewer installed, preview one game window and invite one person
  to watch for up to five minutes. They can't send keyboard or mouse input.

Keep the app open to receive invitations. There is no background push
service. Games and messages disappear when the server stops.

## Development

```sh
node --test *.test.mjs host/*.test.mjs
node docs/checks/private-pairing.mjs
node docs/checks/rooms.mjs
node docs/checks/restart.mjs
```

For the optional build, install Git, a current stable Rust toolchain, and
the matching wasm-bindgen CLI. The script fetches a pinned revision of
[Rune](https://github.com/anomalyco/rune) into `.deps/`.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.129 --locked
./build.sh
node server.mjs
```

Restart the server after rebuilding. For browser tests, install Playwright
locally and run the checks below. The full suite requires the optional build.

```sh
npm install --no-save --package-lock=false playwright@1.66.0
npx playwright install chromium webkit
node docs/checks/quickstart.mjs
node smoke.mjs
```

The demo uses two isolated browser sessions with fictional profiles and
simulated screen sizes. The media tests use synthetic sources. Physical
iPad compatibility and native Wayland capture still need testing.
