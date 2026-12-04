import type { PortableTextBlock } from "emdash";

function escapeHtml(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function safeUrl(value: unknown, siteUrl: URL): string | undefined {
	if (typeof value !== "string" || !value.trim()) return undefined;
	try {
		const url = new URL(value, siteUrl);
		return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
	} catch {
		return undefined;
	}
}

function renderImage(block: Record<string, any>, siteUrl: URL): string {
	const src = safeUrl(block.asset?.url, siteUrl);
	if (!src) return "";
	const alt = escapeHtml(typeof block.alt === "string" ? block.alt : "");
	const caption = typeof block.caption === "string" ? block.caption : "";
	const image = `<img src="${escapeHtml(src)}" alt="${alt}">`;
	const link = typeof block.link === "string" ? block.link : block.link?.href;
	const href = safeUrl(link, siteUrl);
	const content = href ? `<a href="${escapeHtml(href)}">${image}</a>` : image;
	return caption ? `<figure>${content}<figcaption>${escapeHtml(caption)}</figcaption></figure>` : `<p>${content}</p>`;
}

function renderText(block: Record<string, any>, siteUrl: URL): string {
	const definitions = new Map((Array.isArray(block.markDefs) ? block.markDefs : []).map((mark: any) => [mark._key, mark]));
	const text = (Array.isArray(block.children) ? block.children : []).map((child: any) => {
		if (child?._type !== "span" || typeof child.text !== "string") return "";
		let html = escapeHtml(child.text).replace(/\n/g, "<br>");
		for (const mark of child.marks ?? []) {
			const definition = definitions.get(mark) as Record<string, any> | undefined;
			if (definition?._type === "link") {
				const href = safeUrl(definition.href, siteUrl);
				if (href) html = `<a href="${escapeHtml(href)}">${html}</a>`;
			} else if (mark === "strong") html = `<strong>${html}</strong>`;
			else if (mark === "em") html = `<em>${html}</em>`;
			else if (mark === "code") html = `<code>${html}</code>`;
			else if (mark === "underline") html = `<u>${html}</u>`;
			else if (mark === "strike-through" || mark === "strike") html = `<s>${html}</s>`;
		}
		return html;
	}).join("");
	if (!text) return "";
	const style = typeof block.style === "string" ? block.style : "normal";
	const tag = /^h[1-6]$/.test(style) ? style : style === "blockquote" ? "blockquote" : "p";
	return `<${tag}>${text}</${tag}>`;
}

/** HTML for RSS readers, with links and media resolved against the public site. */
export function renderRssContent(blocks: PortableTextBlock[] | undefined, siteUrl: URL): string {
	if (!Array.isArray(blocks)) return "";
	const output: string[] = [];
	let list: "ul" | "ol" | undefined;
	for (const block of blocks) {
		const value = block as Record<string, any>;
		if (value._type === "block" && value.listItem) {
			const nextList = value.listItem === "number" ? "ol" : "ul";
			if (list !== nextList) {
				if (list) output.push(`</${list}>`);
				output.push(`<${nextList}>`);
				list = nextList;
			}
			const text = renderText(value, siteUrl).replace(/^<p>|<\/p>$/g, "");
			output.push(`<li>${text}</li>`);
			continue;
		}
		if (list) { output.push(`</${list}>`); list = undefined; }
		if (value._type === "block") output.push(renderText(value, siteUrl));
		else if (value._type === "image") output.push(renderImage(value, siteUrl));
		else if (value._type === "gallery" && Array.isArray(value.images)) {
			for (const image of value.images) output.push(renderImage(image, siteUrl));
		} else if (value._type === "code" && typeof value.code === "string") {
			output.push(`<pre><code>${escapeHtml(value.code)}</code></pre>`);
		} else if (value._type === "break") {
			output.push("<hr>");
		} else if (value._type === "table" && Array.isArray(value.rows)) {
			const rows = value.rows.map((row: any) => `<tr>${(row.cells ?? []).map((cell: any) => {
				const tag = cell.isHeader ? "th" : "td";
				const content = renderText({ children: cell.content, markDefs: cell.markDefs }, siteUrl).replace(/^<p>|<\/p>$/g, "");
				return `<${tag}>${content}</${tag}>`;
			}).join("")}</tr>`).join("");
			output.push(`<table>${rows}</table>`);
		} else if (typeof value.content === "string") {
			output.push(`<p>${escapeHtml(value.content)}</p>`);
		} else if (typeof value.label === "string") {
			const href = safeUrl(value.href, siteUrl);
			output.push(href ? `<p><a href="${escapeHtml(href)}">${escapeHtml(value.label)}</a></p>` : `<p>${escapeHtml(value.label)}</p>`);
		}
	}
	if (list) output.push(`</${list}>`);
	return output.filter(Boolean).join("\n");
}
