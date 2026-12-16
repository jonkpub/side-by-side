# How it works

The unit of play is a pair of people. A room is keyed by their sorted
profile IDs. That lets a player read a third person's message without
switching opponents or losing a turn.

## A move

1. The browser sends the move, opponent and game revision to the host.
2. [The server](../server.mjs) derives the player from the device token,
   looks up the room and rejects stale turns.
3. [The game rules](../games.mjs) validate the move against the current
   board. For Animal Pairs the hidden deck lives in a server-side WeakMap.
   Serializing the game can't accidentally reveal every card.
4. Both clients get the updated room on their open HTTP response streams.
   A reconnect receives the current state.

Five small turn-based boards fit comfortably in memory. Broadcasting a
whole board keeps the clients simple and makes a missed update harmless.

## Three ways to communicate

Chat goes through the room server. WebRTC carries voice and video. The
server exchanges connection details and call decisions. A call can also
replace the outgoing camera with a screen selected by the caller.

The standalone window viewer has a narrower job. A sender previews a
single window and invites one person. After acceptance, frames traverse
the host as bounded JPEG messages. The [gateway](../host/gateway.mjs)
checks the viewing session. The [Rust decoder](../host/src/lib.rs)
checks the wire format and frame limits before drawing into a canvas.
The limit is 960 × 540 at five frames per second. This is useful for
watching a puzzle, less useful for watching a race.

The [Linux capture experiment](../host/linux_source.py) uses the desktop
portal and a dedicated pipe. It is separate from browser capture. There
is no compositor plugin, second game instance or remote input channel.

## Code map

| Path | Responsibility |
| --- | --- |
| [public/](../public/) | Browser UI, input, chat, calls and game boards |
| [src/lib.rs](../src/lib.rs) | Optional Rune game shelf |
| [profiles.mjs](../profiles.mjs) | Device digests and optional profile storage |
| [media/](../media/) | Optional private TURN relay |
| [docs/checks/](checks/) | Disposable browser and protocol tests |
