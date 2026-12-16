# @diademwom/calomir-widget-sdk

The SDK a [Calomir](https://github.com/Shalar/Calomir) widget uses to talk to Calomir from inside its sandboxed iframe (protocol `calomir-widget/2`). It's tiny, has no dependencies, and runs in the browser.

The quickest start is the [widget template](https://github.com/Shalar/calomir-widget-template): it already uses this SDK and builds the zip Calomir installs.

## Install

```sh
npm install @diademwom/calomir-widget-sdk
```

## Use

```ts
import { CallFailed, connect } from "@diademwom/calomir-widget-sdk";

const host = await connect();   // waits for Calomir's start-up data; call it once, early
host.autoResize();              // keeps the frame as tall as the content

const { settings, services, locale, readonly, widget } = host.init;

try {
  // Runs an action declared in your manifest.json against one of the widget's services.
  const items = await host.call<{ title: string }[]>("items", services[0]?.id ?? "", { query: { limit: 10 } });
} catch (error) {
  if (error instanceof CallFailed) {
    console.warn(error.code, error.message);  // Calomir refused the call, or the service failed
  }
}
```

## API

- **`connect(): Promise<WidgetHost>`:** says `ready` to Calomir and resolves with the start-up data. It also applies the viewer's theme as CSS custom properties on `<html>` (`--color-surface`, `--color-text-primary`, … ; see Calomir's `docs/themes.md`) and sets `data-mode` (`dark` or `light`) and `lang`.
- **`host.init`:**
  - `widget`: `{ id, title }`.
  - `settings`: the plain settings from your manifest (numbers, booleans, text, choices).
  - `services`: the configured services, as `{ id, name, kind }`. Never their addresses or secrets.
  - `locale`: the viewer's language, e.g. `en` or `de`.
  - `readonly`: `true` for viewers who may only look (signed-out visitors, and groups without write access). Hide controls that change data; Calomir refuses those calls anyway.
  - `theme`: `{ mode, vars }`.
- **`host.call(action, serviceId, { path, query, body })`:** runs one of your manifest's actions. Calomir checks it against the manifest, adds the secret itself, and filters the answer for the viewer. It throws `CallFailed` (`code`, `message`) when the call is refused or fails.
  - `path` fills the action's `{name}` path segments with ids (letters, digits, `-` and `_`); since 1.1.0, for Calomir 1.1.0-alpha.5 and later.
  - `body` carries the body's fields and the action's `inputs`, which Calomir places inside a fixed JSON or XML body (JSON-RPC and XML-RPC calls). An `ids` value is a list: `host.call("pause", serviceId, { body: { hashes: ["ab12", "cd34"] } })`.
  - A service whose manifest says `userSignIn` uses each viewer's own sign-in: its entry in `init.services` has `signIn: "needed"` until they sign in with Calomir's **Sign in** button on the widget (never in the widget itself), and calls to it fail with code `sign_in_needed` until then. Say so in the widget instead of showing an error.
  - An action with `format: "image"` resolves to a `data:` URL: `img.src = await host.call<string>("art", serviceId, { path: { itemId } })`.
  - An action with `format: "status"` resolves to `{ up, status, ms, error? }` without Calomir reading the response: an "is it up" check.
  - With Calomir 1.1.0-alpha.6 or later: `format: "feed"` resolves to RSS or Atom items `{ id, title, link, date, summary, author }`, `format: "xml"` to the XML answer as JSON, and `format: "metrics"` to Prometheus samples `{ name, labels, value }`. See Calomir's docs/widgets.md for the rules.
- **`host.resize(height)`** and **`host.autoResize()`:** size the frame to your content. If the widget has a maximum height on Home, a taller frame scrolls inside (or, on a phone, folds behind **Show more**); keep reporting the full height.
- **`host.onSize(listener)`** (1.3.0): the frame's `{ width, height, band }` now and whenever it changes; returns a function that stops listening. `band` is `"narrow"` (one column, and always on a phone), `"medium"` (from 560px, about two columns) or `"wide"` (from 960px); `sizeBand(width)` and `SIZE_BANDS` give the same split. Lay out for the room you have: `host.onSize(({ band }) => { list.dataset.layout = band === "narrow" ? "list" : "grid"; })`. How much room a widget asks for is set in its manifest's `ui` (Calomir's docs/widgets.md).
- **`host.sharedStorage`** (1.2.0): storage shared by everyone who sees the widget, if your manifest declares `sharedStorage`. `available` says whether it has any and `writable` whether this viewer may change it (those who may change data); `get`, `set`, `remove` and `keys()` (`{ keys, used, size }`) work like `host.storage`. Everyone reads it, visitors too.
- **`host.storage`** (1.1.0): per-person storage, if your manifest declares `storage`. `available` is false for signed-out visitors and widgets without it. `get(key)` resolves to the value or `undefined`, `set(key, value)` stores JSON, `remove(key)`, and `keys()` gives `{ keys, used, perUser, total }` in bytes. A write that would go over the admin's limits fails with `CallFailed` code `storage_full` and changes nothing; removing and shrinking always work.
- **`host.live(stream, service, listener)`** (1.4.0): watches one of your manifest's `streams` on one of the widget's services; `listener` runs each time the service says the stream's actions changed, so call them again then. Resolves with a function that stops watching; fails with `CallFailed` if the stream can't be watched. Calomir never sends the data itself, only that it changed, so the usual call path (fields, filters, people views) still applies. Keep a slow poll as a fallback. Needs Calomir 1.1.0-alpha.16.
- **`host.play(element, address, options)`** (1.5.0, also `host.video`): plays a media address in an `<audio>` or `<video>`: a song, a video file, a live stream, or HLS with `{ hls: true, loadHls: () => import("hls.js") }`. Browsers with native HLS play it themselves; elsewhere hls.js loads from your widget's own chunk only then. Resolves with a function that stops. Needs Calomir 1.1.0-alpha.17.
- **`host.openLink(url)`** (1.1.0): opens a link in a new tab, from a click. Calomir allows it only on the widget's services' own addresses and on the `https://` prefixes your manifest lists in `links` (e.g. `"links": ["https://www.imdb.com/title/"]`); anything else is refused. The widget never navigates itself.

## The rules widgets live under

Calomir treats every widget as untrusted code:
- It runs in an `<iframe sandbox="allow-scripts">`, with a Content Security Policy that allows no network access (`connect-src 'none'`) and no inline scripts.
- It can't reach other sites any other way either: its frame can't navigate off Calomir, WebRTC is removed, and Calomir refuses connection hints (`<link rel="preconnect">`, `rel="dns-prefetch"`) and `<iframe srcdoc>` frames: a package that has them isn't installed, and a script that builds them gets an error (Calomir 1.1.0-alpha.18).
- It never sees API keys, service addresses or the viewer's session.
- It can only make the calls its manifest declares, and admins review those calls before enabling it.

With Vite, set `build.modulePreload.polyfill: false`, because the polyfill is an inline script. Calomir's [docs/widgets.md](https://github.com/Shalar/Calomir/blob/main/docs/widgets.md) describes the manifest and the security model in full.

## Licence

MIT (this SDK only; Calomir itself is AGPL-3.0-or-later). Widgets built with it can use any licence.
