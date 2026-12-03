# Package repositories

A package repository offers widget packages and themes that administrators install and update with one click. It works like a Linux package repository: a folder of static files on any https site, with a signed list of what's in it. Calomir hosts nothing and runs no code from the repository on the server.

## Using a repository (administrators)

1. **Settings → System → Repositories** (needs `settings.manage`) → **Add repository**. Enter the two things the publisher gives you:
   - the **index address**: the https address of the repository's `index.json`;
   - the **public key**: `ed25519:` followed by 44 characters.

   Calomir fetches the index and its signature and checks them before saving anything. The key is kept from then on, so the repository can't swap it later. Only add repositories whose publisher you trust: whatever their key signs is offered for install.
2. **Settings → Widgets → Installation** (needs `widgets.manage`) and **Settings → Appearance → Themes** (needs `appearance.manage`) list what the repositories offer under **From repositories**, with **Install**, **Update** (a newer version of something installed from that repository) or **Replace** (a package with the same name came from somewhere else; Calomir asks first). Built-in packages can't be replaced.
3. A widget from a repository is installed like an upload: it stays off until you review and approve it, and every new version needs approving again before its widgets can call anything. A theme goes through the same theme checks as an upload.

The **Refresh package repositories** job (daily by default, under Settings → System → Jobs) fetches every index again so new versions show. It never installs or updates anything by itself. **Refresh** on a repository does the same at once. Removing a repository leaves what was installed from it installed, but no longer offers updates for it.

### What Calomir checks

- **Signature first:** `index.json.sig` must be an Ed25519 signature of the exact bytes of `index.json`, made with the pinned key. Nothing in an unsigned or wrongly signed index is read.
- **Freshness:** an index past its `expiresAt` is refused, and so is one whose `generatedAt` is older than the last index accepted from that repository. This stops a repository, or anyone between you and it, from replaying an old list to roll you back to a version with known problems. A refresh that fails keeps the last good index and shows why on the Repositories page.
- **Each download** is fetched from a path relative to the index, on the same site, and must match the `size` and `sha256` in the signed index. Then the package goes through the same strict reader as an upload, and must be the id and version the index says.
- **Fetching:** https only, no cookies or credentials, no redirects (give the final address), a time limit and size limits (index 1 MB, widget packages 2 MB, theme bundles 6 MB). Calomir sends only a generic client name, nothing about your instance.

## Publishing a repository

[examples/repository](../examples/repository) is a template: copy it into a new git repository. It has no dependencies besides Node.js 20 or later.

```
repository.json                 name, and how many days a signed index stays valid
packages/widgets/<id>/          a widget package: manifest.json and ui/ (what you'd zip for an upload)
packages/themes/<id>/           theme.json, optional images, and calomir-package.json (version, title, description)
calomir-repo.mjs                keygen, build, sign
.github/workflows/publish.yml   builds, signs and deploys to GitHub Pages on every push and weekly
```

1. Run `node calomir-repo.mjs keygen`. Store the private key it prints as the repository secret `CALOMIR_REPO_KEY` (Settings → Secrets and variables → Actions) and never commit it. Publish the public key next to your repository's address.
2. In the repository's Settings → Pages, set the source to **GitHub Actions**.
3. Add packages under `packages/` and push. The workflow zips each package, writes `public/index.json` and `index.json.sig`, and deploys `public/`. Your index address is `https://<user>.github.io/<repository>/index.json`.

Raise a package's version (in its `manifest.json`, or `calomir-package.json` for a theme) to publish an update. The weekly run renews the expiry, so keep the workflow on; if it stops, Calomir refuses the index once it expires (30 days by default) until a new one is signed.

You can host the files anywhere else that serves https without redirects: run `build` and `sign` yourself and upload `public/`.

### The index format

```json
{
  "format": "calomir-repository/1",
  "name": "My Calomir packages",
  "generatedAt": "2026-12-01T10:00:00.000Z",
  "expiresAt": "2026-12-31T10:00:00.000Z",
  "packages": [
    {
      "kind": "theme",
      "id": "harbor",
      "version": "1.0.0",
      "title": "Harbor",
      "description": "A calm blue theme with dark and light modes.",
      "path": "themes/harbor/harbor-1.0.0.zip",
      "sha256": "…64 hex characters…",
      "size": 1834
    }
  ]
}
```

- `kind` is `widget` or `theme`; each `kind` and `id` pair is listed once. A widget's `id` and `version` must match its manifest; a theme's `id` is the name it's installed under.
- `version` is `major.minor.patch`. `path` is relative to the index, made of plain segments (no `..`).
- At most 1000 packages; no other fields are allowed.
