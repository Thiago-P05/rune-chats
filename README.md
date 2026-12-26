<div align="center">

# Side chat

**Two projects, two chats, one window: fork the session you are in and ask beside it, or keep a second chat in its own column.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/anak1n-twelf/rune-sidechat?label=release)](https://github.com/anak1n-twelf/rune-sidechat/releases/latest)
[![OpenCode Rune](https://img.shields.io/badge/OpenCode%20Rune-1.22%2B-6f42c1)](https://github.com/anomalyco/opencode-rune)
[![Platform](https://img.shields.io/badge/platform-Windows-2ea44f)](sidechat/README.md#install)

[Feature tour](#feature-tour) · [Install](#install) · [Install with an agent](#install-with-an-agent) · [Updating](#updating) · [Repository](#repository-layout) · [Docs](#project-docs) · [Español](sidechat/README.es.md)

</div>

Side chat gives a session a second place to be. **Fork side chat** copies the thread you are looking at and opens the copy beside it, so a side question never enters the conversation you are working in. **Open beside** keeps any other session — from any project — in a column at the right edge while the main chat changes tabs.

It is a thin layer over real OpenCode sessions: no second runtime, no database, no server of its own. The fork is a session on the same OpenCode server, hidden from the session list; the original continues untouched.

- **Fork, not reply.** What you ask in the side chat stays there; the main thread never sees it.
- **Two chats, one window.** The column at the right keeps its own project and session while you work in the main one.
- **Answers in place.** The agent's questions and permission requests are answered where you are reading.

## Feature tour

### Fork side chat

**Fork side chat** (`Ctrl+Alt+S`) — from the side panel's + menu, a session's row, a message's menu or the composer's + menu — forks the session at that moment. The fork carries the whole conversation as context and shows only what comes after, in a tab of the side panel, with a composer of its own. The main thread keeps working without ever seeing the question.

### Open beside

**Open beside** (`Ctrl+Alt+D`), or from any session's menu, opens the column at the window's right edge. Its list groups your sessions by project; continue one or start a new one in any folder. The chat and the column's width persist across tabs and restarts, and one button swaps it with the main chat.

### A real session page

The side chat and the column draw the same furniture as a normal chat: timeline, composer, agent and model pickers, Add for context, Send and Stop. Enter sends and Shift+Enter writes a line; while a turn runs, the composer becomes a follow-up.

### Answers in place

Questions from the agent show their options — several answers, your own words and the number keys — where the composer was, and permission requests from subagents show too, in the column or the panel instead of pulling you back to the main thread.

One limit to know: plugin editors are text fields, so pasting an image into the composer does nothing. Use **Add** to attach files instead.

## Install

```sh
opencode plugin add github:anak1n-twelf/rune-sidechat#main
```

With `#main`, OpenCode Desktop checks for updates at startup and every 24 hours, installs a newer commit and reloads the plugin. Without `#main`, run `opencode plugin update`. Remove the package with `opencode plugin remove github:anak1n-twelf/rune-sidechat#main`. Side chat is GUI only: the package has no server part.

On first start, confirm Side chat when OpenCode Rune asks for its `server-write` capability: it is needed to fork or create sessions, send prompts and answer questions on the OpenCode server. The switch is in **Settings › Extensions › Plugins**; use Reload there or restart the app if the tab does not appear. Then open a session and run **Fork side chat** (`Ctrl+Alt+S`) or **Open beside** (`Ctrl+Alt+D`).

**Coming from a zip or manual copy?** Remove `%APPDATA%\rune-opencode\plugins\sidechat` (and any copy enabled with `--plugin-dir`) before installing the package. If a local copy and the package are both present, Rune loads the local `Installed` copy and shows that path in **Settings › Extensions › Plugins**, so the package and its updates are bypassed until the local copy is removed. Never enable the plugin from the profile and from `--plugin-dir` at once.

**Manual install (zip):** download `sidechat-*.zip` from the [latest release](https://github.com/anak1n-twelf/rune-sidechat/releases/latest) and extract it into `%APPDATA%\rune-opencode\plugins` (or clone into `~/.config/opencode/plugins/` or add a local path to `"plugins"` in `opencode.jsonc`), then enable **Side chat** in **Settings › Extensions › Plugins**.

Requirements: **Windows**, **OpenCode Rune 1.22+**. Full guide in [`sidechat/README.md`](sidechat/README.md).

## Install with an agent

Copy this prompt into OpenCode (or any agent with shell access) on the Windows machine. GitHub adds a copy button to the block.

```text
Install the Side chat plugin for OpenCode Rune on this Windows machine.

Source: https://github.com/anak1n-twelf/rune-sidechat (branch main)

1. Check for an old manual copy at %APPDATA%\rune-opencode\plugins\sidechat. If it is a junction or reparse point, stop and tell me: it is a development checkout. If it is a normal folder, stop and ask me before removing it; while both exist, Rune loads the local folder instead of the package, so updates would not apply.
2. Run: opencode plugin add github:anak1n-twelf/rune-sidechat#main
   If opencode is not on PATH, use the opencode CLI shipped with OpenCode Rune.
3. Do not edit other plugins, and do not touch ~/.config/opencode apart from the entry opencode plugin add creates. Do not start, restart or reconfigure Rune. Report the installed version and tell me to confirm Side chat when OpenCode Rune asks for its capabilities, and to reload it in Settings > Extensions > Plugins (or restart Rune) if needed.

If anything fails, stop and show me the error.
```

The agent needs PowerShell and network access; no admin rights.

## Updating

With `#main`, OpenCode Desktop checks for updates at startup and every 24 hours, installs a newer commit and reloads the plugin; if the new version fails to load, the previous one stays running and installed. Without `#main`, run `opencode plugin update`. Remove the package with `opencode plugin remove github:anak1n-twelf/rune-sidechat#main`.

The dock's chat and width live in Rune's plugin data folder, outside the package folder, so updates keep them. Side chat stores no memory or agent files under `~/.config/opencode`.

A zip install is updated by replacing the `sidechat` folder and reloading (**Settings › Extensions › Plugins › Side chat › Reload**). From a checkout, `dev/update.ps1` is for zip installs only:

```powershell
powershell -ExecutionPolicy Bypass -File dev/update.ps1 -Check
powershell -ExecutionPolicy Bypass -File dev/update.ps1
```

It downloads the latest release, backs up the installed folder, replaces it and prints the reload step. It refuses to replace a junction or reparse point (the development setup) and refuses to run while Side chat is installed as a package; use `opencode plugin update` for the package instead.

## Repository layout

| Path | What it is |
| --- | --- |
| `sidechat/` | The plugin: `plugin.toml`, JS modules, locales, README (EN/ES), CHANGELOG |
| `sidechat/init.js` | Window half: side panel, commands, menus, server calls |
| `sidechat/chat.js` | The session page both surfaces draw: timeline and composer |
| `sidechat/dock.js` | The second chat: the column at the window's right edge |
| `sidechat/feed.js` | Draws replies from the server's events |
| `sidechat/model.js` | Pure model: rows, metadata, formatting |
| `sidechat/picker.js` | Agent, model and effort pickers and their flyouts |
| `sidechat/question.js` · `sidechat/answers.js` | Questions and approvals answered in place |
| `sidechat/locales/` | Every user-facing string, in English and Spanish |
| `dev/check.ps1` | Loads the plugin in an isolated Rune instance and prints what the host logs about it |
| `dev/update.ps1` | Downloads the latest release, backs up and replaces the installed plugin |
| `plugin.schema.json` | Schema for `plugin.toml` (editor hint) |
| `.github/` | Issue and PR templates |

## Project docs

- [Manual](sidechat/README.md) — features, install, compatibility and privacy.
- [Security](SECURITY.md) — what the plugin can do, and how to report a vulnerability.
- [Contributing](CONTRIBUTING.md) — license of contributions, locales and the test plan.
- [Code of conduct](CODE_OF_CONDUCT.md).
- [Changelog](sidechat/CHANGELOG.md) — release history, newest first.

## Development

```powershell
powershell -ExecutionPolicy Bypass -File dev/check.ps1 -Only sidechat -Root "$env:TEMP\rune-sidechat-check"
```

Use a different `-Root` per run. The isolated instance replaces the OpenCode background service while it runs, so do not run it from inside the app you are using.

There are no automated UI tests: load the plugin and look at the app. Keep changes small, plain JavaScript on the Psychoscript runtime, and add every user-facing string to both locales.

## License

MIT. See [`LICENSE`](LICENSE).