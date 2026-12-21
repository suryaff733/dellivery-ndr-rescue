# Notes for Claude Code

## Commits
- Commit as the repo owner's git identity only.
- Do **not** add `Co-Authored-By: Claude ...` or any other Claude/AI attribution line to commit messages or pull request descriptions.

## Checks before pushing to main
- `npm run typecheck && npm test && npm run eval` must pass.
- Pushing to `main` redeploys the API on Render and the `web/` frontend on Vercel.
