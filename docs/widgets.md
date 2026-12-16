# Widgets

Widgets are small views on **Home**, such as the **Calendar** (upcoming episodes from Sonarr, movie releases from Radarr, album releases from Lidarr, and events from calendar feeds and Home Assistant calendars), which you can install from the Rawn repository. Administrators choose which widgets appear on Home, who sees each one, and which of a widget's data each group sees. For example, an anime Sonarr calendar can be shown only to an "Anime" group.

Widgets are treated as **untrusted code**, even the ones you install yourself. They never see API keys, can't reach the network or your session, and can't widen what Calomir lets them see.

## How it fits together

| Part | Who manages it | Where |
|---|---|---|
| **Secrets** (API keys, logins, addresses) | `secrets.manage` | Settings → Widgets → Secrets, or in a widget's settings next to the service |
| **Widget packages** (the widgets' code) | `widgets.manage` | Settings → Widgets → Installation |
| **Widgets on Home** (instances: settings, services, groups, data rules) | `widgets.manage` | Settings → Widgets → Configuration |

### Secrets
A secret is what a widget uses to reach a service. Each one is for a **service** (Sonarr, say, as widgets name it) and has a **type**; together they're its pair, such as Sonarr + API key, and it works in every installed widget that takes that pair: one Sonarr key for every widget that reads Sonarr.

| Type | What you enter | How Calomir sends it |
|---|---|---|
| **API key** | one value, such as Sonarr's API key or a Home Assistant token, and the service's address | in the header (or query parameter) the widget declares, e.g. `X-Api-Key: <key>`, `Authorization: Bearer <token>` or Jellyfin's `Authorization: MediaBrowser Token="<key>"` |
| **Username and password** | both, and the service's address | as HTTP Basic authentication, or through the sign-in the widget declares |
| **Address** | a full address, with `{1}`, `{2}`… where the widget's values go, and a value for each | Calomir fills in the values and fetches the address itself |

- **An address is a secret too:** a calendar's private subscription link is an address with no values; a public site (a weather API, a status page) is its plain address; a service that puts a token in its path is an address with one value (`https://api.telegram.org/bot{1}`). The widget says how many values it takes and what they are. One value can be a **list**, such as locations: the secret holds several, and each widget entry picks one.
- **Tested before it's saved:** **Add a secret** (Settings → Widgets → Secrets), or **Enter a new one…** next to a service in a widget's settings, opens the **New secret** dialog: what it's for (the pairs installed widgets take, in plain words like "Sonarr — API key"), a name, the credential and, for a key or login, the service's address. **Test** tries it the way the widget would (the widget's `testPath`, or one of its own read actions), every value of a list included. **Save** works only after a test passes, and any change needs a new test; the server checks this too, so nothing untested can be saved. A secret made from a widget's settings is chosen for that service right away.
- **Matched by pair:** a service offers only saved secrets of its pair, so a Sonarr key can't be chosen for Radarr or for a service that needs a login. A secret's type never changes.
- **Settings → Widgets → Secrets** lists every secret with what it's for, its type, a list's values, where it may be sent and what uses it. There you add one, rename one, replace its value, change its addresses or delete it.
- **Write-only:** values are encrypted at rest and never shown again, not even to administrators, and not through the API. They never appear in logs or the audit log. A list's values (locations) are shown, so entries can choose from them.
- **Bound to listed addresses:** a key or login lists the addresses a widget may start from. A widget either builds its requests from a service's base address, adding the paths its manifest declares (`http://sonarr.lan:8989`, `http://host/sonarr`), or reads a full address as it is (a Home Assistant calendar's `https://ha.lan:8123/api/calendars/calendar.family`; its actions have an empty path). In the widget editor, a service's address is chosen from its secret's list, and the server refuses any other. Someone who can configure widgets can point a widget at a secret by name, but can't send that secret anywhere else. An address secret is bound to its own site: the part before its first `{1}` must be the whole server (`https://api.example.com/`), and values are encoded so they stay where they're put (a value in the path can't leave its segment, one in the query can't add a parameter). The address is kept out of the audit log.
- **Changing:** typing a new value replaces the old one; leaving the field empty keeps it. A username and password are replaced together, as are an address and its values. A secret that a widget uses can't be deleted.
- **Exposure warnings:** next to each service, and in the New secret dialog, Calomir warns when a secret would go over plain `http://` to a host beyond your local network (anything but a single-word Docker name, `localhost`, `.lan`, `.local`, `.home.arpa`, `.internal`, private and loopback IP ranges and Tailscale's 100.64.0.0/10), where it can be read on the way. It also notes when a secret travels in the address itself (addresses, and keys some services take in the query), which proxies and access logs may record. The Secrets page marks secrets allowed to go unencrypted beyond the local network. These only inform: a private-looking name proves nothing about the path a request takes.
- **People's own sources** (where a widget allows them) take the same types, one value per field, and are tried the same way before they're added.

### Widget packages
A package is a widget's code: a `manifest.json` that declares everything the widget may do, plus its user interface.

- **Where they come from:** Calomir ships no widgets. Install them from a [package repository](repositories.md) (a new Calomir lists the Rawn repository, which offers the Calendar, disabled until you enable it), or upload them as a `.zip` of at most 2 MB. Calomir checks the package before storing it and records its SHA-256 hash.
- **Disabled until approved:** an uploaded package is disabled until an administrator opens **Review…**, which shows what Calomir works out from the manifest that the widget may do (not what its author says): every service it talks to and how it signs in, and every call it can make: method and path, whether it reads or changes data, what the widget chooses in it (marked where it can write whatever it likes or reach a whole folder), what it always sends, the fields it keeps, and its per-group filters and people views; and the live streams Calomir would keep open for it. **Approve and enable** then approves exactly that.
- **Updates:** a new version keeps the package enabled. If it asks for nothing more than the approved version (only new wording, fewer fields kept, a different cache time), it keeps its approval. Anything more (a call, a kept field, a value the widget chooses, a service, a stream, a link, storage, or a changed filter or people view) stops its widgets until an administrator approves the new version.
- **Removing:** a package can be removed once no widget uses it.

### Widgets on Home
Each widget on Home has:
The **Edit** dialog (it opens like menu items) has three tabs: **Setup** (title, settings and services), **Access** (who sees it, and who may change data) and **Data filters** (what each group sees inside it). Switching tabs keeps unsaved changes; one **Save** stores all three. A new widget reopens on Data filters after its first save.
- **Title and order.** In Settings → Widgets → Configuration, drag a widget by its handle (⠿) to move it; with a keyboard, focus the handle, press Space, use the arrow keys and press Space again.
- **On Home** (in Setup): how much room it takes.
  - **Width:** *Automatic* (what the widget asks for with its settings, shown in brackets), *One column*, *Two columns* or *Full width*. Home fits as many columns as the screen allows, up to 2400px wide: about five on a large monitor, two or three on a tablet, one on a phone. A width is a maximum, so *Full width* on a phone is still one column, and *Two columns* is one column until two fit.
  - **Maximum height** (pixels, optional): where the widget stops growing. Taller content scrolls inside the widget on desktops and tablets; on a phone it folds behind **Show more** instead (at most 480px until then), so the page never has a scroll area inside it. Empty: the widget's own maximum, if it has one.
  - Widgets are packed: on a screen with several columns, a short widget moves up into the space under its neighbours, so the order on screen can differ a little from the list. On a phone, Home keeps the list's order.
- **Services:** for the calendar, one entry per Sonarr, Radarr, Lidarr, calendar feed (ICS) or Home Assistant calendar.
  - **Home Assistant calendars:** in Home Assistant, open your profile → Security and create a long-lived access token. Add a "Home Assistant calendar" service, enter that token as a new API key (or choose a saved one), and give the calendar's full address, with its entity: `https://ha.example.com:8123/api/calendars/calendar.family` (the entity is in Home Assistant under Settings → Entities). The token goes only to that origin, as `Authorization: Bearer <token>`, and never reaches the browser. Add one entry per calendar; they can share the token. There's no **Test** for this kind, since a calendar is only read for a date range; the widget shows a problem line if the address or token is wrong.
  - **Calendar feeds** cover Nextcloud and other CalDAV share links, Grocy chores, Vikunja tasks, public holiday calendars, and shared Google or Outlook calendars. Their address usually carries a private token, so it is the secret: add a "Calendar feed (ICS)" service and enter the feed's full address as a new private address (or choose a saved one). Events show in the calendar's accent colour.
  - Every entry has a name, an address and its secret. Choosing a saved secret that allows one address fills the address in; the address field offers the others. You can still add a path below an allowed address (`http://host/sonarr` behind a reverse proxy). Saved secrets that allow the typed address are listed first. **Test** checks the address and secret and shows only whether it worked; a new secret can be tested once the widget is saved.
- **Access:** a table of groups.
  - Tick **Sees it** for each group that should see the widget; unticked groups don't. Ticking a group includes the groups that inherit from it.
  - **Add a person…** gives one user the widget without making a group for them. Their own access counts like one more group of theirs.
  - Seeing a widget means **read-only** access. For a widget whose package has actions that change data (marked `write`, such as submitting a request), the table has a second column, **Can change data**, for the groups that may also use those. Guest can never be given it.
- **Data filters:** the widget's data rules, in the same dialog. There's a box per service, with a table for each of its filters (the widget says which it has: a calendar's **Tags**, a download client's **Categories** and **States**, a media server's **Libraries**). Add groups or people to a service with **Add a group or person…**, then tick what each one sees in every filter: **All**, **None** (items with no value, such as untagged releases, where the widget offers it), or the values themselves. **Remove** takes a group or person out of that service.
  - An item is shown to a viewer when, for one of their groups (or their own rules), every filter allows it. A group with nothing ticked in one of a service's filters sees nothing that filter applies to (its row says *sees nothing yet*), and a group that isn't added to a service sees nothing from it.
  - Each group's rules are judged on their own: if Family may see seeding TV and Ops may see downloading anything, someone in both sees seeding TV and every download, but not seeding films.
  - Adding a group to a service also lets it see the widget (it's ticked under *Sees it*, unless it already sees the widget by inheriting from a ticked group).
  - For example, to show an anime Sonarr only to an "Anime" group: in the *Anime Sonarr* box, add **Anime** and tick **anime** (or **All**). Other groups aren't added there, so they see none of its releases.
  - The choices come from the services themselves (or from the widget, for fixed lists such as states), so a new widget lists them right after its first save; the dialog reopens for this. A new widget with filters shows nothing until something is ticked.
  - Calomir stores each rule by the value's **id** where the service has one (a tag's id, not its name), and asks the services for the choices each time the dialog opens (Calomir's server keeps the answer for up to a minute). A renamed tag keeps its rules; a new one is a new column that no group sees until it's ticked (or **All** is).
  - **Saving drops rules for choices a service no longer offers** (and for services removed from the widget), so deleted tags don't linger. This only happens for a filter whose choices were just listed: if a service doesn't answer, the filter shows the error, and its rules are kept exactly as they were, so a service that is briefly down loses nothing when you save changes to another one.

- **People:** a widget that shows who did what (media stats: who watched, top users) has a **People** table in each of those services' boxes, with one choice per group or person:
  - **Anonymous** (also what a group gets when nothing is chosen): everyone in the answer, the viewer included, gets a made-up name ("Garnet Griffin"), and their pictures and other identifying details are removed. Counts and totals stay, so top lists still add up. The made-up names are new in every answer, so they can't be followed over time.
  - **Self and anonymous:** the viewer sees their own rows with their name; everyone else is anonymous. This needs their account on that service linked under **Linked accounts** in the same box (pick the person and their account; the list comes from the service when the widget offers it, otherwise type the account's id). Someone without a link sees everything anonymously.
  - **Everything:** names and pictures as the service gives them.
  - Someone in several groups gets the most open view any of them (or their own rule) has. Only admins link accounts, never the person, and an account belongs to one person per service: linking it to someone else moves it. A person's own sources aren't affected.

### Visitors (Guest)
- **Visibility:** a widget with **Guest** ticked is shown to signed-out visitors, who then get a Home page. Sign in moves to the account menu.
- **Read only:** visitors can only look. They can page through a calendar, but anything that would change data in a service (a manifest action marked `write`) is refused for them, even if an admin tries to grant it. Widgets are told `readonly: true` so they hide such controls; signed-in users in groups without write access get the same.
- **Rate limit:** each widget allows 120 calls a minute per signed-in user. Signed-out visitors share one allowance per widget, so one busy visitor can use it up for the others for a minute. Calls answered from the server's cache count too, but never reach the service.

## Security model

1. **The widget runs in a sandbox.** Its interface loads in an `<iframe sandbox="allow-scripts">`, without `allow-same-origin`, from `/api/widget-ui/…`, which is served with a CSP that also sandboxes it if it's opened directly:
   - The widget has an opaque origin, so it has **no cookies** and **no access to Calomir's page or API**.
   - It has **no network access** at all (`connect-src 'none'`).
2. **Data only through Calomir.** The widget asks the page for one of its **declared actions** by name. Calomir then does, in order:
   1. checks that the package is enabled and approved, that the viewer may see the widget, and, for a `write` action, that the viewer isn't a guest and is in one of the widget's groups allowed to change data;
   2. checks the action and its parameters against the manifest;
   3. takes the viewer's groups from their session;
   4. takes the secret, only for an address it allows and only of the type the service needs, and adds it to the request as the manifest says;
   5. calls the service (no redirects, 10-second timeout, 5 MB limit);
   6. keeps only the declared response fields;
   7. applies the data rules for this viewer.

   Responses are shared from a short server-side cache, and the viewer's rules are applied on every read.
3. **Live updates carry no data.** A widget can ask to hear when one of its declared streams says something changed. Calomir keeps that connection to the service itself, with the secret as for a call, and tells the widget only *that* something changed (after checking the viewer may see the widget); the widget then calls its actions again through the steps above.
4. **Nothing secret reaches the browser.** The widget gets its title, plain settings (numbers, text, choices), its services as names only (no addresses, no secret ids), the language, the theme colours, and the filtered data.

What this doesn't stop: a widget can show, or send elsewhere, data the viewer is allowed to see: by navigating its frame, or by WebRTC, which `connect-src` doesn't cover (the widget's CSP also says `webrtc 'block'`, which only some browsers enforce). Install only widgets you'd trust with that.

## Writing a widget

A package is a zip containing:

```
manifest.json
ui/index.html      (the manifest's ui.entry)
ui/…               (js, css, json, svg, png, woff2 only; plain file names)
```

Calomir reads it with the same strict rules as theme bundles. The zip may hold at most 100 files and 10 MB unpacked, and each file has its own unpacked limit:
- 2 MB for JavaScript;
- 1 MB for HTML, CSS, JSON, PNG and WOFF2;
- 512 KB for SVG;
- 256 KB for `manifest.json`.

It refuses:
- folders stored as entries, links, encryption, ZIP64 and multi-part archives;
- names outside printable ASCII, and duplicates;
- hidden or prepended data (self-extracting or polyglot files), and size or checksum mismatches.

PNG, SVG and WOFF2 files must be what their names say, and an SVG must not run code or load anything.

### Sources of their own
A widget whose manifest allows it lets people add sources of their own next to the admin's, such as their own calendar feeds beside the household's Sonarr.
- **Who:** the Access tab has a **Can add own sources** column next to *Can change data*, for groups and individual people who see the widget (ticking it also ticks *Sees it*; never for Guest). Taking it away stops them adding more; sources they already have keep working until they or an admin remove them.
- **How many and where:** the widget's **Sources of their own** section sets how many each person may add (up to what the manifest allows) and which **internal addresses** they may use, such as `https://nextcloud.lan`. Any other address must be public: Calomir checks when a source is added and again on every connection, so a name that later points into your network still can't be reached. Nobody can use their own source to make Calomir reach your local services, unless you list them here.
- **For them:** a **Your sources** button on the widget on Home opens a dialog drawn by Calomir (never by the widget, which never sees a key). They add a name, the kind, the address and the key the kind takes; only they see and use the source, and its answers are never shared with anyone else, nor filtered by the admin's data filters. The widget gets it like any other service, marked as theirs.
- **For admins:** Settings → Widgets → Secrets has a **Personal** tab listing everyone's sources, and Users & Groups → Users has **Widget sources** for each person (needing Manage secrets and Manage users respectively). Each source shows under a **pseudonym**, a gemstone or mineral and a mythical creature such as "Garnet Griffin", that stays the same and can't be worked out from outside: never the name its owner gave it, its path or its key. Its owner sees the same pseudonym, so you can talk about it. **Remove** stops it and deletes its key; its owner sees "Removed by an administrator" until they dismiss it. Removing is recorded in the audit log under the pseudonym. A person's sources are deleted with them.

### Services people sign in to themselves
Some services should act as the person using them, not as the household: making requests in Seerr, say, where each person's own permissions and limits should apply. A widget can mark such a service so that **each person signs in themselves**. This is the preferred way to tie people to their accounts on a service.
- **For admins:** add the service with just its name and address: there's no secret to choose, because there's no shared one. **Test** only checks that the address answers. Nothing ever falls back to an admin's credential.
- **For them:** a **Sign in** button on the widget on Home opens a dialog drawn by Calomir (never by the widget, which never sees a password or key). It lists the widget's services they sign in to, with **Sign in**, **Change** and **Sign out**. A sign-in is tried before it's saved, at the address the admin set (which they can't change), and a few tries a minute are allowed. It's kept encrypted, used only for their own calls, and those calls get their own session and cached answers, never anyone else's.
- **Without typing a password into Calomir:** where the widget allows it, they sign in at the service itself. **Sign in with Plex** opens Plex's own page, where they sign in to Plex if asked and allow Calomir; Calomir then receives their Plex token from plex.tv. **Sign in with Jellyfin** shows a code to enter in a Jellyfin app they're already signed in to (profile, then Quick Connect); Calomir then receives an access token for them. The dialog finishes on its own once they've allowed it, and the token is tried before it's saved, like everything else. Quick Connect must be turned on in Jellyfin (Dashboard → General). Typing a key stays possible.
- **OAuth** (Google, Microsoft, Trakt, Spotify, Nextcloud, Home Assistant…): **Sign in with *service*** opens the provider's own page, where they sign in there (with its two-factor sign-in) and allow Calomir for the scopes the widget asks for. Calomir never sees their password, keeps their token encrypted, refreshes it before it runs out, and revokes it at the provider when they sign out; they can also take Calomir's access back in their account at the provider. Where the provider offers it, they can enter a code instead (the device flow), which also works before Calomir has a public address.
  - **For admins, once per service:** register Calomir as an app in the provider's developer settings, using the **redirect address** the service's settings show (`https://<Calomir's public address>/api/oauth/callback`; the public address is set under Settings → System → Email). Then enter the app's **client id** and, if it gave one, its **client secret** in the service's settings and **Save app**: Calomir checks with the provider that it knows the app before saving. The secret is kept encrypted, never shown again, and only sent to the provider's token and revoke addresses. An app can't read anyone's data by itself: every token still comes from one person allowing Calomir. Google: publish the app (unverified is fine for a household; Google shows a warning screen), because apps left in "testing" sign people out after 7 days.
- **Who they are:** after signing in, Calomir can ask the service who they are and link that account on the widget's other services, such as their Plex account on its Tautulli, so **Self and anonymous** works without an admin linking anyone. Signing out removes those links.
- **In the widget:** until someone signs in, the widget is told the service needs it and its calls answer "sign in needed", so it can say so. Visitors and anyone previewing another person's view can't use these services. Data filters and people views don't apply: the service shows each person their own data.
- Signing out deletes the sign-in, its session and its cached answers. Sign-ins go with the person or the widget.

### Storage for each person
A widget whose manifest declares `storage` can keep a little data for each signed-in viewer, such as their last view, which of its sources they show, or notes. Its editor then has a **Storage for each person** section:
- **Per person:** starts at the size the manifest recommends; **for everyone together:** starts empty, meaning no total limit. Both are in KB and can be changed at any time.
- **Over a limit:** a write that would grow storage past either limit is refused ("storage full"), and nothing is deleted. One person filling their own space doesn't affect anyone else; the total limit, once reached, stops everyone from adding more. Removing a value, or replacing it with a smaller one, always works, so people can free space.
- **Lowering a limit** deletes nothing: reading keeps working and only writes that would grow storage are refused until use drops below it.
- **Writes at the same time** are checked one after another (the widget's row is locked for each write), so they can't together go past a limit.
- **Usage** is shown per person, and an admin can clear one person's data or everyone's (asked to confirm, and recorded in the audit log).
- Guests have no storage. Each person only ever reaches their own values: the server takes the user from the session. Deleting the widget deletes all its storage; deleting a user deletes theirs. One value can be at most about 256 KB (the size of one request).

### Storage shared by everyone
A widget whose manifest declares `sharedStorage` keeps data for everyone who sees it, such as a household's to-do list or a note on the fridge.
- **Who:** everyone who sees the widget reads it, visitors included; only signed-in viewers who may **change data** (the Access tab's *Can change data*) write it. A widget that only keeps shared data has that column too.
- **How much:** up to the size its manifest declares. A write that would go past it is refused ("storage full"); shrinking and removing always work. Writes at the same time are checked one after another.
- **For admins:** the widget's settings show what it's for, how much is used, and **Clear shared storage** (asked to confirm, and recorded in the audit log). Deleting the widget deletes it.
- Changes show for others the next time their widget reads it.

### manifest.json
```json
{
  "sdk": 1,
  "id": "calendar",
  "version": "1.0.0",
  "requires": { "calomir": "1.1.0" },
  "title": "Calendar",
  "description": "Upcoming episodes and movie releases.",
  "services": {
    "sonarr": {
      "label": "Sonarr",
      "secret": { "type": "key", "label": "API key", "help": "In Sonarr: Settings → General → API Key", "header": "X-Api-Key" },
      "url": "base",
      "testPath": "/api/v3/system/status"
    }
  },
  "settings": [
    { "type": "services", "key": "services", "label": "Sonarr", "kinds": ["sonarr"], "min": 1, "max": 10 },
    { "type": "number", "key": "days", "label": "Days shown", "min": 1, "max": 31, "default": 7 }
  ],
  "actions": [
    {
      "name": "episodes", "service": "sonarr", "access": "read", "method": "GET", "path": "/api/v3/calendar",
      "query": { "start": { "type": "datetime" }, "end": { "type": "datetime" }, "includeSeries": { "type": "fixed", "value": "true" } },
      "fields": ["id", "title", "airDateUtc", "series.title", "series.tags"],
      "cacheSeconds": 300,
      "filters": [{ "name": "tag", "label": "Tags", "value": "series.tags", "options": { "action": "tags", "id": "id", "label": "label" }, "unset": true }]
    },
    { "name": "tags", "service": "sonarr", "method": "GET", "path": "/api/v3/tag", "fields": ["id", "label"], "cacheSeconds": 60 }
  ],
  "ui": { "entry": "index.html", "minHeight": 220, "width": "full", "widthBy": { "setting": "view", "widths": { "list": "normal" } } }
}
```

Widgets are plug-ins anyone can write, so the format lets a widget do almost anything a service offers, spelled the service's way, and a new widget shouldn't need a new Calomir. What no manifest can change is Calomir's own: a widget never sees a credential; a secret goes only to its own addresses, and is shared by every widget that takes the same service and type; requests go only where the admin's service entries point; answers are cut to the declared fields, then filtered for each viewer's groups and person and their people view; and only groups allowed to change data can write. Everything a widget may do within that is in its manifest, worked out by Calomir and shown in the review. If a service needs something the format can't say and that isn't one of those limits, that's a gap in Calomir: please open an issue.

- **`requires`** (optional): the oldest Calomir the widget works with. Calomir refuses to install it on an older version, saying which version it needs; a repository built with it shows the widget as needing a newer Calomir. Pre-releases count as older than their release: `1.1.0-alpha.4` is met by `1.1.0-alpha.4`, `1.1.0-beta.1` and `1.1.0`, but `1.1.0` isn't met by `1.1.0-rc.1`.
- **`services`:** the kinds of service the widget talks to, and what each needs to sign in (`secret`). The secret's `label` and `help` (optional) shape the form administrators enter it in; without a label, Calomir names the type ("API key").
  - `"type": "key"`: one value, sent in `header`, or, for services that only take it that way (SABnzbd), in the query parameter named by `query` instead. `format` puts text around it, with `{secret}` exactly once: `"Bearer {secret}"` for Home Assistant, `"MediaBrowser Token=\"{secret}\""` for Jellyfin. Formats are printable text only, and Calomir refuses values with line breaks, so a value can't add headers of its own. A key in the query is added after Calomir's cache key is made, and a widget can't send a parameter of the same name; the package review says it travels in the address, where proxies and access logs may record it.
  - `"type": "login"`: a username and password, sent as HTTP Basic authentication on every request, unless it has a `session`:
    - `signIn`: a `POST` to a fixed `path` with a `form` or a `json` body, in which `{username}` and `{password}` are filled in (form-encoded or JSON-escaped, so a password can't change the request). qBittorrent: `"form": { "username": "{username}", "password": "{password}" }`; Deluge: `"json": { "method": "auth.login", "params": ["{password}"], "id": 1 }`.
    - `keep`: what the sign-in answer gives, sent with each request: `{ "from": "cookie", "names": ["SID"] }`, `{ "from": "header", "name": "…", "sendAs": "…" }`, or `{ "from": "json", "path": "session.sid", "sendAs": "X-FTL-SID" }` (Pi-hole).
    - `format` (optional, on a `header` or `json` keep): how the kept value is sent, with `{secret}` where it goes, such as `"Bearer {secret}"` for a JWT the sign-in answers with (Grimmory: `{ "from": "json", "path": "accessToken", "sendAs": "Authorization", "format": "Bearer {secret}" }`).
    - `alsoKeep` (optional): up to two more values from the same sign-in's answer, in the same forms as `keep`, all sent back on each request. UniFi OS keeps its `TOKEN` cookie and its `x-csrf-token` header: `"keep": { "from": "cookie", "names": ["TOKEN"] }, "alsoKeep": [{ "from": "header", "name": "x-csrf-token", "sendAs": "X-CSRF-Token" }]`. Every kept value must be in the answer, or the sign-in counts as refused.
    - `handshakeStatus`: with `keep` from a header and no `signIn`, a status whose answer carries a new value; the request is repeated once with it. Transmission: `{ "keep": { "from": "header", "name": "X-Transmission-Session-Id" }, "handshakeStatus": 409, "basic": true }`.
    - `basic`: also send HTTP Basic (the default when there's no `signIn`).
    - Sessions live in Calomir's memory per service entry and never reach the widget. After a 401 or 403, Calomir signs in again once. A refused sign-in (a 4xx, or an answer without what `keep` needs) isn't retried for a minute, so a wrong password can't trigger a ban. Changing the secret drops its sessions. Everyone who sees the widget uses the same account: "Can change data" decides who can do more than look.
  - `"session"` on a key: the key signs in instead of going on every request, as `{secret}` in the sign-in's `form` or `json` (it then has no `header` or `query`, and no `basic`). Seerr's Plex sign-in posts the Plex token once and keeps the cookie it answers with: `"secret": { "type": "key", "session": { "signIn": { "method": "POST", "path": "/api/v1/auth/plex", "json": { "authToken": "{secret}" } }, "keep": { "from": "cookie", "names": ["connect.sid"] } } }`. With `signInFlow: "plex"`, people never see the token.
  - `"digest": true` on a login (not with a `session`): HTTP Digest instead of Basic, for services that ask for it (rTorrent behind a web server, some routers). Calomir never sends the password or Basic: it answers the server's challenge (MD5 or SHA-256, `qop=auth`), reusing its nonce and counting up, and answers a new challenge once when the server sends one.
  - `"type": "template"`: the secret is an address the admin gives, whose `{1}`, `{2}`… tags are filled from `fields` (at most 6, each with a `label`, optional `help`, and at most one with `"list": true`, whose values each entry chooses from). With no `fields` it's a whole address: a private iCalendar link, or a public site (weather APIs, status pages, public feeds, a `docker-socket-proxy` on your network). Calomir fetches it only at its own origin, which is the service entry's; the address never reaches the browser. Weather by location: `"fields": [{ "label": "Location", "list": true }, { "label": "API key" }]`, and the admin enters `https://api.example.com/weather?q={1}&appid={2}`.
- **`service`** on each service (optional): which service it is, as a lowercase name (`"sonarr"`, `"home-assistant"`); without it, the kind's name lowercased. A secret is for a service and a type, so every widget that declares `sonarr` with a `key` shares Sonarr keys. Use the same name as other widgets for the same product.
- **`url`** on each service: which address the widget takes.
  - `"base"`: the service's base address (`http://sonarr.lan:8989`, `http://host/sonarr`), which the widget's actions add their paths to.
  - `"full"`: an address the widget reads as it is, such as a Home Assistant calendar with its entity (`https://ha.lan:8123/api/calendars/calendar.family`). Its actions' paths are empty, and it has no `testPath`.
  - A template's address is `"full"` unless it says `"base"` (`https://api.telegram.org/bot{1}`, with actions adding `/getMe`).
  - A key's or login's address is one of the secret's listed addresses, chosen in the widget editor. `url` is required for them: packages without it don't load.
- **`userSignIn`** (optional) on a service: `true` when each person signs in themselves with their own login or key, and their calls go out as them (see [Services people sign in to themselves](#services-people-sign-in-to-themselves)). Its widget entries have an address and no secret. Its secret must be a `login` or a `key`, and its actions can't have `filters` or `people`. The widget's `init.services` entry for it carries `signIn: "needed"` or `"done"`, and calls answer with code `sign_in_needed` until the viewer signs in.
  - `signInFlow` (optional, with a `key` secret): `"plex"` (approve Calomir on plex.tv; the key is their Plex token) or `"jellyfin"` (Quick Connect; the key is an access token). The endpoints are Calomir's own, not the manifest's: a widget only names the flow. Calomir's Plex client id and each person's Jellyfin device id are derived from the master key, stable and meaningless elsewhere.
  - `signInFlow: "oauth"` with `oauth`: `{ "authorizeUrl": "https://…", "tokenUrl": "https://…", "deviceUrl": "https://…", "revokeUrl": "https://…", "scopes": ["calendar.readonly"], "authorizeParams": { "access_type": "offline", "prompt": "consent" }, "clientAuth": "post" }`. Endpoints must be `https` (plain `http` only on `localhost` or `127.0.0.1`); at least `authorizeUrl` (the browser flow, with PKCE, back to Calomir) or `deviceUrl` (the device flow, RFC 8628). `authorizeParams` are fixed extras for the authorize address (they can't replace the client, redirect, state or PKCE). `clientAuth` says how the app authenticates at the token endpoint: `post` (in the form, the default) or `basic`. The secret is a `key` placed as the service needs, usually `"header": "Authorization", "format": "Bearer {secret}"`: Calomir puts the access token there, refreshed when it's within a minute of running out. The package review shows the provider and the scopes.
  - `whoAmI` (optional): `{ "action": "me", "id": "id", "linkKinds": ["tautulli"] }`: after someone signs in, Calomir calls `action` (a read of this service that needs no id, keeping `id`) as them and links the account id it gives on the widget's services of `linkKinds`. With a `signInFlow`, leave out `action` and `id`: the flow says who signed in (their Plex account id, which Tautulli also uses; their Jellyfin user id).
- **`testPath`** on each service, or a read action of it with no `{name}` path parameters and no item id in its body: every secret is tested before it's saved, so a package with a service that has neither is refused. `testPath` is a GET answered with JSON; without it, Calomir calls the first such action with safe values (a date range of the next week, an enum's first value, an integer's minimum, false) and checks the answer is what the action's `format` expects. A 401 or 403 says the service refused the credential.
- **`perUser`** on the `services` setting (optional): `{ "kinds": ["ics"], "max": 5 }` lets people add their own sources of those kinds (up to `max` each), where an admin allows them. The widget sees them in `init.services` with `personal: true`.
- **`sharedStorage`** (optional): `{ "size": 16384, "purpose": "The household's chore list." }`. Turns on storage shared by everyone who sees the widget (see [Storage shared by everyone](#storage-shared-by-everyone)); `size` is 1 KB to 1 MB. The widget uses `host.sharedStorage` from the SDK (1.2.0): `available`, `writable`, `get`, `set`, `remove` and `keys()` (`{ keys, used, size }`).
- **`storage`** (optional): `{ "perUser": 65536, "purpose": "Your sources and last view" }`. Turns on per-person storage; `perUser` (1 KB to 1 MB) is the recommended limit in bytes, which admins start from, and `purpose` is shown in the package review and the editor. The widget uses `host.storage` from the SDK: `available`, `get(key)`, `set(key, value)`, `remove(key)` and `keys()`. Keys are 1 to 64 letters, digits, `.`, `_` and `-`; values are JSON. A write over a limit fails with code `storage_full` and changes nothing.
- **`links`** (optional): `https://` prefixes ending in `/` that the widget may open with `host.openLink(url)`, besides its services' own addresses, e.g. `["https://www.imdb.com/title/"]`. Calomir opens an allowed link in a new tab from its own route (`/api/widgets/<id>/open`), which checks the link for that viewer and redirects without a referrer; the new tab has no access back to Calomir, and the widget's sandbox is unchanged. Only `http(s)` links without user names or passwords are opened; the package review lists the prefixes. When an allowed link is under the address of a menu app the viewer has, and that app opens in a frame (and its site allows framing), the link opens in that app's frame instead of a new tab: a widget's link to a show in Sonarr opens your Sonarr frame on that show. The page to load is kept in memory, never in Calomir's address bar, so a crafted Calomir link can't make a framed app load a page of its choosing; reloading Calomir shows the app's own address again.
- **`settings`:** what administrators fill in.
  - Types are `number`, `boolean`, `text` (up to 10,000 characters), `enum` (up to 100 options), and one `services` list (entries of the kinds named, up to 50). A manifest has up to 50 settings and 100 actions.
  - Plain settings are passed to the widget. Service entries are passed as `{ id, name, kind }` only.
- **`actions`:** the only calls the widget can make. Each says what it sends, what the widget may choose in it, and what comes back.
  - `access`: `read` (the default) or `write`. A write is only for signed-in viewers in groups allowed to change data, and is never cached. A read is a `GET` (or a WebDAV `PROPFIND` or `REPORT` with `xml`, for CalDAV), which HTTP says changes nothing, or a `POST` for services that answer reads by JSON-RPC or XML-RPC (Transmission, Deluge, rTorrent), as long as the widget only picks values within bounds in its body. A `POST` into which the widget writes `text`, `names`, `keys` or an `object` could do anything the service allows, so Calomir refuses to call it a read: declare it a write. Mark any call that changes data as a write, `GET`s included for services like SABnzbd that change things with them.
  - `path`: fixed, as the service spells it: `/`, letters, digits, `-._~!$&'()*+,;=:@` and `%XX` escapes (`/v1/items:batchGet`), never with a `.` or `..` segment, plain or escaped, and never a query. An empty path (`""`) calls the service entry's address itself, for services whose address names the resource (a Home Assistant calendar's `/api/calendars/<entity>`). `{name}` stands where a value from `pathParams` goes, alone in a segment or inside one (`/items/{id}.json`, `/v1/{name}:get`). The widget passes them with `host.call(action, service, { path: { … } })`.
  - `pathParams`: each an `id` (letters, digits, `-` and `_`, or a whole number; `maxLength` up to 256, default 64), a `name` (any text as one segment, such as `Benchy 0.2mm PLA.gcode`; up to 500, default 200) or a relative `path` (names joined by `/`, such as `parts/.thumbs/Benchy-300x300.png`; up to 1000, default 500, standing alone between `/`s). Calomir encodes names and paths per segment and refuses any segment that's empty, `.` or `..`, or holds `/` (in a name), `\`, `%`, `;` or control characters, before or after Unicode normalization (so `．．` and `／` can't stand in), then checks the filled path again. A `path` reaches anything below the fixed part before it, and the review says so: keep that part as narrow as the service allows.
  - `query`, `body` and `inputs`: the values the call takes, named exactly as the service spells them (any text, sent encoded: `time_range`, `filter[status]`). `body` is JSON (the default) or a form (`"bodyFormat": "form"`, for qBittorrent). `inputs` go inside the body's fixed JSON, where a string is exactly `"{name}"` (JSON-RPC's `"params": ["{hashes}"]`), or into its `xml` template; every input is required and used. Each value has a type:

    | Type | The widget passes | Sent as |
    |---|---|---|
    | `fixed` | nothing: always `value` (up to 4000 characters) | text |
    | `json` | nothing: always `value`, any JSON up to 64,000 characters, with `"{name}"` strings standing for inputs (JSON bodies only) | JSON |
    | `datetime` | an ISO 8601 instant | text |
    | `boolean`, `integer`, `number` | true/false, a whole number, any number (each with `min` and `max`) | the value |
    | `enum` | one of `values` (up to 500) | text |
    | `id`, `ids` | an id like a path's, or a list of them (`max` up to 1000) | a JSON list in JSON; elsewhere joined with `join` (default `,`, qBittorrent's `\|`) |
    | `text` | free text without control characters (`maxLength` up to 10,000, default 200) | text |
    | `names` | a list of such texts, each once | like `ids` |
    | `keys` | a list of such texts, each once, that become keys with the fixed value `each` | in a query, one parameter per name (Moonraker's `?extruder=temperature&temperature_sensor+chamber=temperature`), never one the call declares; in JSON, an object (`{ "extruder": ["temperature"] }`) |
    | `object` | a JSON object (`maxLength` up to 64,000 as JSON, default 4000; finite numbers, keys without control characters, at most 20 levels deep) | JSON bodies only |

    The review marks the open types (`text`, `names`, `keys`, `object`) and relative paths: there the widget writes what it likes, rather than picking within bounds.
  - `xml`: instead of `body`, a fixed XML document for XML-RPC (rTorrent), SOAP or WebDAV: `{ "template": "<methodCall>…<string>{hash}</string>…</methodCall>", "contentType": "text/xml" }` (`contentType` is `text/xml`, the default, `application/xml` or `application/soap+xml`). Each `{name}` is an input, filled in XML-escaped, so a widget only ever supplies values, never markup; lists are joined with their `join`. A template with a DOCTYPE or entity declarations is refused. Answers are usually read with `"format": "xml"`.
  - `headers`: fixed request headers, up to 30, such as SOAP's `SOAPAction`, WebDAV's `Depth` or `trakt-api-version`; names are any HTTP token, values printable ASCII up to 2000 characters. Credentials and the request's own headers (`Authorization`, `Cookie`, `Host`, `Content-Type`, `Accept`, proxy, forwarding and method-override headers, and the header the service's secret or session travels in) can't be set this way, however they're spelled: `_` counts as `-`, since some servers read them alike.
  - `fields`: the answer's fields kept (up to 500); everything else is dropped before the widget sees it. A field is the answer's keys joined by `.`, and a key may be any text (`@odata.count`, `result.status.temperature_sensor chamber.temperature`); write a `.` or `\` inside a key as `\.` or `\\` (`labels.app\.kubernetes\.io/name`, which in JSON is `"labels.app\\.kubernetes\\.io/name"`). Arrays are walked, and a `*` key walks every key of an object, for answers keyed by id (`result.torrents.*.name` for Deluge). Only primitive values and lists of them survive. Fields are spelled the same way wherever a manifest names one (filters, people, `lists`, sign-in `keep` paths).
  - `cacheSeconds`: how long a read's full response is shared on the server, at most 3600.
  - `format`: `json` (the default), `image`, `media`, `status`, `ics`, `feed`, `xml` or `metrics`.
  - With `image`, the response is an image: Calomir checks it by its bytes (never the type the service claims), refuses one over 1 MB or larger than 4096×4096 pixels, and the widget receives a `data:` URL to put in `<img src>`. `accept` lists the types taken: `png`, `jpeg` and `webp` by default; `gif` and `svg` only when listed. An SVG is checked for anything that could run code or load other resources (the same check as icons), and the widget gets the checked file; the package review marks actions that take SVG. Image actions are GET reads with no `fields` or `filters`. Viewers can ask for any image the action's path reaches, not only ones a list showed them.
  - With `media`, the action is a camera, a video or music, as `"media"` says: `"camera"` (the default: a printer's webcam, a public traffic camera), `"video"` (an MP4 or WebM file: a recording, a clip, a media server's direct stream), `"audio"` (a song or other audio file: MP3, AAC, M4A, FLAC, Ogg Vorbis or Opus, WAV, WebM audio, as a music server streams it), `"hls"` (an HLS playlist: a traffic camera's, an NVR's, a media server's) or `"live"` (low-latency fragmented MP4, such as go2rtc's or Frigate's `/api/stream.mp4?src=…`, for RTSP and WebRTC cameras without Calomir transcoding anything). Calomir doesn't fetch it when the widget calls; it answers with an address (`/api/widget-media/…`) for the widget to put in an `<img src>` (a camera, shown live), a `<video src>` (a video) or an `<audio src>` (music). Behind that address:
    - Calomir opens the camera with the service's secret, as for any call, and shares one connection among everyone watching it (closing it 5 seconds after the last leaves). It takes an MJPEG stream (`multipart/x-mixed-replace`), or a camera that only answers with single JPEG or PNG images, which it then asks for again and again (at most twice a second).
    - Only frames whose bytes are a JPEG or PNG, at most 1 MB each, are passed on; anything else the camera sends is dropped. `maxFps` (0.1 to 30, default 10) caps the frames a second each viewer gets, and a slow connection skips frames rather than falling behind.
    - A video or audio file is relayed a byte range at a time (one plain range per request, so seeking works). Calomir checks the file's first bytes (`ftyp` for MP4 and M4A, the EBML header for WebM; for audio also an ID3 tag or MPEG frame for MP3, ADTS for AAC, `fLaC`, `OggS`, and `RIFF`…`WAVE`) before passing anything on, also when the first request is a seek into the middle (it reads the start itself, and remembers the result for an hour), and always answers with its own type for what it found (`video/mp4`, `video/webm`, `audio/mpeg`, `audio/aac`, `audio/mp4`, `audio/flac`, `audio/ogg`, `audio/wav`, `audio/webm`) and `nosniff`, whatever the service says. HLS audio works as HLS video does. A file that doesn't start as one is refused.
    - HLS: Calomir reads each playlist strictly and rewrites it: only the tags a player needs are kept (low-latency parts, I-frame playlists, subtitles, sample-level encryption and anything unknown are dropped), and every address in it (variant playlists, segments, `EXT-X-MAP` init sections, `EXT-X-KEY` AES-128 keys) is resolved against the playlist's own address and replaced by one of Calomir's, tied to the session. Calomir fetches a part only if it's under one of the secret's addresses (or, for an address secret, on its own site): a playlist can't send Calomir, or the secret, anywhere else, so a stream whose segments sit on another site (a CDN) needs that site added to the secret. Segments pass only when their first bytes are MPEG-TS, fragmented MP4 or AAC (at most 50 MB each), keys only when they're 16 bytes, and everything goes out with Calomir's own `Content-Type`. Byte ranges are forwarded. An HLS session counts toward the stream limits while it's been used in the last 30 seconds.
    - Live fragmented MP4 is relayed as it comes, each viewer on their own connection to the service. Calomir checks its box structure in flight: it must start with `ftyp`, and hold only the boxes a fragmented MP4 is made of (`moov`, `moof`, `mdat`, `styp`, `sidx`, `emsg`, `prft`, `free`, `skip`), each within a size (`mdat` up to 16 MB, `moov` and `moof` 1 MB, others 64 KB); the stream ends at the first box that isn't. The media inside passes unread. A `<video src>` plays it, or a Media Source Extensions player fed from the same address.
    - Playing: put a video file's (or live stream's) address in `<video src>`, and music's in `<audio src>`; `host.play(element, address)` (SDK 1.5.0) does either. For HLS, `host.play(element, address, { hls: true, loadHls: () => import("hls.js") })` plays it natively where the browser can, and elsewhere through hls.js, which only then loads from the widget's own package. For such players, a widget's frame may fetch Calomir's media addresses (`connect-src <Calomir's host>/api/widget-media/`), and nothing else; their answers allow any origin (`Access-Control-Allow-Origin: *`, never credentials), since the address is the permission.
    - The address stands for the viewer (the widget's frame can't send their cookies): it's encrypted by Calomir, so it can't be read, made up or changed, and names that viewer, widget, service entry, action and request. Every request through it checks again that the viewer is still signed in and still sees the widget, and a running stream checks every minute: signing out, or losing the group that sees the widget, stops it at once. It works for at most 12 hours; ask for a new one before then. Like anything a widget shows, a widget could pass the address on, but it works only while its viewer's own access does.
    - Limits: each viewer watches at most `MEDIA_STREAMS_PER_VIEWER` cameras and videos at once, each widget shows at most `MEDIA_STREAMS_PER_WIDGET`, and `MEDIA_MAX_MBPS` can cap everything relayed together (see [Environment variables](environment-variables.md)).
    - Media actions are GET reads with no `fields`, `filters` or `people`, on an admin's service entry (not a person's own source, nor a service people sign in to themselves). Path and query values work as for any action, so a widget can choose among a printer's webcams.
  - `scope` (images and media): `{ "action": "items", "id": "id" }` limits the item an image or media call names (its only path value, or the query or path value named by `"value"`) to the ids at `id` in the viewer's own answer of a listing action of the same service, which must need no values and keep `id` in its fields. Calomir calls the listing as the viewer, so its data filters and people view apply: a group that can't see an item listed can't fetch its poster or video by guessing its id. Without a scope, a viewer can ask for any image or media the action's path reaches.
  - With `status`, Calomir doesn't read the response at all. The widget gets `{ up, status, ms }`: `up` is true when the service answered with a status below 500 (a 401 still means it's running), `status` is the HTTP status (redirects aren't followed, so a 302 is reported as such), and `ms` the time until it answered. When nothing answered, `status` is `null` and `error` is `timeout` (after 10 seconds) or `unreachable`. The service's secret is sent as usual, so health endpoints that need a key work. Status actions are GET reads with no `fields` or `filters`; `cacheSeconds` keeps several viewers from checking at once.
  - With `ics`, the response is an iCalendar feed that Calomir parses on the server into events `{ uid, summary, start, end, allDay, location }`:
    - recurrences are expanded (RRULE, EXDATE, changed occurrences), and time zones are applied;
    - only events in the `start`/`end` query range are kept (the next 31 days without one), capped at 1000;
    - all-day events have date-only `start` and `end`; timed ones are ISO instants in UTC, except floating times (written without a time zone, meaning "9:00 wherever you are"), which stay local without an offset (`2030-01-10T09:00:00`), so `new Date(start)` places them in the viewer's own zone;
    - a feed's own time zone definitions (`VTIMEZONE`) apply to that feed only.
    `ics` actions must be GET reads.
  - With `feed`, the response is an RSS (2.0 or 1.0) or Atom feed that Calomir parses on the server into items `{ id, title, link, date, summary, author }`: `date` is an ISO instant (or `""`), `summary` is plain text (HTML tags dropped, at most 1000 characters), and at most 500 items are kept, in the feed's order. List the item fields the widget needs in `fields`. `feed` actions must be GET reads. A feed can take a key or login, or be an address secret (a public feed's plain address, or a private link), as with `ics`. Opening an item's link still needs `links` (or one of the services' addresses).
  - With `xml`, the XML answer is turned into JSON and then kept and filtered like JSON (`fields`, `filters`):
    - element and attribute names lose their namespace prefix and fold other characters into camelCase (`dc:creator` → `creator`, `last-updated` → `lastUpdated`); attributes become keys next to child elements, and an element wins over an attribute of the same name;
    - an element with only text becomes that text; one that also has attributes or children keeps its text under `text`;
    - every value is a string;
    - repeated elements become lists, but a single one doesn't, so name the paths that are always lists in `lists` (`"lists": ["MediaContainer.Video"]`); the `items` of its `filters`, and the `items` of other actions' filters that take their choices from it, count as listed.
    Documents with a DOCTYPE or entity declarations are refused, so no external entities or DTDs are ever read. `xml` actions may be reads or writes, with the same `body` rules as JSON.
  - With `metrics`, the response is a Prometheus text page (`/metrics` from node-exporter, cAdvisor and others). `metrics` names the metrics kept, exactly or as prefixes ending in `*` (`["node_load1", "node_filesystem_*"]`, up to 200), and the widget gets `[{ name, labels, value }]`: `labels` is an object of the sample's labels, and `value` a number, or `"NaN"`, `"+Inf"` or `"-Inf"`. At most 5000 samples are kept; timestamps and comments are dropped. `fields` can trim the samples further (`name`, `value`, `labels.*` or one label like `labels.mountpoint`). `metrics` actions must be GET reads.
  - `filters` (reads only, up to 16): which items each group sees, applied by Calomir to every viewer's answer. Each filter has:
    - `name` (camelCase, unique on the action; `people` is taken by people views) and `label` (its name in *Data filters*). Actions of one service with the same filter name share its rules, so they must have the same `label`, `options` and `unset`.
    - `items`: where the items are, when they aren't the answer itself: a list (`"MediaContainer.Metadata"` for Plex), or a map whose values are the items (`"result.torrents"` for Deluge, keyed by hash). The answer keeps its shape, and a map keeps its keys, with only the shown items. All of an action's filters look at the same `items`.
    - `value`: the item's field the filter looks at: one value (text, a number, or true/false, which rules name as `"true"` and `"false"`), or a list of them (Sonarr's `series.tags`). An item with a list shows when any of its values is ticked. The full path must be in `fields`: `items.value` for a list, `items.*.value` for a map (`"result.torrents.*.label"`).
    - `options`: where the choices come from, one of:
      - `{ "action": "categories", "items": "…", "id": "…", "label": "…" }`: another read action of the same service, without filters, whose answer (or the list or map at `items`) holds them. For a list of objects, `id` and `label` name their fields; a list of plain values gives the values themselves; for a map, the keys (or `id`/`label` inside each value, when given). The fields used must be in that action's `fields` (for a map of keys only, keep something under it, such as `"*.savePath"`).
      - `{ "fromItems": true }`: the values found in the action's own items, when the service has no list of them (Transmission's labels). Calomir calls the action with safe parameter values (the next week for dates, the first choice, the minimum) to find them, so it must need no id.
      - `{ "fixed": [{ "value": "downloading", "label": "Downloading" }, …] }`: a fixed list (states, yes/no), up to 50.
    - `unset` (default `false`): offer **None**, for items whose value is empty (null, `""` or an empty list).

    **All** is always offered. An item is shown when, for one of the viewer's groups (or their own rules), every filter allows it; everything fails closed: when the items aren't where `items` says, or an item's value can't be read, nothing is shown. Values over 80 characters can't be named in a rule, so only **All** shows them. Filters compare values exactly: no calculations, ranges or text matching.
  - `people` (reads only, up to 8): where people appear in the answer, so each viewer sees names as their people view says (see **People** above). Each has:
    - `items`: where the rows are, when they aren't the answer itself. Lists on the way are walked, so `"response.data.rows"` reaches the rows of every stat in Tautulli's home stats. A row can also be a single object (`"session.user"`).
    - `id`: the person's account id in the row, matched against the viewer's linked account.
    - `names`, `images`, `hidden`: the row's fields with the person's name (replaced by a made-up name, the same one for the same person within one answer, also used for `id`), their picture (emptied), and anything else that identifies them, such as an address or email (emptied).
    - `accounts` (optional): `{ "action": "users", "items": "response.data", "id": "user_id", "label": "friendly_name" }`, a read action of the same service, without filters or people, that lists its accounts for admins to link. Viewers can't call it: it would show everyone's names. With `"email": "email"` (the field holding each account's email), admins can also **Link by email**.

    Every path (`items` + the field) must be in `fields`. Calomir applies data filters first, on the real values, then the people view. A row whose `id` can't be read is treated as someone else's; anything at `items` that isn't a row or list is emptied. Fields not named here stay as they are, so check that the kept `fields` don't name people elsewhere: the package review lists each action's people fields.
- **`streams`** (optional, up to 10): live updates, for services that push changes over a WebSocket or server-sent events, so the widget shows them at once instead of asking every few seconds. Calomir holds the connection, one per widget, service entry and stream, shared by everyone looking at that widget, opened when the first of them starts watching and closed 30 seconds after the last stops. It never passes on what the service sends: it tells the widget only that the stream's actions changed, and the widget calls them again as usual (fields kept, filters, people views, and a fresh answer rather than the cache). Each stream has:
  - `name`, and the `service` kind it connects to (an admin's entry, with its secret; not a service people sign in to themselves, nor one using HTTP Digest).
  - `protocol`: `websocket` (`ws://` or `wss://`, as the service's address is `http://` or `https://`) or `events` (server-sent events). The secret travels as it does for calls: in its header or query, or the sign-in's session.
  - `path`: fixed, added to the service's address like an action's.
  - `send` (WebSocket only, up to 10): JSON messages sent once connected, such as a subscription. `"{secret}"` inside a string stands for the key, for services that sign in over the connection (Home Assistant's `{ "type": "auth", "access_token": "{secret}" }`); only for a key secret, and it goes nowhere but that service's connection.
  - `changes` (optional): which messages mean a change: those whose `field` holds one of `values` (`{ "field": "method", "values": ["notify_status_update"] }` for Moonraker, which also sends a status line every second). A WebSocket message is its JSON (or its text); a server-sent event is `{ "event": its name, "data": its JSON or text }`. Without it, every message is a change; one over 1 MB always is.
  - `refresh`: the read actions of the same service a change refreshes.
  - `minSeconds` (0.25 to 3600, default 1): the widget hears at most one change per this many seconds; the last change of a burst always gets through.

  Calomir reconnects a dropped stream (after 1 second, then longer, up to a minute), reconnects every hour anyway, and tells widgets after a reconnect, since they may have missed something. The review lists each stream, and a new or changed one needs approving again.
- **`ui`:** the widget's frame on Home.
  - `entry`: the page it loads. `minHeight` (default 160): the height it starts at, before it reports its own.
  - `width` (optional, default `"normal"`): the room it would like: `"normal"` (one column), `"wide"` (two) or `"full"` (the whole row, for a month grid or a row of posters). Home caps it at the columns that fit, so a phone always has one.
  - `widthBy` (optional): the width per option of one choice (`enum`) setting, such as a calendar that's full width in month view and one column as a list: `{ "setting": "view", "widths": { "month": "full", "list": "normal" } }`. Options it doesn't list use `width`.
  - `maxHeight` (optional, 120–4000, at least `minHeight`): where it stops growing; beyond it the frame scrolls (desktops, tablets) or folds behind **Show more** (phones). Keep reporting the full height with `autoResize()`.
  - The admin can override the width and maximum height per widget (**On Home** in its Setup tab). Lay out for the room you actually get with the SDK's `host.onSize()`.

### The SDK (`@diademwom/calomir-widget-sdk`)
The SDK is published on npm as [`@diademwom/calomir-widget-sdk`](https://www.npmjs.com/package/@diademwom/calomir-widget-sdk), under the MIT licence, so widgets can use any licence. Its source is `widget-sdk/` in this repository. The quickest start is the [widget template](https://github.com/Shalar/calomir-widget-template), which builds the zip Calomir installs.

```ts
import { connect } from "@diademwom/calomir-widget-sdk";

const host = await connect();                 // waits for Calomir's start-up data
host.autoResize();                            // keeps the frame as tall as the content
const { settings, services, locale, readonly } = host.init;
const episodes = await host.call("episodes", services[0].id, { query: { start: new Date().toISOString() } });
```

- **Theme:** `connect()` applies the viewer's theme as CSS custom properties (`--color-surface`, `--color-text-primary`, and so on, as in [themes.md](themes.md)) plus `data-mode`.
- **Language:** the `locale` is the viewer's language (`en`, `de`, …).
- **Live updates:** `const stop = await host.live("printer", service.id, () => refresh())` calls `refresh` each time the stream says its actions changed (SDK 1.4.0). It fails with `CallFailed` if the stream can't be watched. Keep a slow poll too, as a fallback: a refused or dropped stream just stays quiet.
- **Room:** `host.onSize(({ width, height, band }) => …)` reports the frame's size now and whenever it changes; `band` is `"narrow"` (one column, and always on a phone), `"medium"` (from 560px) or `"wide"` (from 960px). Switch layouts by it: a list when narrow, a grid when wide.
- **Content Security Policy:** under the widget CSP, inline `<script>` doesn't run. With Vite, set `build.modulePreload.polyfill: false`, as in `vite.widgets.config.ts`.

The protocol (`calomir-widget/1`, in `widget-sdk/protocol.ts`) is plain `postMessage`:
- The widget sends `ready`; Calomir answers with `init`.
- The widget sends `call`; Calomir answers with `result`.
- The widget sends `resize`.
- The widget sends `live` (answered like a call) and `liveStop`; Calomir posts `changed` for a stream it watches.

Calomir only posts to a widget what it asked for (answers, and `changed` for streams it watches); a theme or language change restarts it. If a widget doesn't say `ready` within 10 seconds, Home shows "This widget didn't start" with a retry button. Other widgets aren't affected.

### The calendar
- **Source:** [diademwom/widgets](https://github.com/diademwom/widgets), published in the [Rawn](https://github.com/diademwom/Rawn) repository (enable it under Settings → System → Repositories, then install the Calendar under Settings → Widgets → Installation). Calomir's tests use a copy of its package in `test/fixtures/widgets/calendar/`.
- **API:** it uses Sonarr's and Radarr's `/api/v3/calendar` and `/api/v3/tag`, and Lidarr's `/api/v1/calendar` (albums, with the artist's tags for data filters) and `/api/v1/tag`, and Home Assistant's `/api/calendars/<entity>` (timed events have `start.dateTime`, all-day ones `start.date`). These are checked against Sonarr 4.0.20, Radarr 6.4.4 and Lidarr 3.1.6 by `npm run arr:up && npm run test:arr`.
- **Views:** **Month**, **Week**, **Day** and **List**, with previous/next and **Today**. The admin chooses the view it opens on (*Opens on*, month by default) and how many days the list shows; a viewer's switch lasts until the page reloads. Weeks start on the viewer's locale's first day.
- **Colours:** each release is coloured by status, with a legend under the calendar:
  - **Downloaded** (green, the theme's success colour): the episode or movie has a file, or the album has all its tracks.
  - **Missing** (red, the danger colour): it's out (aired or released) and monitored, but there's no file.
  - **Not out yet** (blue, the info colour): monitored and still to come.
  - **Unmonitored** (grey): Sonarr, Radarr or Lidarr isn't monitoring it (only listed when *Include unmonitored* is ticked).
- **Narrow spaces:** the calendar is a wide widget (it takes Home's full width). When it's still narrow, as on a phone, the month shows a coloured dot per release and tapping a day opens that day; the week lists its days one under another.

## Linked accounts
Where a service lets each person sign in themselves (see [Services people sign in to themselves](#services-people-sign-in-to-themselves)), prefer that: the service checks who they are. Otherwise, a user's account on a widget's service is linked by an administrator: with `widgets.manage` under the widget's **Data filters** (**Linked accounts**, `/api/admin/widgets/:id/linked-accounts`), or with `users.manage` through `/api/admin/users/:id/linked-accounts`. Users can't link themselves, so nobody can claim someone else's account, and an account is linked to one person per service entry (linking it again moves it). People views use the links for **Self and anonymous**. The account id isn't written to the audit log.

Where the widget's account list says each account's email, **Link by email** (in the same Linked accounts section) links everyone whose email matches exactly one account. It only uses emails Calomir trusts: ones it confirmed (a link sent to the address) and ones the person's sign-in provider vouched for at their last sign-in (it sent `email_verified: true`, or the provider has "Trust this provider's email addresses" on). An address the provider calls unverified doesn't count, it's checked at each sign-in, so a single sign-on user's address saved before this check existed counts once they sign in again. It only fills gaps, never replacing a link from a person's own sign-in or an admin, and skips any email that's on several accounts or several people's. Each use is recorded in the audit log. Run it again after adding people.

## Packages from repositories
Packages can also be installed and updated from signed package repositories (Settings → Widgets → Installation → From repositories); they still need reviewing and approving like an upload. Each package records the repository it came from (`sourceRepo`, empty for uploads) and its zip's `sha256`. See [repositories.md](repositories.md).
