<p align="center">
  <img src="./assets/prod/t3-black-web-icon-192x192.png" width="80" height="80" alt="Clankmate icon" />
</p>

<h1 align="center">Clankmate</h1>

<p align="center">A personal fork of T3 Code with one place to manage agent skills, and no telemetry.</p>

> **Clankmate is an unofficial fork.** It is not affiliated with, endorsed by, or supported by T3 Tools, Inc. T3 Code is a trademark of T3 Tools, Inc. Clankmate builds on the MIT-licensed T3 Code source; the official project lives at [pingdotgg/t3code](https://github.com/pingdotgg/t3code). Please report problems with this fork here, not upstream.

## What is different from T3 Code

- **Skills manager.** `pnpm skills` opens a terminal UI that shows which skills Claude Code, Codex, agy and Pi load, keeps one copy of each in `~/.agents/skills`, and fixes broken links, duplicates and drifted copies. See [apps/skills](./apps/skills/README.md).
- **No telemetry.** Product analytics, crash reporting, relay tracing and remote feedback are removed. Nothing reports usage, identity or traces anywhere. Local diagnostics and the local trace file stay.
- **Own branding.** Clankmate has its own name and icons.

Everything else follows upstream, which this fork merges regularly.

## Run it

Requirements: Node (see `engines` in `package.json`), pnpm, and the agent CLIs you want to use.

```sh
pnpm install
pnpm dev:desktop     # desktop app in development
pnpm dev             # server and web app
pnpm skills          # skills manager
```

Build the macOS app with `pnpm dist:desktop:dmg:arm64`. The build has no update feed, so it never replaces itself with an upstream release.

Clankmate keeps its data in `~/.t3`, the same folder as T3 Code, so the two share projects and threads. Run one at a time.

## Keeping up with upstream

```sh
git fetch upstream
git merge upstream/main
pnpm rebrand          # re-applies the Clankmate name to strings upstream added or changed
```

## License

MIT, as in [LICENSE](./LICENSE). The license covers the source code only. See [TRADEMARK.md](./TRADEMARK.md) for T3 Tools, Inc.'s trademark policy, which is why this fork uses its own name and icons.
