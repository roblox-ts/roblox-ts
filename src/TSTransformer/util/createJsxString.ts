import luau from "@roblox-ts/luau-ast";

export function createJsxString(text: string, quote: '"' | "'" = '"') {
	text = text.replace(/\\/g, "\\\\");
	text = text.replace(quote === '"' ? /"/g : /'/g, `\\${quote}`);
	text = text.replace(
		// eslint-disable-next-line no-control-regex -- decoded entities can contain literal control characters
		/[\x00-\x1f\x7f]/g,
		character => `\\x${character.charCodeAt(0).toString(16).padStart(2, "0")}`,
	);

	// decoded text needs quoted escapes even when it contains both quote characters
	return luau.string(text, quote);
}
