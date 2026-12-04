# Package repositories

A package repository offers widget packages and themes that administrators install and update with one click. It works like a Linux package repository: a folder of static files on any https site, with a signed list of what's in it. Calomir hosts nothing and runs no code from the repository on the server.

A new Calomir lists one repository, [Rawn](https://github.com/diademwom/Rawn), which offers the Calendar widget and Calomir's default theme. It's **disabled**: Calomir doesn't contact it until an administrator enables it, and it can be removed like any other.

Repositories use the gemstone repository format of [@diademwom/repo-client](https://github.com/Shalar/repo-client), which other apps share. One repository can offer several kinds of gemstone (themes, icon packs, widgets and more). Calomir installs **widgets** and **themes** from it, and skips any other kinds without complaint.

## Using a repository (administrators)

1. **Settings → System → Repositories** (needs `settings.manage`) → **Add repository**. Enter the two things the publisher gives you:
   - the **index address**: the https address of the repository's `index.json`;
   - the **public key**: `ed25519:` followed by 44 characters.

   Calomir fetches the index and its signature and checks them before saving anything. To use Rawn instead, choose **Enable** next to it: that checks it exactly the same way, and it stays disabled if the check fails. The key and the repository's id are kept from then on, so the repository can't swap them later. Only add repositories whose publisher you trust: whatever their key signs is offered for install.
2. **Settings → Widgets → Installation** (needs `widgets.manage`) and **Settings → Appearance → Themes** (needs `appearance.manage`) list what the repositories offer under **From repositories**. Each item offers one of these:
   - **Install**: it isn't installed yet.
   - **Update**: a newer version of something installed from that repository.
   - **Replace**: something with the same name came from elsewhere. Calomir asks first.

   The built-in theme can't be replaced. A gemstone that needs a newer Calomir shows **Needs Calomir x.y.z or later** and can't be installed.
3. A widget from a repository is installed like an upload: it stays off until you review and approve it, and every new version needs approving again before its widgets can call anything. A theme goes through the same theme checks as an upload.

The **Refresh package repositories** job (daily by default, under Settings → System → Jobs) fetches every enabled repository's index again so new versions show. It never installs or updates anything by itself. **Refresh** on a repository does the same at once. **Disable** stops Calomir from contacting a repository and hides what it offers, without forgetting it; enabling it again fetches and checks its index first. Removing a repository leaves what was installed from it installed, but no longer offers updates for it.

### What Calomir checks

- **Signature first:** `index.json.sig` must be an Ed25519 signature of the exact bytes of `index.json`, made with the pinned key. Nothing in an unsigned or wrongly signed index is read. Calomir stores the exact signed bytes and checks them again whenever it loads them.
- **Freshness and identity:** an index is refused if it is past its `expiresAt`, if its `updatedAt` is older than the last index accepted from that repository, or if it names a different repository id than the one pinned when it was added. This stops a repository, or anyone between you and it, from replaying an old list to roll you back to a version with known problems. A refresh that fails keeps the last good index and shows why on the Repositories page.
- **Each download** is fetched from a path inside the repository's folder, on the same site. It must match the `size` and `sha256` in the signed index. Then the package goes through the same strict reader as an upload, and must be the id and version the index says.
- **Fetching:** https only, no cookies or credentials, no redirects (give the final address), a time limit and size limits. The index is limited to 1 MB, widget packages to 2 MB and theme bundles to 6 MB. Calomir sends only a generic client name, nothing about your instance.

### Upgrading from 1.1.0-alpha.1

1.1.0-alpha.1 used an earlier index format (`calomir-repository/1`). Upgrading removes repositories added in that format, so add them again once their publishers have republished. Widgets and themes installed from them stay installed. They show **Replace** until you install them again from the re-added repository.

The Calendar widget no longer ships with Calomir. Calendar widgets on Home keep their settings but show nothing until you install the Calendar again: enable Rawn (it isn't listed on an upgraded instance, so add it with the address and key from its [README](https://github.com/diademwom/Rawn)), then **Replace** the Calendar under Settings → Widgets → Installation and approve it.

## Publishing a repository

Use [@diademwom/repo-client](https://github.com/Shalar/repo-client). Its `examples/repository` folder is a template with a GitHub Pages workflow:

```
repository.json                    id, name, maintainer, and how many days a signed index stays valid
packages/widgets/<id>/             a widget package: manifest.json and ui/ (what you'd zip for an upload)
packages/themes/<id>/              theme.json, optional images, and gemstone.json (version, title, description)
.github/workflows/publish.yml      builds, signs and deploys to GitHub Pages on every push and weekly
```

1. Run `npx @diademwom/repo-client keygen`. Store the private key as the repository secret `DIADEM_REPO_KEY` and never commit it. Publish the public key next to your repository's address.
2. In the repository's Settings → Pages, set the source to **GitHub Actions**.
3. Add packages under `packages/` and push. Your index address is `https://<user>.github.io/<repository>/index.json`.

Raise a package's version to publish an update: in its `manifest.json` for a widget, or in its `gemstone.json` for a theme. To require a minimum Calomir version, add `"requires": { "calomir": "1.1.0" }` to `gemstone.json`. A widget also says it in its `manifest.json`, which Calomir checks when installing; put the same value in `gemstone.json` so the index marks the widget for older Calomirs. The weekly run renews the expiry, so keep the workflow on. If it stops, Calomir refuses the index once it expires (30 days by default) until a new one is signed.

The index format and every check are documented in repo-client's [docs/FORMAT.md](https://github.com/Shalar/repo-client/blob/main/docs/FORMAT.md).
