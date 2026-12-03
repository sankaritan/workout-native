# Workout app

Every feature must work in a phone browser. Native iOS and Android support is secondary.

Leave commits and pushes to the user. Never run `git commit` or `git push`.

## Public repository

This is an open-source project on public GitHub. Treat every change as public.

- Keep secrets, credentials, personal details, and real workout, health, or location data out of all changes. Use placeholders and fictional data in examples, tests, logs, and screenshots.
- Before handing off work, review staged and unstaged changes and new files for sensitive information. Remove it from your changes. Respect access restrictions and flag anything you could not inspect.
- If you find sensitive information in existing work, warn the user before publication without quoting it or overwriting their changes.

## Implementation

- Use strict TypeScript for app code and tests. Use `@/` for project imports and `cn()` from `@/lib/utils/cn` to merge NativeWind classes.
- Reuse existing components and patterns. Extract shared code when current callers need the same behavior.
- For new features, write a failing test for the expected behavior before implementing it. For bug fixes, reproduce the failure with a regression test when practical.
- Keep tests outside `app/`. Expo Router treats files there as routes and Jest skips the directory. Put route tests in the root `__tests__/`. Put component and library tests beside the code or in a neighboring `__tests__/` subdirectory.

## Verification

- Run focused tests while developing. Before finishing a feature, run the full suite with `npm test` and check types with `npm run typecheck`.
- For UI changes, run `npm run web` and exercise the affected flow in a browser at phone width.
- For storage or persisted type changes, test that previously saved plans and workout history still load and survive a reload.
- For routing, bundling, or web configuration changes, run `npm run build:web`.
- Report failed checks and anything you could not verify.

## Maintenance

Keep shared agent rules here. See [README.md](README.md) for setup and [package.json](package.json) for commands. Update the README when setup changes.
