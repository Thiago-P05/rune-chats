# Side chat for OpenCode Rune

**Two projects, two chats, one window.** Keep a second chat in its own column, with any project and session, while you work in the main one. Or fork the thread you are in and ask beside it, so the question stays out of the conversation.

## The second chat

- **Any project.** Its list groups your sessions by project; continue one, or start a new one in any folder.
- **It stays.** Change tabs or restart the app: the chat and the column's width are where you left them.
- **Open beside.** From a session's menu, the side panel's + menu or `Ctrl+Alt+D`.
- **Swap.** One button trades it with the main chat.
- **Answer there.** Questions and permission requests from the agent are answered in the column.

## Side chats

- **Fork, not reply.** The side chat is a copy of the session at the moment you open it. What you ask there never goes back to the main thread.
- **A real session page.** Timeline, composer, agent and model pickers, Add for context, Send and Stop: the same furniture as a normal chat.
- **Beside the thread.** It lives in the side panel of the session it came from, so you can read both at once.
- **The main thread keeps working.** The fork is a separate session in the OpenCode server; the original continues untouched.
- **Start where you are.** Ask in side chat from a message's menu, a session row, or the composer's + menu; the fork stays out of the session list without being archived.

## Install

```sh
opencode plugin add github:anak1n-twelf/rune-sidechat#main
```

With `#main`, OpenCode Desktop checks for updates at startup and every 24 hours, installs a newer commit and reloads the plugin; if the new version fails to load, the previous one stays installed. Without `#main`, run `opencode plugin update`. Remove the package with `opencode plugin remove github:anak1n-twelf/rune-sidechat#main`.

Side chat is GUI only: the package has no server part. On first start, confirm Side chat when OpenCode Rune asks for its capabilities. If the tab does not appear, enable **Side chat** in **Settings › Extensions › Plugins** and reload it there or restart the app.

Before installing the package, remove any zip copy or manual copy of `sidechat` (for example `%APPDATA%\rune-opencode\plugins\sidechat`). If both are present, Rune loads the local folder (Plugins shows it as Installed with that path) and the package is not what runs, so updates do not reach it until the local copy is removed. The package installs into OpenCode's package cache; the dock's chat and width live in Rune's plugin data folder, outside the package, so updates keep them.

### Manual install (zip)

1. Copy this folder into the Rune plugins folder:
   - Windows: `%APPDATA%\rune-opencode\plugins\sidechat`
2. Open **Settings › Extensions › Plugins** and enable **Side chat**.
3. Reload the app if the tab does not appear.

`dev/update.ps1` in the repository is for these zip installs only: it downloads the latest release zip and replaces that folder. It refuses to replace a junction and refuses to run while Side chat is installed as a package.

Requires OpenCode Rune 1.22 or later (plugin API contract 1.22). The plugin ships the `.js` modules that Rune dev-1391 and later load. The `.luau` tree was removed on 2026-12-08.

On Rune 1.1.1 and later, enabling the plugin asks you to approve the `server-write` capability: it is needed to fork or create sessions, send prompts, answer questions, switch models and stop or hide the side chat on the OpenCode server. Reading sessions and models, copying text and the UI need no privileged capability.

## Privacy

The plugin talks only to the OpenCode server the app is already connected to. Nothing is sent anywhere else, and it keeps no data of its own beyond which chat the column shows and its width.

## License

MIT. See [LICENSE](LICENSE).
