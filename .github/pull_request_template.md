<!--
Thanks for contributing to FeverDream!
Keep PRs focused. Security vulnerabilities must NOT be reported in public PRs/issues — see docs/SECURITY.md.
-->

## Summary

<!-- What does this change and why? Link related issues with "Closes #123". -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / cleanup
- [ ] Documentation / website
- [ ] CI / packaging / release

## How has this been tested?

<!-- Commands run, manual steps, platforms tested. -->

- [ ] `npm run typecheck`
- [ ] `npm test` (or `npx vitest run`)
- [ ] `npm run build:desktop` (if app code changed)
- [ ] `npm run build --workspace=@feverdream/site` (if site/docs changed)
- [ ] Manually verified UI / behavior (describe below)

## Checklist

- [ ] No secrets, tokens, certificates or personal data added to the repo.
- [ ] No new telemetry, analytics or remote code loading introduced.
- [ ] Changes to crypto/vault/sync include tests and do not weaken the threat model (`docs/THREAT_MODEL.md`).
- [ ] Docs updated if behavior, config, mods format or setup changed.
- [ ] Platform-specific behavior considered (macOS / Windows / Linux).
