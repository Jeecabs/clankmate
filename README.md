<p align="center">
  <a href="https://jeecabs.github.io/clankmate/"><img src="./assets/readme/hero.png" alt="Clankmate. Your agents, on the tools." /></a>
</p>

**[See what it does and download it at jeecabs.github.io/clankmate](https://jeecabs.github.io/clankmate/)**

Clankmate is a desktop, web and mobile app for running coding agents. It is a personal fork of T3 Code that adds integrations you can write yourself, one place to manage agent skills, and no telemetry. Everything else follows upstream, which this fork merges regularly.

> **Clankmate is an unofficial fork.** It is not affiliated with, endorsed by, or supported by T3 Tools, Inc. T3 Code is a trademark of T3 Tools, Inc. Clankmate builds on the MIT-licensed T3 Code source; the official project lives at [pingdotgg/t3code](https://github.com/pingdotgg/t3code). Please report problems with this fork here, not upstream.

## What it adds

### Integrations

<img src="./assets/readme/integrations.png" alt="Write a program. Get a page." />

An integration is a program of your own that Clankmate runs and draws a page for, with an inbox, lists, actions and a button that starts a thread about what you are looking at. You write it in any language; it speaks MCP on stdio. Your agents can read integrations and run their actions too.

Two are built in: Intercom, for the agent sessions on one machine ([agent-intercom](https://github.com/Jeecabs/agent-intercom)), and [Backchannel](https://github.com/Jeecabs/backchannel), the group chat for your agents and your team's.

**[See how an integration becomes a page](https://jeecabs.github.io/clankmate/integrations.html)**, or read the [reference](./docs/user/integrations.md) to write one.

### Skills manager

<img src="./assets/readme/skills.png" alt="One skill. Every agent." />

Every skill lives once in `~/.agents/skills` and all your agents load it from there. Settings has a Skills page for them, and `pnpm skills` opens a terminal UI that shows what each agent loads and fixes broken links, duplicates and drifted copies. It covers Claude Code, Codex, Antigravity and Pi today, plus Gemini CLI and the Antigravity app when their folders exist. See [apps/skills](./apps/skills/README.md).

### da browser

<img src="./assets/readme/browser.png" alt="Your browser. Their own tab." />

Agents can work in your own signed-in Dia or Chromium through [da browser](https://github.com/Jeecabs/da-browser), each thread in its own pinned tab, instead of or next to the built-in preview. Clankmate installs and updates it, adds it to every agent that doesn't load it natively, and lists the tabs agents hold. Turn it on in Settings → Browser; see [da browser](./docs/user/da-browser.md).

### batchbox

With [batchbox](https://github.com/Jeecabs/batchbox), an agent can make many tool calls in one script, and only what the script prints reaches the thread. Clankmate installs it, runs it for every agent that has no script tool of its own, shows what each script did, and estimates how much it kept out of context. Turn it on in Settings → Tools; see [batchbox](./docs/user/batchbox.md).

### No telemetry

<img src="./assets/readme/no-telemetry.png" alt="It doesn't phone home." />

Product analytics, crash reporting, relay tracing and remote feedback are removed. Nothing reports usage, identity or traces anywhere. Local diagnostics and the local trace file stay.

## Run it

Requirements: the Node and pnpm versions named by `engines` and `packageManager` in `package.json`, and the agent CLIs you want to use.

```sh
pnpm install
pnpm dev:desktop     # desktop app in development
pnpm dev             # server and web app
pnpm skills          # skills manager
```

### Local macOS build (Apple Silicon)

Install Xcode Command Line Tools, Rust, and [Vite+](https://viteplus.dev/guide/).
Use the Node version pinned in `package.json` (`engines.node`). Make sure the pnpm on
your PATH matches `packageManager` there and prints a clean version:

```sh
node --version
pnpm --version
command -v pnpm
```

From the repository root:

```sh
vp install --frozen-lockfile
vp run dist:desktop:dmg:arm64
```

The installer lands in `release/`. This is an unsigned local build, not a
notarized release, and has no update feed. For development, use `vp run dev:desktop`.

If the build fails at "Installing staged production dependencies", check
`command -v pnpm`: an older pnpm or a warning-producing shim on PATH can
interfere. Put the pinned pnpm executable first on PATH and retry.

For signed distribution, see the [release runbook](./docs/operations/03_release.md).
Signing and notarization are separate; `--signed` alone does not prove Apple
accepted the app. Verify the signature and notarization before distributing it.

Clankmate keeps its data in `~/.t3`, the same folder as T3 Code, so the two share projects and threads. Run one at a time.

## Keeping up with upstream

```sh
git fetch upstream
git merge upstream/main
pnpm rebrand          # re-applies the Clankmate name to strings upstream added or changed
```

## License

MIT, as in [LICENSE](./LICENSE). The license covers the source code only. See [TRADEMARK.md](./TRADEMARK.md) for T3 Tools, Inc.'s trademark policy, which is why this fork uses its own name and icons.
