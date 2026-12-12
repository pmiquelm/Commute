# Commute widget — notes for Claude

- **Bump `version` in `script.json` with every change merged to `main`** (semver: patch for fixes,
  minor for new features). The user checks it in Scripting to see whether an update arrived.
- Never commit personal stations or the user's config; it lives only on the phone (`commute-config.json`).
