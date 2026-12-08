# da browser

[da browser](https://github.com/Jeecabs/da-browser) lets your agents work in your own signed-in Dia or Chromium. Each thread gets its own pinned tab, so several agents can browse at once while you keep using your other tabs. The tab an agent drives glows and shows the Clankmate icon.

The built-in preview browser stays available. You choose which one agents use.

## Turn it on

1. Open **Settings → Browser**. da browser is the first section.
2. Click **Install** next to **Checkout**. Clankmate keeps its own copy of da browser; **Update** pulls the latest.
3. If **agent-browser** says it is missing or outdated, click **Install** or **Upgrade**. It needs npm on the machine.
4. Start your browser with remote debugging. On a Mac:

   ```sh
   open -na "Dia" --args --remote-debugging-port=9222
   ```

   **Browser connection** shows **Listening** once it can reach the browser, and offers the command to copy when it can't.

5. Set **Browser for agents**:
   - **Built-in preview**: agents use the preview browser only. This is the default.
   - **da browser**: agents get da browser's `browser_*` tools, and the preview tools are hidden from them.
   - **Both**: agents get both.

The choice applies to new and resumed agent sessions. Agents that can't use da browser keep the built-in preview.

These settings belong to the environment, so a phone or another computer connected to it changes the same ones. On mobile they are in **Settings → Threads**, above **Preview browser**.

## Agents that bring their own

If Claude Code has the da browser plugin enabled, or Pi lists the da browser package, they load it themselves and Clankmate doesn't add a second copy. Every other agent (Codex, Cursor, OpenCode, Grok, Kiro, fx, Antigravity, and Claude Code without the plugin) gets da browser from Clankmate. Pi needs its own package.

## Quick checks without your login

For local dev pages or public sites that need no sign-in, agents can switch to Obscura, a light headless browser that is signed out. They switch back to your browser when they need your sessions.

## Controlled tabs

**Controlled tabs** lists each thread with a pinned tab: the page it is on, whether it is recording, and whether the tab was closed. **Clean up** stops recordings and releases a thread's tab; **Clean up all** does it for every thread. If you close an agent's tab yourself, the agent opens a new one the next time it browses.

## Skills

da browser ships skills such as `slack` and `derive-client`. **Sync** links them into `~/.agents/skills`, where all your agents load them.

## Advanced

- **Debugging port**: the port your browser was started with, 9222 by default.
- **Pointer movement**: **Human** moves the pointer like a person, **Smooth** is quicker, **Instant** jumps.
- **Mark controlled tabs**: turns the glow and icon on or off.
- **Local checkout**: use your own da browser checkout instead of Clankmate's copy. Clear it to switch back.
