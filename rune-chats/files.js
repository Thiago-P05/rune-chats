// The files that go with a prompt: what the server takes (`files`, each a `uri`) and how to get there from a path on
// this computer or from the clipboard.
//
// A file: URL is read by the server, so it only serves for the app's own server. For any other one, and for an image
// in the clipboard, the bytes travel inside the prompt as a data: URL. The plugin host reads bytes only inside the
// workspace and never hands over the clipboard's, so on Windows a hidden PowerShell reads them.

// The host keeps 16 MiB of a process's output, and base64 takes a third more than the file.
const MAX_BYTES = 11 * 1024 * 1024;
const RASTER = Object.freeze({ "image/png": true, "image/jpeg": true, "image/gif": true, "image/webp": true });
// Larger pictures are named in the sent message rather than drawn.
const MAX_DRAWN = 12 * 1024 * 1024;

const M = {};

// It runs from a file in the plugin's data folder: on the command line, an antivirus that inspects it can hold the
// process forever. The path to read goes in a variable, never in the script.
const SCRIPT_NAME = "read.ps1";
const SCRIPT = `# Rune Chats: writes to its output the file named in RUNE_CHATS_FILE or, without one, what the clipboard holds.
$ErrorActionPreference = 'Stop'
$limit = ${MAX_BYTES}
$out = [Console]::Out

if ($env:RUNE_CHATS_FILE) {
	$file = New-Object IO.FileInfo $env:RUNE_CHATS_FILE
	if (-not $file.Exists) { $out.Write('missing'); exit }
	if ($file.Length -gt $limit) { $out.Write('large'); exit }
	$out.Write('data:' + [Convert]::ToBase64String([IO.File]::ReadAllBytes($file.FullName)))
	exit
}

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$clipboard = [Windows.Forms.Clipboard]

# Files copied in the Explorer answer their paths.
if ($clipboard::ContainsFileDropList()) {
	$paths = @($clipboard::GetFileDropList() | ForEach-Object { [Uri]::EscapeDataString($_) })
	$out.Write('paths:' + ($paths -join ','))
	exit
}

# A picture answers its PNG.
$png = $clipboard::GetData('PNG')
if ($png -isnot [IO.MemoryStream]) {
	$image = $clipboard::GetImage()
	if ($null -eq $image) { $out.Write('empty'); exit }
	$png = New-Object IO.MemoryStream
	$image.Save($png, [Drawing.Imaging.ImageFormat]::Png)
}
if ($png.Length -gt $limit) { $out.Write('large'); exit }
$out.Write('data:' + [Convert]::ToBase64String($png.ToArray()))
`;

// What a script wrote: { data }, { paths } or { error: "missing" | "large" | "empty" | "failed" }.
function parse(output) {
	const text = output && output.ok && typeof output.stdout === "string" ? output.stdout.trim() : "";
	if (text.startsWith("data:") && text.length > 5) {
		return { data: text.slice(5) };
	}
	if (text.startsWith("paths:")) {
		const paths = text
			.slice(6)
			.split(",")
			.filter((one) => one !== "")
			.map((one) => decodeURIComponent(one));
		return paths.length > 0 ? { paths } : { error: "empty" };
	}
	return { error: text === "missing" || text === "large" || text === "empty" ? text : "failed" };
}
M.parse = parse;

// The file: URL of an absolute path, Windows' (drive or share) or not. `enc` percent-encodes a segment.
function fileUri(path, enc) {
	const windows = /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");
	const parts = (windows ? path.replace(/\\/g, "/") : path).split("/");
	const encoded = parts.map((part, index) => (index === 0 && /^[A-Za-z]:$/.test(part) ? part : enc(part))).join("/");
	if (encoded.startsWith("//")) {
		return `file:${encoded}`;
	}
	return encoded.startsWith("/") ? `file://${encoded}` : `file:///${encoded}`;
}
M.fileUri = fileUri;

// The files of a sent message, for its bubble: { name, mime, data } with `data` only for a picture that can be drawn.
M.ofMessage = (message) => {
	const sent = Array.isArray(message.files) ? message.files : [];
	const out = [];
	for (const file of sent) {
		if (typeof file !== "object" || file === null) {
			continue;
		}
		const mime = typeof file.mime === "string" ? file.mime : "";
		const data = typeof file.data === "string" ? file.data : "";
		out.push({
			name: typeof file.name === "string" && file.name !== "" ? file.name : mime,
			mime,
			mention: typeof file.mention === "object" && file.mention !== null ? file.mention : undefined,
			data: RASTER[mime] && data !== "" && data.length <= MAX_DRAWN ? data : undefined,
		});
	}
	return out;
};

M.isPicture = (mime) => RASTER[mime] === true;

// A pasted image is named in the message as the session composer does, "@pasted-image-1.png", over the words typed.
// Returns the text to send and gives each named file (same order as `paths`) where its name sits, in UTF-16 units.
M.withMentions = (text, paths, ready) => {
	let out = "";
	paths.forEach((path, index) => {
		if (!path.mention) {
			return;
		}
		const tag = `@${path.name}`;
		const start = out === "" ? 0 : out.length + 1;
		out += out === "" ? tag : ` ${tag}`;
		ready[index].mention = { start, end: start + tag.length, text: tag };
	});
	return out !== "" && text !== "" ? `${out} ${text}` : out + text;
};

// The names a sent message starts with, drawn as tags, and the words after them: [names, rest].
M.leadingMentions = (text, files) => {
	const named = files.filter((file) => file.mention).sort((a, b) => a.mention.start - b.mention.start);
	const tags = [];
	let at = 0;
	for (const { mention } of named) {
		const tag = mention.text;
		if (typeof tag !== "string" || tag === "" || mention.start !== at || !text.startsWith(tag, at)) {
			break;
		}
		tags.push(tag);
		at += tag.length;
		while (text[at] === " ") {
			at += 1;
		}
	}
	return [tags, text.slice(at)];
};

M.create = (ctx, enc) => {
	let process;
	try {
		process = ctx.GetService("Process");
	} catch (e) {
		// A host without processes: files still go by path to the app's own server.
	}

	// The script's path, written once per load.
	let script;
	async function scriptPath() {
		if (!script) {
			const app = ctx.GetService("App");
			const written = await app.WriteDataFileAsync(SCRIPT_NAME, SCRIPT);
			if (!written || written.ok === false || written.error) {
				throw new Error("read.ps1 was not written");
			}
			script = `${app.PluginDataDir()}/${SCRIPT_NAME}`;
		}
		return script;
	}

	async function run(env) {
		if (!process || typeof process.RunAsync !== "function") {
			return { error: "failed" };
		}
		try {
			const path = await scriptPath();
			return parse(
				await process.RunAsync({
					program: "powershell.exe",
					args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Sta", "-ExecutionPolicy", "Bypass", "-File", path],
					env,
					timeout: 15,
				}),
			);
		} catch (e) {
			return { error: "failed" };
		}
	}

	return {
		clipboard: () => run(),
		// The bytes of a file on this computer, as { data } or { error }.
		read: (path) => run({ RUNE_CHATS_FILE: path }),
		// The prompt's `files` for a server. Returns [files, failure], the failure as { name, reason }.
		forPrompt: async (paths, serverKey) => {
			const out = [];
			for (const file of paths) {
				if (file.path && (serverKey === "local" || file.onServer)) {
					out.push({ uri: fileUri(file.path, enc), name: file.name });
				} else if (file.data) {
					out.push({ uri: `data:${file.mime};base64,${file.data}`, name: file.name });
				} else {
					const { data, error } = await run({ RUNE_CHATS_FILE: file.path });
					if (error) {
						return [undefined, { name: file.name, reason: error }];
					}
					out.push({ uri: `data:${file.mime};base64,${data}`, name: file.name });
				}
			}
			return [out, undefined];
		},
	};
};

module.exports = M;