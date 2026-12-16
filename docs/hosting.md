# Running on two devices

Use a private network with access limited to the intended players. The
host is trusted with profiles, messages, call signaling and any frames
sent through the standalone window viewer.

**Keep port 4317 on loopback.** Anyone with access to that listener can
sign in as any player, issue pairing codes and revoke devices. A shared
computer with untrusted local users is unsuitable.

1. Choose a private HTTPS hostname. Set `FAMILY_HOST` to the hostname
   and optional nonstandard port, without a scheme or path. For example,
   `FAMILY_HOST=games.example.invalid node server.mjs` starts a second
   listener on 127.0.0.1:4318. Replace the example with your own name.
2. On the same machine, reverse proxy **only port 4318** through private
   HTTPS. Preserve the original Host and Origin headers. Disable response
   buffering for streaming requests. Keep request bodies, authorization
   headers and pairing responses out of logs.
3. Open the HTTPS address on the other device. For an installed web app,
   add it to the home screen and open it there before pairing.
4. On the host, open http://127.0.0.1:4317 and choose **Pair another device**.
   Select a profile and enter the one-time code on the other device within
   five minutes. Pairing replaces that profile's previous session. Use
   **Disconnect** to revoke it.

The host must stay awake. Direct WebRTC connectivity depends on the
network. An HTTPS proxy alone does not relay calls.

## Storage

By default everything on the server is in memory. Set `FAMILY_STATE`
to a private directory outside the checkout to retain names, avatars and
hashed device tokens across restarts. A pairing lasts up to seven days.
The remote browser stores its bearer token locally. Use a trusted device.
The host keeps the latest 80 messages per pair in memory.

A profile image is visible to all paired players. Choose a character if
you would rather avoid sharing a photo. Check the contents of a window
before inviting someone to watch. Call screen sharing can expose an
entire display. The standalone viewer only accepts a single window.
