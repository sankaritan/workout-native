Follow [AGENTS.md](../AGENTS.md) in the repository root. If you cannot load it, apply these essentials.

- This open-source repository is public on GitHub. Review staged and unstaged changes and new files before handoff. Remove secrets and private data from your changes. Use fictional workout data. Flag existing exposures or files you couldn't inspect without revealing sensitive values or overwriting the user's work.
- Every feature must work in a phone browser. Verify UI changes at phone width. Native platforms are secondary.
- Use strict TypeScript for app code and tests. Write feature tests first. Keep tests outside `app/` and put route tests in the root `__tests__/`.
- Preserve saved plans and workout history across reloads.
- Run `npm test` and `npm run typecheck` before finishing a feature. Run `npm run build:web` for routing, bundling, or web configuration changes.
- Never run `git commit` or `git push`. Leave both to the user.
