import { definePlugin } from "emdash";

export function createPlugin() {
	return definePlugin({
		id: "markdown-import",
		version: "0.1.0",
		displayName: "Markdown Import",
		description: "Import a local Markdown file into the post editor.",
	});
}
