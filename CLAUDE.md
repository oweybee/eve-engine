# eve-engine: notes for coding agents

The MaxEdge engine (GitHub Actions + Supabase). The site is eve-frontend, and
its CLAUDE.md holds most of the product rules this engine feeds.

## Prove it works before you say it works

- After any change, run the `verify` skill (`.claude/skills/verify/`): `npm test`,
  a dry run for anything that writes or posts, then read the rows it produced.
- `.claude/skills/verify/feature-map.md` maps every workflow to its scripts and
  every rule to its module and test. Update it in the same change.
- Never run `postToX*`, `postToDiscord` or any other poster without `DRY_RUN=1`.

## When you correct an agent twice for the same thing

Don't add another line here. Make it a test that fails.
