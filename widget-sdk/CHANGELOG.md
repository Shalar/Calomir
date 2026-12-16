# Changelog

## 1.5.0

- **Protocol `calomir-widget/2`** (Calomir 1.1.0-alpha.17 speaks only this): after `ready`, everything goes over a private `MessagePort` the page hands over with `init`, so only the widget's own document can use the bridge. `connect()` does it all; widgets built on 1.4 or older need rebuilding with 1.5.0.

- `host.play(element, address, { hls, loadHls })` (also as `host.video`): plays a media address in an <audio> or <video>: a song, a video, a live stream. HLS plays natively where the browser can, else through hls.js, which only the widget's `loadHls` (`() => import("hls.js")`) brings in, so widgets that never need it carry none of it. hls.js gets every playlist, segment and key through Calomir's page (a new `mediaFetch` message), so widgets keep no network access of their own. Needs Calomir 1.1.0-alpha.17.
- Calomir 1.1.0-alpha.17 media actions say what they are (`"media": "camera"`, `"video"`, `"audio"`, `"hls"` or `"live"`): video and music files play with seeking, HLS playlists are rewritten so every address is Calomir's, and live fragmented MP4 is checked box by box.

## 1.4.0

- `host.live(stream, service, listener)`: live updates. For manifests that declare `streams` (Calomir 1.1.0-alpha.16), Calomir keeps a WebSocket or server-sent event connection to the service and calls `listener` whenever the stream says its actions changed; the widget then calls them again. Resolves with a function that stops watching.
- Protocol: the widget sends `live` (answered like a call) and `liveStop`; Calomir posts `changed` for a stream the widget watches.
- Cameras: an action with `format: "media"` (Calomir 1.1.0-alpha.16) resolves to an address for an `<img src>` that shows the camera live (an MJPEG stream, or a camera that gives single images). Ask for a new address every 10 minutes or so: a watch lasts at most 15. No SDK change is needed for this.

## 1.3.0

- `host.onSize(listener)`: the frame's width, height and band (`"narrow"`, `"medium"` or `"wide"`, from `sizeBand(width)` and `SIZE_BANDS`) now and whenever it changes, so a widget lays out for the room it has. A phone is always narrow.
- Calomir 1.1.0-alpha.14 manifests can ask for room on Home in `ui`: `width` (`"normal"`, `"wide"` or `"full"`), `widthBy` (a width per option of one choice setting) and `maxHeight`. The admin can override both per widget; nothing changes in the SDK for these.

## 1.2.0

- `host.sharedStorage`: storage shared by everyone who sees the widget (`available`, `writable`, `get`, `set`, `remove`, `keys`), for manifests that declare `sharedStorage` (Calomir 1.1.0-alpha.11). `init.sharedStorage` says "read" or "write".
- `init.services` entries can say `signIn: "needed" | "done"`: a service each person signs in to themselves (Calomir 1.1.0-alpha.11, manifests' `userSignIn`). Until they sign in with Calomir's Sign in button on the widget, calls to it fail with `CallFailed` code `sign_in_needed`; show a hint instead of an error.
- `host.call()`'s `body` also carries an action's `inputs` (placed inside a fixed JSON or XML body by Calomir), and `ids` values are lists. No code changes: these are manifest features of Calomir 1.1.0-alpha.11.

## 1.1.0

- `host.call()` takes `path`: values for an action's `{name}` path segments (ids only), e.g. `host.call("art", service, { path: { itemId } })`. Needs Calomir 1.1.0-alpha.5.
- An action with `format: "image"` resolves to a `data:` URL string, ready for `<img src>`.
- `init.services` entries can be the viewer's own sources, marked `personal: true` (Calomir 1.1.0-alpha.5, manifests' `perUser` on the services setting).
- `host.storage` (`available`, `get`, `set`, `remove`, `keys`): per-person storage for widgets whose manifest declares `storage`, within the admin's limits; `init.storage` says whether it's available.
- `host.openLink(url)` asks Calomir to open a link in a new tab: allowed on the widget's services' own addresses and on `https://` prefixes listed in the manifest's `links`. Call it from a click.
- An action with `format: "status"` resolves to `{ up, status, ms, error? }` (see Calomir's docs/widgets.md).
- Calomir 1.1.0-alpha.5 also lets manifests talk to download clients (keys in the query, sign-in sessions, reads by POST, form bodies, `id` parameters, `*` in fields); nothing changes in the SDK for these.

## 1.0.1

- First release published from GitHub Actions with npm trusted publishing (provenance attached).
- Each file carries an `SPDX-License-Identifier: MIT` line, so the licence travels with the files.

## 1.0.0

- `connect()`, `host.call()`, `host.resize()` and `host.autoResize()`, and the `calomir-widget/1` protocol types.
