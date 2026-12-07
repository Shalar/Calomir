# Running Calomir

The work Calomir does on a schedule, and keeping it up to date.

## Background jobs

**Settings → System → Jobs** (the `settings.manage` permission) lists the work Calomir does on a schedule: for each job, how often it runs, whether it's on, how its last run went and when it runs next, with a **Run now** button. Only one Calomir runs a given job at a time, even when several containers share a database (a lease in the database). A failed run is shown on the page and in the server log, and never stops Calomir. Runs and changes are in the audit log.

- **Refresh the icon cache** (weekly by default) fetches menu icons and the logo from other sites again, so changed favicons and icon sets show. If a site can't be reached, the cached copy is kept.
- **Refresh package repositories** (daily) fetches every package repository's signed index again, so new widget and theme versions show. It never installs anything by itself.
- **Check for updates** (daily) asks GitHub whether a newer Calomir is out on your release channel. It sends only a request for the list of releases, with nothing about your instance. Switch it off to stop all such requests.

## Updates

**Settings → System → Updates** shows the running version and the newest release on the channel you choose, with its release notes and the image to pull (`ghcr.io/shalar/calomir:<version>`). Admins with `settings.manage` also get a short notice when an update is out, which they can dismiss. Calomir never updates itself.

| Channel | Includes | For |
|---|---|---|
| Stable | Full releases (`v1.2.3`) | Everyone |
| Semi-stable | Also betas and release candidates (`v1.3.0-beta.1`, `v1.3.0-rc.1`), which are feature-frozen | People who want the next release early |
| Cutting edge | Also alphas and work in progress (`v1.3.0-alpha.1`) | Testers |
