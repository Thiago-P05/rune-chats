// The chats beside the main one: up to MAX columns at the window's right edge, each with its own project and session
// while the main chat changes tab. A column draws `chat.js`'s page for its session, or a list to pick one from.
// When the window has no room for every column, chats share one, stacked, so none is hidden.

const ui = require("@opencode/ui");
const model = require("./model");

const MIN_W = 320;
const DEFAULT_W = 620;
// A chat another plugin opens starts narrower: its own panel is on show too.
const GUEST_W = 460;
// Chats beside the main one.
const MAX = 3;
// What the main chat keeps, when the window has it.
const MAIN_W = 360;
// With a side panel open: room for it and the sidebar too, or a second column would leave both unreadable.
const SIDE_W = 520;
// Sessions listed under a project until its "Show more".
const SHORT = 4;

const CARD = Object.freeze({
	w: "full",
	grow: 1,
	minH: 0,
	fill: "bg-base",
	border: "border-weak",
	borderWidth: 0.5,
	radius: 10,
	clip: true,
});
const HEADER = Object.freeze({
	w: "full",
	h: 48,
	pl: 8,
	pr: 10,
	gap: 4,
	align: "center",
});
const PLACE = Object.freeze({
	role: "button",
	h: 28,
	px: 8,
	gap: 6,
	radius: 6,
	align: "center",
	grow: 1,
	shrink: true,
	minW: 0,
	hover: "surface-hover",
	press: "surface-press",
});
const PROJECT = Object.freeze({ size: 13, lineHeight: 16, color: "text-faint", noWrap: true });
const TITLE = Object.freeze({
	size: 13,
	lineHeight: 16,
	weight: "medium",
	color: "text-strong",
	truncate: true,
	noWrap: true,
	shrink: true,
	minW: 0,
});
const TILE = Object.freeze({
	w: 16,
	h: 16,
	center: true,
	radius: 4,
	fill: "surface-2",
	border: "border-base",
	borderWidth: 0.5,
});
const TILE_TEXT = Object.freeze({ size: 11, lineHeight: 14, weight: "medium", color: "text-muted" });
const GROUP = Object.freeze({ w: "full", h: 28, pl: 8, pr: 2, gap: 6, align: "center", hoverGroup: true });
const GROUP_NAME = Object.freeze({
	size: 13,
	lineHeight: 16,
	weight: "medium",
	color: "text-strong",
	truncate: true,
	shrink: true,
	minW: 0,
});
const SESSION = Object.freeze({
	w: "full",
	h: 28,
	direction: "row",
	pl: 30,
	pr: 8,
	gap: 8,
	radius: 6,
	align: "center",
	hover: "surface-hover",
	focusable: true,
});
const SESSION_NAME = Object.freeze({
	size: 13,
	lineHeight: 16,
	color: "text-base",
	truncate: true,
	grow: 1,
	shrink: true,
	minW: 0,
});
const NOTE = Object.freeze({ size: 12, lineHeight: 16, color: "text-faint", noWrap: true });
const ICON = Object.freeze({ size: 16, color: "icon-weak" });

const M = {};

/**
 * Where each chat goes in `room` points. Returns columns, left to right: [{ width, panes }].
 * `kept` is what the rest of the window holds on to. Widths asked for shrink together, never under MIN_W; chats that still do not fit are stacked in the last columns.
 */
function arrange(panes, room, kept = MAIN_W) {
	const space = Math.max(MIN_W, room - kept);
	const count = Math.min(panes.length, Math.max(1, Math.floor(space / MIN_W)));
	const columns = [];
	let at = 0;
	for (let index = 0; index < count; index++) {
		const size = Math.floor((panes.length - at) / (count - index));
		columns.push({ width: 0, panes: panes.slice(at, at + size) });
		at += size;
	}
	const asked = columns.map((column) => {
		const width = column.panes[0].width;
		// Until its edge is dragged, a column takes the same share of the window as the main chat.
		const share = Math.min(DEFAULT_W, Math.floor(room / (count + 1)));
		return Math.min(space, Math.max(MIN_W, typeof width === "number" ? width : share));
	});
	const extra = asked.reduce((sum, width) => sum + width - MIN_W, 0);
	const spare = space - count * MIN_W;
	const scale = extra > spare ? spare / extra : 1;
	columns.forEach((column, index) => {
		column.width = Math.floor(MIN_W + (asked[index] - MIN_W) * scale);
	});
	return columns;
}
M.arrange = arrange;
M.MAX = MAX;

/**
 * api: { ctx, t, changed, chatFor, infoFor, serverKey, serverList() -> [{ key, name }], sessionsList(serverKey), refreshList, draftId, render, seen(sessionId), fresh }
 * Returns { add(), fresh(directory, serverKey, seed), open(sessionId, serverKey?), toggle(), swap(), adopt(from, to) }.
 */
function create(api) {
	const { ctx, t, changed } = api;
	const i18n = ctx.GetService("I18n");
	const layout = ctx.GetService("Layout");
	const menu = ctx.GetService("Menu");
	const sessions = ctx.GetService("Sessions");
	const tabs = ctx.GetService("Tabs");
	const toast = ctx.GetService("Toast");
	const workspace = ctx.GetService("Workspace");

	// What the columns show, kept across restarts: { open, panes: [{ k, id?, server?, draft?, width? }] }. `k` (0 to
	// MAX - 1) names a pane while it lives; `draft` is a new session's folder.
	const saved = ctx.GetService("Store").Value("beside", { open: false, panes: [] });
	// Per pane, by `k`: its list is on show over the chat it has, its search and the projects unfolded in it.
	const slots = [];
	for (let k = 0; k < MAX; k++) {
		const slot = { picking: false, expanded: {}, query: "", search: ctx.CreateEditor("") };
		// After a plugin reload the host hands the fields back with their words.
		if (slot.search.Text() !== "") {
			slot.search.SetText("");
		}
		slot.search.Changed.Connect((text) => {
			const next = model.trim(text).toLowerCase();
			if (next !== slot.query) {
				slot.query = next;
				changed.Fire();
			}
		});
		slot.search.KeyPressed.Connect((key) => {
			const pane = paneAt(k);
			if (!pane) {
				return;
			}
			if (key === "Escape") {
				leaveList(pane);
			} else if (key === "Enter" && slot.query !== "") {
				// The first match, as in the app's own search.
				const [first] = foldersOf(slot.query).groups;
				if (first) {
					show(pane, first.sessions[0].id, first.server);
				}
			}
		});
		slots.push(slot);
	}
	// The pane used last: the one the swap command means.
	let recent;
	// The window's width at the last draw; 0 while no column has been drawn.
	let room = 0;
	saved.Changed.Connect(() => changed.Fire());

	function now() {
		const value = saved.Get();
		if (typeof value !== "object" || value === null) {
			return { open: false, panes: [] };
		}
		// The store may answer a list as an object keyed by position.
		const list = Array.isArray(value.panes) ? value.panes : Object.values(value.panes ?? {});
		const seen = {};
		const panes = list.filter((pane) => {
			const good = typeof pane === "object" && pane !== null && slots[pane.k] !== undefined && !seen[pane.k];
			if (good) {
				seen[pane.k] = true;
			}
			return good;
		});
		return { open: value.open === true && panes.length > 0, panes };
	}
	function set(open, panes) {
		const clean = panes.map((pane) => {
			const out = {};
			for (const [key, value] of Object.entries(pane)) {
				if (value !== undefined) {
					out[key] = value;
				}
			}
			return out;
		});
		saved.Set({ open, panes: clean });
		changed.Fire();
	}
	function paneAt(k) {
		return now().panes.find((pane) => pane.k === k);
	}
	function patch(k, change) {
		set(true, now().panes.map((pane) => (pane.k === k ? { ...pane, ...change } : pane)));
	}

	// The chat a pane shows, by the id `chat.js` knows it by; undefined while none is picked.
	function chatId(pane) {
		if (pane.id) {
			// Its server is the pane's, also after a restart with the main chat on another one.
			api.chatFor(pane.id, pane.server);
			return pane.id;
		}
		return pane.draft ? api.draftId(pane.draft, pane.server, pane.k) : undefined;
	}
	function holding(id) {
		return now().panes.find((pane) => chatId(pane) === id);
	}

	function focusSoon(k) {
		recent = k;
		task.delay(0.1, () => {
			const pane = paneAt(k);
			if (!pane || !now().open) {
				return;
			}
			const id = chatId(pane);
			if (!id || slots[k].picking) {
				slots[k].search.Focus();
				return;
			}
			api.seen(id);
			const editor = api.chatFor(id).editor;
			if (editor) {
				editor.Focus();
			}
		});
	}

	// Another column, with its list to pick a chat from. Returns the pane, or undefined when there is no more room.
	function addPane(change) {
		const panes = now().panes;
		const k = slots.findIndex((slot, index) => !panes.some((pane) => pane.k === index));
		if (k < 0) {
			set(true, panes);
			toast.Show({ title: t("dock.full", { count: MAX }) });
			return undefined;
		}
		slots[k].picking = false;
		slots[k].expanded = {};
		slots[k].search.SetText("");
		const pane = { k, ...change };
		set(true, [...panes, pane]);
		focusSoon(k);
		return pane;
	}

	// A new session in `directory`, in another column. `seed` is the agent and model it starts with.
	function fresh(directory, server, seed) {
		const blank = now().panes.find((pane) => !chatId(pane));
		const pane = blank ?? addPane({ draft: directory, server });
		if (!pane) {
			return;
		}
		const state = api.chatFor(api.draftId(directory, server, pane.k), server);
		// Words left there from before keep the agent and model chosen for them.
		if (!state.editor || state.editor.Text() === "") {
			Object.assign(state.info, seed);
		}
		if (blank) {
			openDraft(blank, directory, server);
		}
		changed.Fire();
	}

	// One more column, with its list to pick a session from.
	function add() {
		const panes = now().panes;
		const blank = panes.find((pane) => !chatId(pane));
		if (blank) {
			set(true, panes);
			focusSoon(blank.k);
			return;
		}
		api.refreshList();
		addPane();
	}

	// A chat is on one pane only: asked for again, its pane takes the keyboard. Returns whether it was there.
	function reveal(id, from) {
		const there = holding(id);
		if (!there) {
			return false;
		}
		slots[there.k].picking = false;
		// A pane that was only asking for a chat has nothing left to show.
		const drop = from && from.k !== there.k && !chatId(from);
		if (from && !drop) {
			slots[from.k].picking = false;
		}
		set(true, now().panes.filter((pane) => !drop || pane.k !== from.k));
		focusSoon(there.k);
		return true;
	}

	function show(pane, id, server) {
		if (reveal(id, pane)) {
			return;
		}
		const key = server ?? api.serverKey();
		api.chatFor(id, key);
		slots[pane.k].picking = false;
		patch(pane.k, { id, server: key, draft: undefined });
		focusSoon(pane.k);
	}

	// A session from outside the columns: in the pane still asking for one, else in another column.
	function open(id, server) {
		if (typeof id !== "string" || id === "") {
			add();
			return;
		}
		const key = server ?? api.serverKey();
		if (reveal(id)) {
			return;
		}
		const blank = now().panes.find((pane) => !chatId(pane));
		if (blank) {
			show(blank, id, key);
			return;
		}
		api.chatFor(id, key);
		addPane({ id, server: key });
	}

	// For other plugins. A chat they open takes the column of the last one they opened, so going through many keeps
	// one column; `add` asks for another. Returns whether there was somewhere to show it.
	function beside(id, server, add) {
		if (typeof id !== "string" || id === "" || isNarrow()) {
			return false;
		}
		const guest = add ? undefined : now().panes.find((pane) => pane.guest);
		if (reveal(id)) {
			return true;
		}
		if (guest) {
			show(guest, id, server);
			return true;
		}
		const key = server ?? api.serverKey();
		api.chatFor(id, key);
		addPane({ id, server: key, guest: true, width: GUEST_W });
		return true;
	}

	// The chats on show now, not the ones behind a list to pick from.
	function shown() {
		const { open: on, panes } = now();
		return on && !isNarrow() ? panes.filter((pane) => !slots[pane.k].picking).map(chatId).filter(Boolean) : [];
	}

	function kept() {
		return MAIN_W + (layout.RegionOpen() ? SIDE_W : 0);
	}

	// The points the columns take from the window now.
	function width() {
		const { open: on, panes } = now();
		if (!on || room === 0 || isNarrow()) {
			return 0;
		}
		return arrange(panes, room, kept()).reduce((sum, column) => sum + column.width, 0);
	}

	function openDraft(pane, directory, server) {
		const key = server ?? api.serverKey();
		slots[pane.k].picking = false;
		patch(pane.k, { id: undefined, draft: directory, server: key });
		focusSoon(pane.k);
	}

	function startPicking(pane) {
		slots[pane.k].picking = true;
		slots[pane.k].search.SetText("");
		api.refreshList();
		focusSoon(pane.k);
		changed.Fire();
	}

	function leaveList(pane) {
		if (slots[pane.k].picking && chatId(pane)) {
			slots[pane.k].picking = false;
			changed.Fire();
			focusSoon(pane.k);
		}
	}

	function close(pane) {
		slots[pane.k].picking = false;
		const panes = now().panes.filter((other) => other.k !== pane.k);
		set(panes.length > 0, panes);
	}

	// Hides every column, or brings them back as they were.
	function toggle() {
		const { open, panes } = now();
		if (open) {
			set(false, panes);
		} else if (panes.length > 0) {
			set(true, panes);
			focusSoon(panes[panes.length - 1].k);
		} else {
			add();
		}
	}

	// A draft became a session, on its first message.
	function adopt(from, to) {
		const pane = holding(from);
		if (pane) {
			set(now().open, now().panes.map((other) => (other.k === pane.k ? { ...other, id: to, draft: undefined } : other)));
		}
	}

	// The main chat and a pane's trade places.
	function swap(pane) {
		const from = pane ?? paneAt(recent) ?? now().panes.find((other) => other.id);
		const main = sessions.Routed();
		if (!from || !from.id || !main || main.id === from.id) {
			return;
		}
		const opened = tabs.Open({ server: from.server, sessionId: from.id });
		if (!opened) {
			toast.Show({ title: t("dock.swapFailed"), variant: "error" });
			return;
		}
		const there = holding(main.id);
		if (there) {
			// The main chat was beside itself already: its pane stays and this one has nothing to show.
			close(from);
			return;
		}
		api.chatFor(main.id, main.serverId);
		patch(from.k, { id: main.id, server: main.serverId, draft: undefined });
	}

	async function pickFolder(pane) {
		let picked;
		try {
			picked = await workspace.PickDirectoryAsync({ title: t("dock.folder") });
		} catch (e) {
			toast.Show({ title: t("dock.folderFailed"), description: String(e), variant: "error" });
			return;
		}
		if (typeof picked === "string" && picked !== "" && paneAt(pane.k)) {
			// The app's folder picker shows this computer's folders, whatever server the main chat is on.
			openDraft(pane, picked, api.serverList().find((one) => one.key === "local")?.key);
		}
	}

	async function more(pane) {
		const main = sessions.Routed();
		const items = [{ id: "change", title: t("dock.change"), icon: "folder" }];
		if (pane.id) {
			items.push({
				id: "swap",
				title: t("dock.swap"),
				icon: "split",
				enabled: Boolean(main && main.id !== pane.id),
			});
			items.push({ id: "main", title: t("dock.main"), icon: "outline-square-arrow" });
		}
		const directory = directoryOf(pane);
		if (directory) {
			items.push({ id: "new", title: t("dock.newIn", { project: model.folderName(directory) }), icon: "new-session" });
		}
		const picked = await menu.OpenAsync({ anchorKey: `rune-chats-more:${pane.k}`, label: t("dock.more"), align: "end", items });
		if (picked === "change") {
			startPicking(pane);
		} else if (picked === "swap") {
			swap(pane);
		} else if (picked === "main") {
			tabs.Open({ server: pane.server, sessionId: pane.id });
			close(pane);
		} else if (picked === "new") {
			openDraft(pane, directory, pane.server);
		}
	}

	function directoryOf(pane) {
		if (pane.draft) {
			return pane.draft;
		}
		return model.directoryOf(pane.id ? api.infoFor(pane.id)[0] : undefined);
	}

	function ago(ms) {
		if (!ms) {
			return "";
		}
		const minutes = Math.floor((Date.now() - ms) / 60000);
		if (minutes < 1) {
			return t("dock.now");
		}
		if (minutes < 60) {
			return i18n.RelativeTime(-minutes, "minute");
		}
		if (minutes < 60 * 24) {
			return i18n.RelativeTime(-Math.floor(minutes / 60), "hour");
		}
		if (minutes < 60 * 24 * 30) {
			return i18n.RelativeTime(-Math.floor(minutes / 60 / 24), "day");
		}
		return i18n.Date(ms, "monthDay");
	}

	function button(key, icon, label, onPress, disabled) {
		return ui.iconButton({ key, icon, variant: "ghost", size: "small", w: 28, h: 28, label, help: label, disabled, onPress });
	}

	// The project's tile, as the app's tabs and session header draw one without an icon of its own.
	function avatar(directory) {
		return ui.row(TILE, [ui.text(Array.from(model.folderName(directory))[0]?.toUpperCase() ?? "", TILE_TEXT)]);
	}

	function header(pane, last) {
		const k = pane.k;
		const id = chatId(pane);
		const children = [];
		if (slots[k].picking || !id) {
			children.push(ui.row({ grow: 1, shrink: true, minW: 0, px: 8 }, [ui.text(t("dock.pick"), TITLE)]));
			if (id) {
				children.push(button(`rune-chats-back:${k}`, "arrow-left", t("dock.back"), () => leaveList(pane)));
			}
		} else {
			const info = pane.id ? api.infoFor(id)[0] : undefined;
			const directory = directoryOf(pane);
			const title = pane.id ? (info && info.title) || t("session.untitled") : t("dock.new");
			children.push(
				ui.row(
					PLACE,
					{
						key: `rune-chats-place:${k}`,
						label: t("dock.change"),
						help: directory || t("dock.change"),
						onPress: () => startPicking(pane),
					},
					[
						avatar(directory),
						ui.text(model.folderName(directory), PROJECT),
						ui.text("/", { size: 13, lineHeight: 16, color: "icon-weaker" }),
						ui.text(title, TITLE),
						ui.icon("chevron-down", ICON),
					],
				),
			);
			if (last && now().panes.length < MAX) {
				children.push(button("rune-chats-add", "plus", t("dock.add"), api.fresh));
			}
			children.push(button(`rune-chats-more:${k}`, "outline-dots", t("dock.more"), async () => more(pane)));
		}
		children.push(button(`rune-chats-close:${k}`, "close", t("dock.close"), () => close(pane)));
		return ui.row(HEADER, children);
	}

	// The folders of every connected server together, the one used last first. A folder says its server's name when
	// there are several.
	function foldersOf(query) {
		const all = api.serverList();
		const groups = [];
		const failed = [];
		let waiting = false;
		let any = false;
		for (const { key, name } of all) {
			const [found, status] = api.sessionsList(key);
			any = any || found.length > 0;
			if (status === "error" && found.length === 0) {
				failed.push(name);
			}
			waiting = waiting || (status !== "ready" && status !== "error");
			for (const group of model.groupByFolder(found, query)) {
				groups.push({ ...group, server: key, serverName: all.length > 1 ? name : undefined, id: `${key}\n${group.directory}` });
			}
		}
		groups.sort((a, b) => b.updated - a.updated);
		return { groups, failed, waiting, any, several: all.length > 1 };
	}

	function list(pane) {
		const slot = slots[pane.k];
		const query = slot.query;
		const others = {};
		for (const other of now().panes) {
			if (other.k !== pane.k && other.id) {
				others[other.id] = true;
			}
		}
		const { groups, failed, waiting, any, several } = foldersOf(query);
		const main = sessions.Routed();
		const current = pane.id;
		const rows = [];
		for (const group of groups) {
			const whole = slot.expanded[group.id] === true || query !== "";
			const shown = whole ? group.sessions : group.sessions.slice(0, SHORT);
			rows.push(
				ui.row(GROUP, { key: `group:${group.id}`, mt: rows.length === 0 ? 4 : 12 }, [
					avatar(group.directory),
					ui.text(group.name, GROUP_NAME),
					group.serverName ? ui.text(group.serverName, NOTE) : undefined,
					ui.spacer(),
					button(`new:${group.id}`, "plus", t("dock.newIn", { project: group.name }), () =>
						openDraft(pane, group.directory, group.server),
					),
				]),
			);
			for (const info of shown) {
				const live = sessions.Get(info.id, group.server);
				const children = [ui.text(info.title || t("session.untitled"), SESSION_NAME)];
				if (main && main.id === info.id) {
					children.push(ui.text(t("dock.isMain"), NOTE));
				} else if (others[info.id]) {
					children.push(ui.text(t("dock.isOpen"), NOTE));
				} else if (live && live.busy) {
					children.push(ui.shimmer(t("dock.working"), NOTE));
				} else {
					children.push(ui.text(ago(model.updatedAt(info)), NOTE));
				}
				rows.push(
					ui.option(
						{
							...SESSION,
							key: `session:${info.id}`,
							selected: info.id === current,
							fill: info.id === current ? "surface-2" : undefined,
							label: info.title || t("session.untitled"),
							onPress: () => show(pane, info.id, group.server),
						},
						children,
					),
				);
			}
			if (shown.length < group.sessions.length) {
				rows.push(
					ui.row(
						SESSION,
						{
							key: `more:${group.id}`,
							role: "button",
							onPress: () => {
								slot.expanded[group.id] = true;
								changed.Fire();
							},
						},
						[ui.text(t("dock.showMore", { count: group.sessions.length - shown.length }), NOTE)],
					),
				);
			}
		}
		if (rows.length === 0) {
			rows.push(
				ui.row({ key: "none", w: "full", h: 80, center: true }, [
					any || (!waiting && failed.length === 0)
						? ui.text(t(query === "" ? "dock.none" : "model.none"), { size: 13, color: "text-muted" })
						: !waiting
							? ui.text(t("dock.failed"), { size: 13, color: "status-danger" })
							: ui.loader(),
				]),
			);
		} else if (several) {
			for (const name of failed) {
				rows.push(ui.row({ key: `failed:${name}`, w: "full", h: 28, mt: 12, px: 8, align: "center" }, [ui.text(t("dock.failedOn", { server: name }), NOTE)]));
			}
		}
		return ui.col({ w: "full", grow: 1, minH: 0 }, [
			ui.row({ w: "full", h: 36, px: 16, gap: 8, align: "center" }, [
				ui.icon("magnifying-glass", ICON),
				ui.field({
					key: `rune-chats-search:${pane.k}`,
					editor: slot.search,
					placeholder: t("dock.search"),
					label: t("dock.search"),
					variant: "bare",
					grow: 1,
					shrink: true,
					minW: 0,
					keys: query === "" ? ["Escape"] : ["Escape", "Enter"],
				}),
			]),
			ui.divider({ w: "full" }),
			ui.listbox(
				{ key: `rune-chats-list:${pane.k}`, w: "full", grow: 1, minH: 0, scrollY: true, focusGroup: true, gap: 1, px: 8, pb: 12 },
				rows,
			),
			ui.divider({ w: "full" }),
			ui.row({ w: "full", px: 8, py: 8 }, [
				ui.button({ text: t("dock.folder"), icon: "folder-add-left", variant: "ghost", size: "small", onPress: async () => pickFolder(pane) }),
			]),
		]);
	}

	// The column whose edge is dragged and its width under the pointer; saved when it is let go.
	let drag;

	function edge(column, columns, room) {
		const k = column.panes[0].k;
		return ui.box(
			{
				key: `rune-chats-edge:${k}`,
				pin: { left: 0, top: 0 },
				w: 8,
				h: "full",
				cursor: "col-resize",
				label: t("dock.resize"),
				onDrag: (event) => {
					if (event.phase === "down") {
						const others = columns.reduce((sum, other) => sum + (other === column ? 0 : other.width), 0);
						drag = { k, from: column.width, width: column.width, most: Math.max(MIN_W, room - kept() - others) };
						return;
					}
					if (!drag || drag.k !== k) {
						return;
					}
					if (event.phase === "move") {
						const next = Math.round(Math.max(MIN_W, Math.min(drag.from - (event.dx ?? 0), drag.most)));
						if (next !== drag.width) {
							drag.width = next;
							changed.Fire();
						}
						return;
					}
					const { from, width } = drag;
					drag = undefined;
					if (event.cancelled || width === from) {
						changed.Fire();
						return;
					}
					// Every column keeps the width it shows, or the others would move when this one is let go.
					const shown = {};
					for (const other of columns) {
						shown[other.panes[0].k] = other.width;
					}
					shown[k] = width;
					set(true, now().panes.map((pane) => (shown[pane.k] ? { ...pane, width: shown[pane.k] } : pane)));
				},
			},
			[],
		);
	}

	function isNarrow() {
		try {
			return layout.Narrow();
		} catch (e) {
			return false;
		}
	}

	function body(view, pane, width, height) {
		const id = chatId(pane);
		if (slots[pane.k].picking || !id) {
			return list(pane);
		}
		return ui.col({ key: `rune-chats:${id}`, w: "full", grow: 1, minH: 0 }, [
			api.render(view, {
				instance: id,
				server: pane.server,
				width,
				height,
				sessionId: id,
				active: true,
				placement: "dock",
				onMissing: () => startPicking(pane),
			}),
		]);
	}

	ctx.AddSlot({
		id: "dock",
		at: "window.right",
		render: (view, props) => {
			const { open: shown, panes } = now();
			// A phone-sized window has no room for a second chat; it comes back with the room.
			if (!shown || isNarrow()) {
				return undefined;
			}
			room = typeof props.width === "number" && props.width > 0 ? props.width : 1200;
			const columns = arrange(panes, room, kept());
			const last = panes[panes.length - 1].k;
			return ui.row(
				{ key: "rune-chats", h: "full" },
				columns.map((column) => {
					const k = column.panes[0].k;
					const width = drag && drag.k === k ? drag.width : column.width;
					const height = (props.height ?? 0) / column.panes.length;
					// The main chat's own card: its corners, its hairline and its room to the window's edges.
					return ui.col({ key: `rune-chats-column:${k}`, w: width, h: "full", pr: 8, pb: 8, gap: 8 }, [
						...column.panes.map((pane) =>
							ui.col(CARD, { key: `rune-chats-pane:${pane.k}`, label: t("dock.title") }, [
								header(pane, pane.k === last),
								body(view, pane, width - 8, height),
							]),
						),
						edge(column, columns, room),
					]);
				}),
			);
		},
	});

	return { add, fresh, open, beside, shown, shows: (id) => shown().includes(id), width, toggle, swap, adopt };
}
M.create = create;

module.exports = M;
