// Rune Chats: several chats in one window. Columns beside the main chat, each with a session of its own drawn as a
// session page (timeline, add, the agent and model pickers, Send/Stop) with a composer of its own.
//
// Port notes (Luau -> Psychoscript): every function that reaches `Server.RequestAsync`, `Menu.OpenAsync`,
// `Workspace.PickFileAsync` or `task.wait` is `async` and awaited by its callers up to the handler, task or command.
// `request` returns [value, err] (the Luau multi-return); `infoFor` / `messagesFor` return [value, status].

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const model = require("./model");
const chat = require("./chat");
const picker = require("./picker");
const feed = require("./feed");
const dock = require("./dock");
const files = require("./files");

// While a reply is due and no event says so, read its newest messages this often.
const POLL_SECONDS = 1.5;
// Coalesces bursts of events into one read, and a stream's words into one redraw.
const EVENT_COALESCE = 0.25;
const DRAW_COALESCE = 0.05;
// Messages in the first read and in each older page, and in a read of what is new.
const PAGE = 30;
const TAIL = 10;
// Pages read on opening at most, looking for the question the newest steps answer.
const FIRST_PAGES = 4;

const isTable = (x) => typeof x === "object" && x !== null;
// os.clock(): seconds, only compared with itself.
const clock = () => Date.now() / 1000;

module.exports = plugin.defineWindow((ctx) => {
	const i18n = ctx.GetService("I18n");
	const server = ctx.GetService("Server");
	const servers = ctx.GetService("Servers");
	const sessions = ctx.GetService("Sessions");
	const app = ctx.GetService("App");
	const menu = ctx.GetService("Menu");
	const popover = ctx.GetService("Popover");
	const system = ctx.GetService("System");
	const toast = ctx.GetService("Toast");

	const contractMatch = /^(\d+)\.(\d+)/.exec(String(ctx.contract ?? ""));
	const cmajor = contractMatch ? Number(contractMatch[1]) : NaN;
	const cminor = contractMatch ? Number(contractMatch[2]) || 0 : 0;
	// System:PickFileAsync arrived in 1.15; before it, Add takes a path typed into a popover. Probed too: a host
	// may report the contract without the method.
	const workspace = ctx.GetService("Workspace");
	// The picker moved from System to Workspace; a host has it in one of the two.
	const filePicker = [workspace, system].find((service) => service && typeof service.PickFileAsync === "function");
	const canPickFile = cmajor === 1 && cminor >= 15 && filePicker !== undefined;
	// The path field of the Add popover on hosts without a file picker.
	const attachPathEditor = ctx.CreateEditor("");

	function t(key, args) {
		return i18n.T(key, args);
	}

	// The session the window is on: the current route in 1.22, else the routed session.
	function currentSessionId() {
		try {
			if (app && typeof app.Route === "function") {
				const route = app.Route();
				if (
					isTable(route) &&
					route.kind === "session" &&
					typeof route.sessionId === "string" &&
					route.sessionId !== ""
				) {
					return route.sessionId;
				}
			}
		} catch (e) {
			// Host without App.Route or a failed read: fall back to the routed session.
		}
		const routed = sessions.Routed();
		return routed && typeof routed.id === "string" && routed.id !== "" ? routed.id : undefined;
	}

	// A menu contribution a host may reject must not stop the rest of the plugin from loading.
	function addMenuItem(spec) {
		if (typeof ctx.AddMenuItem !== "function") {
			return;
		}
		try {
			ctx.AddMenuItem(spec);
		} catch (e) {
			// Ignore: the menu item is optional.
		}
	}

	// Redraws whatever reads plugin state; its version goes into memo versions.
	const changed = ctx.CreateSignal();
	// Bumped when the server's list of sessions changes.
	let listVersion = 0;
	let disposed = false;
	ctx.Disposing.Connect(() => {
		disposed = true;
	});

	const chats = {};

	// The server this window works with. A chat keeps the one it was opened on.
	function serverKey() {
		return servers.Current() ?? "local";
	}

	// The servers that can answer, by the name the app gives them; the app's own goes by this computer's.
	const OUT = { stopped: true, auth: true, failed: true, incompatible: true };
	function serverList() {
		const out = [];
		for (const one of servers.List() ?? []) {
			if (one.current || !OUT[one.state]) {
				out.push({ key: one.key, name: (one.key === "local" && hostName()) || one.name });
			}
		}
		return out.length > 0 ? out : [{ key: serverKey(), name: "" }];
	}
	function hostName() {
		const { status, json } = server.Resource("/api/info", 0, { server: "local" });
		return status === "ready" && isTable(json) ? model.object(json)?.hostname : undefined;
	}
	// The server a session is on: the window's own first, then the others.
	function serverOf(sessionId) {
		const own = sessions.Get(sessionId)?.serverId;
		return own ?? serverList().find(({ key }) => sessions.Get(sessionId, key))?.key;
	}

	// A new session that has no id yet: its folder and server name it until the first message makes the session.
	const DRAFT = "draft:";
	// `slot` tells apart the new sessions of one folder, each in a column of its own.
	function draftId(directory, key, slot) {
		return `${DRAFT}${key ?? serverKey()}\n${slot ?? 0}\n${directory}`;
	}

	function chatFor(id, key) {
		const existing = chats[id];
		if (existing) {
			return existing;
		}
		const created = {
			id,
			server: key ?? serverKey(),
			// Bumped when the questions and approvals waiting here may have changed.
			asks: 0,
			// Subagents of this chat that asked for something.
			askers: {},
			seen: 0,
			infoVersion: 0,
			busy: undefined,
			sending: false,
			due: 0,
			completed: 0,
			scheduled: false,
			info: undefined,
			messages: undefined,
			meta: undefined,
			editor: undefined,
			expanded: {},
			paths: [],
			copied: {},
		};
		if (id.startsWith(DRAFT)) {
			const at = id.indexOf("\n");
			created.server = id.slice(DRAFT.length, at);
			created.draft = id.slice(id.indexOf("\n", at + 1) + 1);
			created.messages = [];
			created.info = { location: { directory: created.draft }, ...draftModel(created.server, created.draft) };
		}
		chats[id] = created;
		return created;
	}

	// A new session starts with the model its project used last, else the last one used anywhere.
	function draftModel(key, directory) {
		const [all] = sessionsList(key);
		const used = all.filter((info) => isTable(info.model)).sort((a, b) => model.updatedAt(b) - model.updatedAt(a));
		const from = used.find((info) => model.directoryOf(info) === directory) ?? used[0];
		return from ? { model: from.model } : {};
	}

	function enc(text) {
		return server.EncodeUri(text);
	}

	// One request; returns [the answer's JSON, undefined], or [undefined, why it failed]. A refused call throws.
	async function requestJson(method, path, body, key, timeout) {
		let response;
		try {
			response = await server.RequestAsync(method, path, body, key || timeout ? { server: key, timeout } : undefined);
		} catch (e) {
			return [undefined, String((e && e.message) || e)];
		}
		if (!response.ok) {
			let reason = response.error;
			if (!reason || reason === "") {
				reason = `${response.status} ${String(response.text ?? "").slice(0, 200)}`;
			}
			return [undefined, reason];
		}
		return [response.json, undefined];
	}

	// The same, with the answer's payload out of its `data`.
	async function request(method, path, body, key, timeout) {
		const [json, err] = await requestJson(method, path, body, key, timeout);
		return [err ? undefined : model.object(json), err];
	}

	let drawing = false;
	function drawSoon() {
		if (drawing) {
			return;
		}
		drawing = true;
		task.delay(DRAW_COALESCE, () => {
			drawing = false;
			if (!disposed) {
				changed.Fire();
			}
		});
	}

	// Reads again what may have changed without an event: the newest messages, and what waits for an answer.
	function refresh(id) {
		const state = chatFor(id);
		state.asks += 1;
		tailSoon(state);
		changed.Fire();
	}

	// Reads -------------------------------------------------------------------------------------------------

	// The session's info, safe in a render: a cached read that redraws when it lands.
	// Returns [info, status].
	function infoFor(id) {
		const state = chatFor(id);
		if (state.draft) {
			// The sessions its model comes from may not have been read when the draft was made.
			if (!state.info.model) {
				Object.assign(state.info, draftModel(state.server, state.draft));
			}
			return [state.info, "ready"];
		}
		const resource = server.Resource(`/api/session/${enc(id)}`, state.infoVersion, { server: state.server });
		if (resource.status === "ready" && isTable(resource.json)) {
			state.info = model.object(resource.json);
		}
		return [state.info, resource.status];
	}

	function oldestFirst(json) {
		return model.items(json).slice().reverse();
	}
	function messagesPath(state, query) {
		return `/api/session/${enc(state.id)}/message?${query}`;
	}

	// The first read: the newest page, and a few more while no question is among them. `feed.js` keeps it current.
	async function load(state) {
		if (state.reading || state.draft || disposed) {
			return;
		}
		state.reading = true;
		state.again = false;
		let list = [];
		let cursor;
		let err;
		for (let page = 0; page < FIRST_PAGES; page++) {
			const query = cursor ? `limit=${PAGE}&cursor=${enc(cursor)}` : `limit=${PAGE}&order=desc`;
			const [json, why] = await requestJson("GET", messagesPath(state, query), undefined, state.server);
			if (why) {
				err = why;
				break;
			}
			const found = oldestFirst(json);
			list = feed.prepend(list, found);
			cursor = found.length === PAGE && isTable(json.cursor) ? json.cursor.next : undefined;
			if (!cursor || list.some((message) => message.type === "user")) {
				break;
			}
		}
		state.reading = false;
		if (disposed) {
			return;
		}
		if (err && list.length === 0) {
			state.failed = err;
			changed.Fire();
			return;
		}
		state.failed = undefined;
		state.messages = list;
		state.older = cursor ?? undefined;
		settle(state);
		if (state.again) {
			tailSoon(state);
		}
		changed.Fire();
	}

	// What is new: the newest few messages laid over the known ones.
	async function tail(state) {
		if (state.reading || state.draft || disposed) {
			state.again = true;
			return;
		}
		if (!state.messages) {
			await load(state);
			return;
		}
		state.reading = true;
		state.again = false;
		const [json, err] = await requestJson("GET", messagesPath(state, `limit=${TAIL}&order=desc`), undefined, state.server);
		state.reading = false;
		if (disposed || err) {
			return;
		}
		const merged = feed.mergeTail(state.messages, oldestFirst(json));
		if (!merged) {
			await load(state);
			return;
		}
		state.messages = merged;
		settle(state);
		if (state.again) {
			tailSoon(state);
		}
		changed.Fire();
	}

	function tailSoon(state) {
		if (state.scheduled || state.draft) {
			return;
		}
		state.scheduled = true;
		task.delay(EVENT_COALESCE, async () => {
			state.scheduled = false;
			await tail(state);
		});
	}

	// A turn's end is in the history too, for when its event was missed.
	function settle(state) {
		const last = state.messages[state.messages.length - 1];
		if (last && last.type === "idle" && !state.sending) {
			state.busy = false;
			state.due = 0;
		}
	}

	async function loadOlder(id) {
		const state = chatFor(id);
		if (!state.older || state.readingOlder) {
			return;
		}
		state.readingOlder = true;
		changed.Fire();
		const query = `limit=${PAGE}&cursor=${enc(state.older)}`;
		const [json, err] = await requestJson("GET", messagesPath(state, query), undefined, state.server);
		state.readingOlder = false;
		if (err) {
			toast.Show({ title: t("timeline.olderFailed"), description: err, variant: "error" });
		} else if (state.messages) {
			const found = oldestFirst(json);
			state.messages = feed.prepend(state.messages, found);
			state.older = found.length === PAGE && isTable(json.cursor) ? (json.cursor.next ?? undefined) : undefined;
		}
		changed.Fire();
	}

	// The chat's messages, oldest first, safe in a render: the first call starts the read that a redraw follows.
	function messagesFor(id) {
		const state = chatFor(id);
		if (!state.messages && !state.reading && !state.failed) {
			state.busy = state.busy ?? sessions.Get(id, state.server)?.busy;
			task.spawn(() => load(state));
		}
		return state.messages ?? [];
	}

	// What waits for the reader here, this chat's own and its subagents'.
	function waitingFor(id, kind) {
		const state = chatFor(id);
		if (state.draft) {
			return [];
		}
		const out = [];
		for (const owner of [id, ...Object.keys(state.askers)]) {
			const resource = server.Resource(`/api/session/${enc(owner)}/${kind}`, state.asks, { server: state.server });
			if (resource.status === "ready") {
				for (const item of model.items(resource.json)) {
					if (isTable(item) && typeof item.id === "string" && !(state.answered && state.answered[item.id])) {
						out.push(item);
					}
				}
			}
		}
		return out;
	}
	const permissionsFor = (id) => waitingFor(id, "permission");
	const formsFor = (id) => waitingFor(id, "form");

	// Every session a reader can open on a server. Returns [list, status].
	const lists = {};
	function sessionsList(key) {
		const resource = server.Resource("/api/session?archived=false&parentID=null&limit=200&order=desc", listVersion, {
			server: key,
		});
		if (resource.status === "ready") {
			lists[key] = model.items(resource.json);
		}
		return [lists[key] ?? [], resource.status];
	}

	// Actions -------------------------------------------------------------------------------------------------

	// The session a draft becomes, or undefined when the server refused it.
	async function createSession(state) {
		const body = { location: { directory: state.draft } };
		if (isTable(state.info.model)) {
			body.model = state.info.model;
		}
		if (state.info.agent) {
			body.agent = state.info.agent;
		}
		const [info, err] = await request("POST", "/api/session", body, state.server);
		if (err || !isTable(info) || typeof info.id !== "string") {
			toast.Show({ title: t("dock.newFailed"), description: err, variant: "error" });
			return undefined;
		}
		const created = chatFor(info.id, state.server);
		created.info = info;
		created.messages = [];
		created.paths = state.paths;
		return created;
	}

	// The first message of a new session: makes the session, then sends there.
	async function sendDraft(state, text) {
		state.sending = true;
		changed.Fire();
		const created = await createSession(state);
		state.sending = false;
		if (!created || disposed) {
			changed.Fire();
			return;
		}
		if (state.editor) {
			state.editor.SetText("");
		}
		delete chats[state.id];
		listVersion += 1;
		second.adopt(state.id, created.id);
		await send(created.id, text);
	}

	async function send(id, value) {
		const state = chatFor(id);
		// Enter right after Ctrl+V: the image goes with the message.
		if (state.pasting) {
			await state.pasting;
			if (disposed || chats[id] !== state) {
				return;
			}
		}
		const text = model.trim(value ?? (state.editor && state.editor.Text()) ?? "");
		const paths = [...state.paths];
		if ((text === "" && paths.length === 0) || state.sending) {
			return;
		}
		if (state.draft) {
			await sendDraft(state, text);
			return;
		}
		state.sending = true;
		if (state.editor) {
			state.editor.SetText("");
		}
		changed.Fire();
		const body = { text };
		const completed = state.completed;
		let err;
		if (paths.length > 0) {
			const [ready, failure] = await prompt.forPrompt(paths, state.server);
			body.files = ready;
			body.text = ready ? files.withMentions(text, paths, ready) : text;
			err = failure && `${failure.name}: ${t(`attach.${failure.reason}`)}`;
		}
		if (!err) {
			// Files can take a while to go up to a server that is far.
			const wait = paths.length > 0 ? 300 : undefined;
			[, err] = await request("POST", `/api/session/${enc(id)}/prompt`, body, state.server, wait);
		}
		state.sending = false;
		if (disposed) {
			return;
		}
		if (err) {
			// Nothing typed is lost: the words go back to the field, which a new chat has yet to draw.
			if (!state.editor) {
				state.editor = chat.newEditor(state, api);
			}
			if (state.editor.Text() === "") {
				state.editor.SetText(text);
			}
			toast.Show({ title: t("toast.send"), description: err, variant: "error" });
			changed.Fire();
			return;
		}
		if (paths.length > 0) {
			state.paths = state.paths.filter((one) => !paths.includes(one));
		}
		if (state.completed === completed) {
			state.busy = true;
			state.due = clock() + 45;
		}
		refresh(id);
	}

	async function stop(id) {
		const [, err] = await request("POST", `/api/session/${enc(id)}/interrupt`, undefined, chatFor(id).server);
		if (err) {
			toast.Show({ title: t("toast.stop"), description: err, variant: "error" });
		}
		refresh(id);
	}

	// Answers an approval. A subagent's belongs to its own session.
	async function reply(id, asked, decision) {
		const owner = asked.sessionID ?? id;
		await settleAsk(id, asked.id, "toast.send", () =>
			request("POST", `/api/session/${enc(owner)}/permission/${enc(asked.id)}/reply`, { decision }, chatFor(id).server),
		);
	}

	// Answers an agent's questions, or puts them away without an answer (which ends the agent's turn).
	async function answerForm(id, form, answer) {
		await settleAsk(id, form.id, "question.failed", () =>
			request("POST", `/api/session/${enc(form.sessionID ?? id)}/form/${enc(form.id)}/reply`, { answer }, chatFor(id).server),
		);
	}
	async function dismissForm(id, form) {
		await settleAsk(id, form.id, "question.failed", () =>
			request("DELETE", `/api/session/${enc(form.sessionID ?? id)}/form/${enc(form.id)}`, undefined, chatFor(id).server),
		);
	}

	// Sends an answer and takes its card away at once; the card comes back when the server refused it.
	async function settleAsk(id, askId, failure, call) {
		const state = chatFor(id);
		const [, err] = await call();
		if (err) {
			toast.Show({ title: t(failure), description: err, variant: "error" });
		} else {
			state.answered = { ...state.answered, [askId]: true };
		}
		refresh(id);
	}

	function capitalize(text) {
		if (text === "") {
			return "";
		}
		return text.slice(0, 1).toUpperCase() + text.slice(1);
	}

	// A file's type by its name: it says how the chip and the model read it.
	const MIME = {
		md: "text/markdown",
		txt: "text/plain",
		log: "text/plain",
		json: "application/json",
		jsonl: "application/jsonl",
		toml: "application/toml",
		yaml: "application/yaml",
		yml: "application/yaml",
		csv: "text/csv",
		xml: "application/xml",
		html: "text/html",
		css: "text/css",
		js: "text/javascript",
		jsx: "text/javascript",
		ts: "text/typescript",
		tsx: "text/typescript",
		py: "text/x-python",
		go: "text/x-go",
		rs: "text/x-rust",
		luau: "text/x-luau",
		lua: "text/x-lua",
		sh: "text/x-sh",
		ps1: "text/x-powershell",
		png: "image/png",
		jpg: "image/jpeg",
		jpeg: "image/jpeg",
		gif: "image/gif",
		webp: "image/webp",
		svg: "image/svg+xml",
		pdf: "application/pdf",
		zip: "application/zip",
	};

	const prompt = files.create(ctx, enc);

	// What was copied: an image, or files in the Explorer. Text is the field's own to paste.
	async function paste(id, ev) {
		const state = chatFor(id);
		if (state.sending || state.pasting || (isTable(ev) && typeof ev.text === "string" && ev.text !== "")) {
			return;
		}
		state.pasting = readPasted(state);
		changed.Fire();
		await state.pasting;
	}
	async function readPasted(target) {
		const found = await prompt.clipboard();
		target.pasting = undefined;
		if (disposed) {
			return;
		}
		changed.Fire();
		if (found.paths) {
			for (const path of found.paths) {
				addPath(target, path);
			}
		} else if (found.data) {
			// The lowest free number, as the session composer names them.
			let n = 1;
			while (target.paths.some((one) => one.name === `pasted-image-${n}.png`)) {
				n += 1;
			}
			target.paths.push({ name: `pasted-image-${n}.png`, mime: "image/png", data: found.data, mention: true });
			changed.Fire();
		} else if (found.error !== "empty") {
			toast.Show({ title: t("attach.pasteFailed"), description: t(`attach.${found.error}`), variant: "error" });
		}
	}

	// Adds a path to a chat's next prompt: of this computer, or of the server when it was typed for it.
	function addPath(state, raw, onServer) {
		const path = model.trim(raw ?? "");
		if (path === "") {
			return false;
		}
		const nameMatch = /[^/\\]+$/.exec(path);
		const name = nameMatch ? nameMatch[0] : path;
		const extMatch = /\.([A-Za-z0-9]+)$/.exec(name);
		const extension = (extMatch ? extMatch[1] : "").toLowerCase();
		const mime = Object.prototype.hasOwnProperty.call(MIME, extension) ? MIME[extension] : "application/octet-stream";
		const added = { name, mime, path, onServer };
		state.paths.push(added);
		changed.Fire();
		if (files.isPicture(mime) && !onServer) {
			task.spawn(async () => {
				// Only to show it: without its bytes it stays a card, and is sent the same.
				const { data } = await prompt.read(path);
				if (data && !disposed) {
					added.data = data;
					changed.Fire();
				}
			});
		}
		return true;
	}

	// The composer's Add: a file from the system's picker where the host has one, else a path typed into the
	// plugin's popover. Both end in `addPath`.
	async function attach(id) {
		const state = chatFor(id);
		if (state.sending) {
			return;
		}
		if (!canPickFile) {
			attachPathEditor.SetText("");
			popover.Open({ id: "attach", anchorKey: `add:${id}`, triggerKey: `add:${id}`, data: { chatId: id } });
			return;
		}
		// The official host takes `{ title }` and answers the chosen paths (or null); the fork took the title and
		// answered `{ path, error }`. Try the official shape first, then the fork's.
		let picked;
		try {
			picked = await filePicker.PickFileAsync({ title: t("composer.add"), multiple: true });
		} catch (e) {
			try {
				picked = await filePicker.PickFileAsync(t("composer.add"));
			} catch (e2) {
				toast.Show({ title: t("composer.attachFailed"), description: String(e2), variant: "error" });
				return;
			}
		}
		if (picked === undefined || picked === null) {
			return;
		}
		if (typeof picked === "string") {
			addPath(state, picked);
			return;
		}
		if (Array.isArray(picked)) {
			for (const path of picked) {
				if (typeof path === "string" && path !== "") {
					addPath(state, path);
				}
			}
			return;
		}
		if (isTable(picked)) {
			if (picked.error && picked.error !== "") {
				toast.Show({ title: t("composer.attachFailed"), description: picked.error, variant: "error" });
				return;
			}
			if (!picked.path || picked.path === "") {
				return;
			}
			addPath(state, picked.path);
		}
	}

	// Backspace before the words takes the last image's name out of the message; the image stays attached.
	function unmention(id) {
		const named = chatFor(id).paths.filter((one) => one.mention);
		if (named.length > 0) {
			named[named.length - 1].mention = false;
			changed.Fire();
		}
	}

	// `index` is 1-based, as the chips pass it.
	function detach(id, index) {
		const state = chatFor(id);
		if (state.paths[index - 1]) {
			state.paths.splice(index - 1, 1);
			changed.Fire();
		}
	}

	// The server's agents, read once per server, for the composer's agent picker (/api/agent).
	const agentsByServer = {};
	async function agentsFor(key) {
		const cached = agentsByServer[key];
		if (cached) {
			return cached;
		}
		const [list, err] = await request("GET", "/api/agent", undefined, key);
		if (err) {
			return [];
		}
		const out = [];
		for (const agent of model.items(list)) {
			if (isTable(agent) && typeof agent.id === "string" && agent.mode !== "subagent" && agent.hidden !== true) {
				out.push(agent);
			}
		}
		agentsByServer[key] = out;
		return out;
	}

	// The composer's agent picker: the app's menu beside the trigger, the session switched to the picked agent
	// (session.switchAgent: POST /api/session/:id/agent).
	async function pickAgent(id) {
		const state = chatFor(id);
		const info = state.info;
		const current = isTable(info) && typeof info.agent === "string" && info.agent !== "" ? info.agent : "build";
		const items = [];
		for (const agent of await agentsFor(state.server)) {
			items.push({ id: agent.id, title: capitalize(agent.id), checked: agent.id === current });
		}
		if (items.length === 0) {
			return;
		}
		const picked = await menu.OpenAsync({ anchorKey: `agent:${id}`, label: t("agent.title"), items });
		if (!picked || picked === current) {
			return;
		}
		if (state.draft) {
			state.info.agent = picked;
			changed.Fire();
			return;
		}
		const [, err] = await request("POST", `/api/session/${enc(id)}/agent`, { agent: picked }, state.server);
		if (err) {
			toast.Show({ title: t("agent.failed"), description: err, variant: "error" });
			return;
		}
		state.infoVersion += 1;
		changed.Fire();
	}

	// The composer's model picker: the app's Select model dialog, drawn by the plugin (search, provider sections,
	// the session's model checked, and its efforts on a second step). `session.switchModel` does the switch.
	const modelPicker = picker.create({
		ctx,
		t,
		changed,
		chatFor,
		infoFor,
	});
	modelPicker.mount();
	async function pickModel(id) {
		await modelPicker.open(id);
	}

	// Live updates ------------------------------------------------------------------------------------------

	// A chat on show in a column has been read, as the main chat's page tells its server: only while the window has the
	// focus, and only a session's own page (its subagents have no unread mark).
	let focused = true;
	async function seen(id) {
		const state = chats[id];
		if (!state || state.draft || !focused || disposed) {
			return;
		}
		const path = `/api/session/${enc(id)}`;
		const [info] = await request("GET", path, undefined, state.server);
		const time = info && !info.parentID && isTable(info.time) ? info.time : {};
		if (typeof time.idle === "number" && time.idle > (time.viewed ?? 0) && focused && second.shows(id)) {
			await request("POST", `${path}/view`, { idle: time.idle }, state.server);
		}
	}
	const seenSoon = (id) => task.delay(0.5, () => seen(id));
	ctx.FocusChanged.Connect((on) => {
		focused = on;
		if (on) {
			second.shown().forEach(seen);
		}
	});

	const DONE = {
		"session.execution.succeeded": true,
		"session.execution.failed": true,
		"session.execution.interrupted": true,
		"session.idle": true,
	};
	// Events that change what a list of sessions shows, and what a chat's header and pickers show.
	const LISTED = {
		"session.created": true,
		"session.archived": true,
		"session.unarchived": true,
		"session.deleted": true,
		"session.renamed": true,
		"session.metadata.updated": true,
	};
	const INFO = {
		"session.renamed": true,
		"session.metadata.updated": true,
		"session.deleted": true,
		"session.moved": true,
		"session.agent.selected": true,
		"session.model.selected": true,
	};
	server.OnEvent("session.", { allServers: true }).Connect((event) => {
		if (disposed) {
			return;
		}
		const id = model.eventSession(event.data);
		if (!id) {
			return;
		}
		if (LISTED[event.type]) {
			listVersion += 1;
			drawSoon();
		}
		const state = chats[id];
		if (!state || event.serverId !== state.server) {
			return;
		}
		state.seen = clock();
		if (event.type === "session.execution.started") {
			state.busy = true;
			drawSoon();
		} else if (DONE[event.type]) {
			state.busy = false;
			state.due = 0;
			state.completed += 1;
			state.askers = {};
			state.asks += 1;
			if (second.shows(id)) {
				seenSoon(id);
			}
		}
		if (INFO[event.type]) {
			state.infoVersion += 1;
			drawSoon();
		}
		if (!state.messages) {
			// The first read is on its way, and this may be newer than it.
			state.again = true;
			return;
		}
		const next = feed.apply(state.messages, event, Date.now());
		if (next === feed.DRAW) {
			// A read on its way was taken before this; one more settles it. A stream's words settle themselves.
			if (state.reading && !event.type.endsWith(".delta")) {
				state.again = true;
			}
			drawSoon();
		} else if (next === feed.TAIL) {
			tailSoon(state);
		} else if (next === feed.RELOAD) {
			state.messages = undefined;
			drawSoon();
		}
	});

	// Questions and approvals: the chat they belong to, its own or one of its subagents', reads what waits.
	function asked(event) {
		const data = isTable(event.data) ? event.data : {};
		const owner = typeof data.sessionID === "string" ? data.sessionID : isTable(data.form) ? data.form.sessionID : undefined;
		if (disposed || typeof owner !== "string") {
			return;
		}
		let at = owner;
		for (let depth = 0; at && depth < 8; depth++) {
			const state = chats[at];
			if (state && state.server === event.serverId) {
				if (at !== owner) {
					state.askers[owner] = true;
				}
				state.asks += 1;
				drawSoon();
			}
			at = sessions.Get(at, event.serverId)?.parentId;
		}
	}
	server.OnEvent("permission.", { allServers: true }).Connect(asked);
	server.OnEvent("form.", { allServers: true }).Connect(asked);

	// Events were lost while the server was away: read what happened meanwhile.
	server.Connected.Connect((up) => {
		if (!up || disposed) {
			return;
		}
		listVersion += 1;
		for (const state of Object.values(chats)) {
			state.failed = undefined;
			state.asks += 1;
			if (state.messages) {
				tailSoon(state);
			}
		}
		changed.Fire();
	});

	// A fallback for when the event stream does not carry a chat: while a reply is due, read it now and then.
	task.spawn(async () => {
		while (!disposed) {
			await task.wait(POLL_SECONDS);
			if (disposed) break;
			const now = clock();
			for (const state of Object.values(chats)) {
				if (state.due > 0 && now <= state.due + POLL_SECONDS && now - state.seen > POLL_SECONDS) {
					refresh(state.id);
				}
			}
		}
	});

	// Contributions -----------------------------------------------------------------------------------------

	const api = {
		ctx,
		t,
		changed,
		chatFor,
		infoFor,
		messagesFor,
		permissionsFor,
		send,
		stop,
		reply,
		attach,
		detach,
		paste,
		unmention,
		pickAgent,
		pickModel,
		pickEffort: modelPicker.openEffort,
		variantsFor: modelPicker.variants,
		modelInfo: modelPicker.info,
		formsFor,
		answerForm,
		dismissForm,
		loadOlder,
		retry: (id) => {
			chatFor(id).failed = undefined;
			chatFor(id).infoVersion += 1;
			changed.Fire();
		},
	};
	const render = chat.create(api);

	const second = dock.create({
		ctx,
		t,
		changed,
		chatFor,
		infoFor,
		serverKey,
		serverList,
		sessionsList,
		refreshList: () => {
			listVersion += 1;
		},
		draftId,
		render,
		seen: seenSoon,
		fresh: () => task.spawn(fresh),
	});

	// What other plugins may ask for: a session beside the main chat, and the room the columns take.
	ctx.GetService("Contracts").Provide(ctx.id, {
		version: 1,
		open: (sessionId, server, options) => second.beside(sessionId, server, isTable(options) && options.add === true),
		width: () => second.width(),
	});

	// A new, empty session beside the main chat: its folder, server, agent and model, none of its conversation.
	async function fresh() {
		const id = currentSessionId();
		if (!id) {
			second.add();
			return;
		}
		const known = sessions.Get(id);
		const key = known?.serverId ?? serverKey();
		const [info] = await request("GET", `/api/session/${enc(id)}`, undefined, key);
		if (disposed) {
			return;
		}
		const directory = model.directoryOf(info) || known?.directory;
		if (!directory) {
			second.add();
			return;
		}
		const seed = {};
		if (isTable(info) && isTable(info.model)) {
			seed.model = info.model;
		}
		if (isTable(info) && typeof info.agent === "string") {
			seed.agent = info.agent;
		}
		second.fresh(directory, key, seed);
	}

	ctx.AddMenuItem({
		menu: "session.panel",
		id: "new",
		// Among the app's own panels, where a new tab is looked for.
		order: 25,
		title: t("command.second"),
		icon: "new-session",
		keybind: `${ctx.id}.second`,
		run: () => {
			task.spawn(fresh);
		},
	});

	ctx.AddCommand({
		id: "second",
		title: t("command.second"),
		description: t("command.second.description"),
		keywords: "new chat session beside side by side split nuevo chat sesion lado dividir",
		group: t("group"),
		section: "session",
		bind: "mod+alt+j",
		run: async () => {
			await fresh();
		},
	});

	ctx.AddCommand({
		id: "pick",
		title: t("command.pick"),
		description: t("command.pick.description"),
		keywords: "open session beside pick abrir sesion existente al lado elegir",
		group: t("group"),
		section: "session",
		bind: "mod+alt+k",
		run: () => second.add(),
	});

	ctx.AddCommand({
		id: "hide",
		title: t("command.hide"),
		description: t("command.hide.description"),
		keywords: "hide show chats beside ocultar mostrar chats lado",
		group: t("group"),
		section: "session",
		bind: "mod+alt+h",
		run: () => second.toggle(),
	});

	ctx.AddCommand({
		id: "swap",
		title: t("dock.swap"),
		description: t("command.swap.description"),
		keywords: "swap chats second main intercambiar segundo principal",
		group: t("group"),
		section: "session",
		run: () => second.swap(),
	});

	// Another chat beside from the + menu, and any session from its row.
	addMenuItem({
		menu: "session.panel",
		id: "second",
		order: 26,
		title: t("command.pick"),
		icon: "layout-right",
		keybind: `${ctx.id}.pick`,
		run: () => second.add(),
	});
	addMenuItem({
		menu: "session.row",
		id: "open-beside",
		order: 80,
		title: t("menu.beside"),
		icon: "layout-right",
		run: (sessionId) => second.open(sessionId, serverOf(sessionId)),
	});

	// A new session beside, from the composer's + menu.
	addMenuItem({
		menu: "composer.add",
		id: "new-composer",
		order: 90,
		title: t("command.second"),
		icon: "new-session",
		when: () => Boolean(currentSessionId()),
		run: () => {
			task.spawn(fresh);
		},
	});

	// Hosts before 1.15 have no System:PickFileAsync: Add asks for the server path in a popover instead.
	ctx.AddPopover({
		id: "attach",
		title: t("composer.add"),
		width: 320,
		render: (view, props) => {
			const data = props.data;
			const chatId = isTable(data) && typeof data.chatId === "string" ? data.chatId : undefined;
			if (!chatId) {
				return undefined;
			}
			const state = chatFor(chatId);
			function add() {
				if (addPath(state, attachPathEditor.Text(), true)) {
					attachPathEditor.SetText("");
					popover.Close();
				} else {
					toast.Info(t("composer.pathRequired"));
				}
			}
			// The Luau `p` padding is `pad` in the JS typings.
			return ui.col({ w: "full", pad: 12, gap: 8 }, [
				ui.field({
					editor: attachPathEditor,
					placeholder: t("composer.attachPath"),
					label: t("composer.attachPath"),
					variant: "default",
					w: "full",
					onSubmit: add,
				}),
				ui.row({ justify: "end", gap: 6 }, [
					ui.button({
						text: t("composer.addFile"),
						variant: "primary",
						size: "small",
						onPress: add,
					}),
				]),
			]);
		},
	});

	servers.Changed.Connect(() => {
		changed.Fire();
	});
	// Labels come from the catalog: redraw memoized rows when the language changes.
	i18n.Changed.Connect(() => {
		changed.Fire();
	});
});
