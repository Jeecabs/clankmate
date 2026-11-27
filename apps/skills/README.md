# Skills manager

One place to see and change which agent skills Claude Code, Codex, agy and Pi load.

```sh
pnpm skills            # open the manager
pnpm skills doctor     # report problems without changing anything
```

To run it from anywhere, link the entry point onto your PATH:

```sh
ln -s "$PWD/apps/skills/src/bin.ts" ~/.local/bin/t3-skills
```

## How it keeps one copy

Every skill lives once in `~/.agents/skills`. Each tool reaches it in the way that tool supports:

| Tool   | Reads                                       | Turning a skill off                                     |
| ------ | ------------------------------------------- | ------------------------------------------------------- |
| Claude | `~/.claude/skills`                          | removes its link                                        |
| agy    | `~/.gemini/config/skills`                   | removes its link                                        |
| Codex  | `~/.agents/skills` and `~/.codex/skills`    | adds `[[skills.config]] name = … enabled = false`       |
| Pi     | `~/.agents/skills` and `~/.pi/agent/skills` | adds `-~/.agents/skills/<name>` to `skills` in settings |

Codex and Pi already read `~/.agents/skills`, so a link in their own folder makes them load a skill twice. `doctor --fix` removes those links. Gemini CLI (`~/.gemini/skills`) and the Antigravity app (`~/.gemini/antigravity/skills`) show up as extra columns when their folders exist.

Nothing is deleted. Removed folders go to `~/.agents/.t3-skills/trash`, every change is recorded in `~/.agents/.t3-skills/journal.jsonl`, and `u` in the manager or `t3-skills undo` reverses the last one, even from an earlier session.

Try it on a copy first with `--home <dir>`, which treats that folder as your home.
