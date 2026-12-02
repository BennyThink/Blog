import { decodeHTMLStrict } from "entities";
import { marked, type MarkedToken, type Token, type Tokens } from "marked";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";

type Mark = { type: string; attrs?: Record<string, unknown> };

export type MarkdownNode = {
	type: string;
	attrs?: Record<string, unknown>;
	content?: MarkdownNode[];
	marks?: Mark[];
	text?: string;
};

export type MarkdownImage = { source: string; alt: string };
type Conversion = { zh: boolean; images?: MarkdownImage[] };

type HtmlNode = DefaultTreeAdapterTypes.ChildNode;

const hardBreak = { type: "hardBreak" };
const linkSchemes = new Set(["http:", "https:", "mailto:", "tel:"]);

function text(value: string, marks: Mark[] = []): MarkdownNode[] {
	return value ? [{ type: "text", text: value, marks }] : [];
}

function imagePlaceholder(alt: string, source: string, zh: boolean): string {
	const filename = source.split(/[?#]/, 1)[0].split(/[/\\]/).at(-1) ?? "";
	const description = alt.trim() || (/^data:/i.test(source) ? "" : filename);
	const label = zh ? "待插入图片" : "Image to insert";
	return description ? `［${label}${zh ? "：" : ": "}${description}］` : `［${label}］`;
}

function image(alt: string, source: string, { zh, images }: Conversion, marks: Mark[]): MarkdownNode[] {
	const fallback = text(imagePlaceholder(alt, source, zh), marks.filter(({ type }) => type !== "link"));
	if (!images) return fallback;
	const index = images.push({ source, alt }) - 1;
	return [{ type: "markdownImage", attrs: { index }, content: fallback }];
}

function htmlContent(node: HtmlNode, options: Conversion, marks: Mark[]): MarkdownNode[] {
	if ("value" in node) return text(node.value, marks);
	if (!("tagName" in node)) return [];
	switch (node.tagName) {
		case "img": {
			const alt = node.attrs.find(({ name }) => name === "alt")?.value ?? "";
			const src = node.attrs.find(({ name }) => name === "src")?.value ?? "";
			return image(alt, src, options, marks);
		}
		case "br": return [hardBreak];
		case "script":
		case "style": return [];
		default: return node.childNodes.flatMap((child) => htmlContent(child, options, marks));
	}
}

function safeLink(href: string): boolean {
	const scheme = /^[a-z][a-z\d+.-]*:/i.exec(href)?.[0].toLowerCase();
	return Boolean(href) && !/[\u0000-\u001f\u007f]/.test(href) && (!scheme || linkSchemes.has(scheme));
}

function inline(tokens: Token[], options: Conversion, marks: Mark[] = []): MarkdownNode[] {
	return tokens.flatMap((raw): MarkdownNode[] => {
		const token = raw as MarkedToken;
		switch (token.type) {
			case "strong": return inline(token.tokens, options, [...marks, { type: "bold" }]);
			case "em": return inline(token.tokens, options, [...marks, { type: "italic" }]);
			case "del": return inline(token.tokens, options, [...marks, { type: "strike" }]);
			case "codespan": return text(token.text, [...marks, { type: "code" }]);
			case "br": return [hardBreak];
			case "checkbox": return text(token.checked ? "☑ " : "☐ ", marks);
			case "escape": return text(token.text, marks);
			case "image": {
				const alt = inline(token.tokens, { zh: options.zh }).map((node) => node.text ?? " ").join("");
				return image(alt, decodeHTMLStrict(token.href), options, marks);
			}
			case "link": {
				const href = decodeHTMLStrict(token.href).trim().replaceAll(" ", "%20");
				return inline(token.tokens, options, safeLink(href) ? [...marks, { type: "link", attrs: { href } }] : marks);
			}
			case "html": return parseFragment(token.block ? token.text.trim() : token.text).childNodes.flatMap((node) => htmlContent(node, options, marks));
			case "text": return token.tokens
				? inline(token.tokens, options, marks)
				: text((token.escaped ? token.text : decodeHTMLStrict(token.text)).replace(/\n/g, " "), marks);
			default: return text(token.raw, marks);
		}
	});
}

function paragraph(content: MarkdownNode[]): MarkdownNode {
	return { type: "paragraph", content };
}

function listText(node: MarkdownNode): MarkdownNode[] {
	if (node.type === "markdownImage") return [node];
	if (node.type === "paragraph" || node.type === "heading") return node.content ?? [];
	if (node.text) return node.text.split("\n").flatMap((part, i) => [...(i ? [hardBreak] : []), ...text(part, node.marks)]);
	const lines = node.content?.map(listText).filter((line) => line.length) ?? [];
	return lines.flatMap((line, i) => i ? [hardBreak, ...line] : line);
}

function listItem(item: Tokens.ListItem, options: Conversion): MarkdownNode {
	const content: MarkdownNode[] = [];
	let line: MarkdownNode[] = [];
	for (const raw of item.tokens) {
		const token = raw as MarkedToken;
		if (token.type === "list") {
			if (line.length || !content.length) content.push(paragraph(line));
			line = [];
			content.push(list(token, options));
			continue;
		}
		if (token.type === "space" || token.type === "def") continue;
		// EmDash stores list items as text and nested lists. Keep other children readable.
		for (const node of blocks([token], options)) {
			const children = listText(node);
			if (children.length) line.push(...(line.length ? [hardBreak] : []), ...children);
		}
	}
	if (line.length || !content.length) content.push(paragraph(line));
	return { type: "listItem", content };
}

function list(token: Tokens.List, options: Conversion): MarkdownNode {
	return {
		type: token.ordered ? "orderedList" : "bulletList",
		attrs: token.ordered ? { start: token.start } : undefined,
		content: token.items.map((item) => listItem(item, options)),
	};
}

function blockquote(token: Tokens.Blockquote, options: Conversion): MarkdownNode[] {
	// The native serializer only retains paragraph children of quotes.
	// Keep other blocks in sequence at the document level so they survive saving.
	return blocks(token.tokens, options).map((node) => node.type === "paragraph" ? { type: "blockquote", content: [node] } : node);
}

function blocks(tokens: Token[], options: Conversion): MarkdownNode[] {
	return tokens.flatMap((raw): MarkdownNode[] => {
		const token = raw as MarkedToken;
		switch (token.type) {
			case "space":
			case "def": return [];
			case "heading": return [{ type: "heading", attrs: { level: token.depth }, content: inline(token.tokens, options) }];
			case "blockquote": return blockquote(token, options);
			case "code": return [{ type: "codeBlock", attrs: { language: token.lang?.match(/^\S+/)?.[0] || "plaintext" }, content: text(token.text) }];
			case "hr": return [{ type: "horizontalRule" }];
			case "list": return [list(token, options)];
			case "table": return [{
				type: "table",
				content: [token.header, ...token.rows].map((row) => ({
					type: "tableRow",
					content: row.map((cell) => ({
						type: cell.header ? "tableHeader" : "tableCell",
						attrs: { textAlign: cell.align },
						content: [paragraph(inline(cell.tokens, options))],
					})),
				})),
			}];
			default: {
				const content = token.type === "paragraph" ? inline(token.tokens, options) : inline([token], options);
				return content.length ? [paragraph(content)] : [];
			}
		}
	});
}

export function markdownToEditorBlocks(markdown: string, zh: boolean, images?: MarkdownImage[]): MarkdownNode[] {
	return blocks(marked.lexer(markdown.replace(/^\uFEFF/, ""), { gfm: true }), { zh, images });
}
