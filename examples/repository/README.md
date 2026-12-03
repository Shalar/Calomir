# Calomir package repository template

A template for publishing Calomir widget packages and themes as a signed package repository on GitHub Pages. Calomir admins add it under Settings → System → Repositories with your index address and public key.

1. Copy this folder into a new git repository.
2. Run `node calomir-repo.mjs keygen`. Save the private key as the Actions secret `CALOMIR_REPO_KEY`; publish the public key.
3. Settings → Pages → Source: **GitHub Actions**.
4. Put widgets in `packages/widgets/<id>/` (manifest.json and ui/) and themes in `packages/themes/<id>/` (theme.json, images, calomir-package.json), set the name in `repository.json`, and push.

Your index is then at `https://<user>.github.io/<repository>/index.json`. The workflow runs weekly too, so the signed index never expires while it's on.

To try it locally: `node calomir-repo.mjs build`, then `CALOMIR_REPO_KEY="$(cat key.pem)" node calomir-repo.mjs sign`; the result is in `public/`.

The full guide, with every check Calomir makes and the index format, is [docs/repositories.md](https://github.com/Shalar/Calomir/blob/main/docs/repositories.md). `calomir-repo.mjs` is MIT-licensed; the sample theme is Calomir's Harbor example theme.
