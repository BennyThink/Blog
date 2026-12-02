import mammoth from "mammoth";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import { imageExtensions } from "./limits.ts";

export type DocxConversion = {
	markdown: string;
	warnings: string[];
	images: Map<string, File>;
};

/** Convert the semantic HTML emitted by Mammoth through the same Markdown pipeline
 * used by file, paste, and Notion imports. This keeps one Portable Text mapping. */
export async function docxToMarkdown(arrayBuffer: ArrayBuffer): Promise<DocxConversion> {
	let result: Awaited<ReturnType<typeof mammoth.convertToHtml>>;
	const images = new Map<string, File>();
	try {
		const NodeBuffer = (globalThis as unknown as { Buffer?: { from(value: ArrayBuffer): unknown } }).Buffer;
		const input = NodeBuffer ? { buffer: NodeBuffer.from(arrayBuffer) } : { arrayBuffer };
		result = await mammoth.convertToHtml(input as Parameters<typeof mammoth.convertToHtml>[0], {
			includeDefaultStyleMap: true,
			ignoreEmptyParagraphs: true,
			convertImage: mammoth.images.imgElement(async (image) => {
				const mime = image.contentType.toLowerCase();
				const source = `docx-image:${images.size}`;
				const extension = imageExtensions[mime] ?? "bin";
				images.set(source, new File([await image.readAsArrayBuffer()], `docx-image-${images.size + 1}.${extension}`, { type: mime }));
				return { src: source };
			}),
		});
	} catch {
		throw new Error("DOCX_INVALID");
	}

	const turndown = new TurndownService({
		bulletListMarker: "-",
		codeBlockStyle: "fenced",
		emDelimiter: "_",
		headingStyle: "atx",
	});
	turndown.use(gfm);
	// Word tables do not identify a header row. Emit the first row as the
	// editable table header expected by GFM/our Portable Text converter.
	turndown.addRule("wordTable", {
		filter: "table",
		replacement(_content, node) {
			const rows = Array.from((node as HTMLElement).querySelectorAll("tr"));
			if (!rows.length) return "";
			const cells = rows.map((row) => Array.from(row.children)
				.filter((cell) => cell.tagName === "TH" || cell.tagName === "TD")
				.map((cell) => turndown.turndown(cell.innerHTML)
					.replace(/\s*\n+\s*/g, " ").replace(/\|/g, "\\|").trim()));
			const width = Math.max(...cells.map((row) => row.length));
			const line = (row: string[]) => `| ${Array.from({ length: width }, (_, index) => row[index] ?? "").join(" | ")} |`;
			return `\n\n${line(cells[0])}\n${line(Array.from({ length: width }, () => "---"))}\n${cells.slice(1).map(line).join("\n")}\n\n`;
		},
	});
	const markdown = turndown.turndown(result.value).trim();
	return {
		markdown,
		warnings: result.messages.map(({ message }) => message),
		images,
	};
}
