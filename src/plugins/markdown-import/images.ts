import { apiFetch, uploadMedia } from "@emdash-cms/admin";
import { mediaFileUrl } from "../../utils/media-proxy.ts";
import { markdownToEditorBlocks, type MarkdownImage, type MarkdownNode } from "./convert.ts";
import { imageExtensions, maxImageBytes } from "./limits.ts";
import { relativeImagePath, type NotionZip } from "./notion-zip.ts";

export type ImageResult = MarkdownImage & { reused?: boolean; error?: string };
type Media = Awaited<ReturnType<typeof uploadMedia>>;
type UploadResult = { media: Media } | { error: string };

async function remoteFile(url: URL, signal: AbortSignal) {
	const response = await apiFetch("/_emdash/api/plugins/dmesg-theme/markdown-image", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ url: url.href }),
		signal,
	});
	if (!response.ok) throw new Error(response.status === 422 ? await response.text() : `HTTP ${response.status}`);
	const blob = await response.blob();
	const extension = Object.hasOwn(imageExtensions, blob.type) ? imageExtensions[blob.type] : undefined;
	if (!extension) throw new Error("UNSUPPORTED_IMAGE");
	const name = url.pathname.split("/").at(-1)?.replace(/\.[^.]*$/, "").slice(0, 80);
	return new File([blob], `${name || "markdown-image"}.${extension}`, { type: blob.type });
}

function embeddedFile(source: string) {
	const match = /^data:([^;,]+);base64,([a-z\d+/=\s]+)$/i.exec(source);
	if (!match) return;
	const mime = match[1].toLowerCase();
	const extension = imageExtensions[mime];
	if (!extension) throw new Error("UNSUPPORTED_IMAGE");
	if (match[2].replace(/\s/g, "").length > Math.ceil(maxImageBytes / 3) * 4) throw new Error("IMAGE_TOO_LARGE");
	let binary: string;
	try { binary = atob(match[2].replace(/\s/g, "")); }
	catch { throw new Error("UNSUPPORTED_IMAGE"); }
	if (binary.length > maxImageBytes) throw new Error("IMAGE_TOO_LARGE");
	const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
	return new File([bytes], `docx-image.${extension}`, { type: mime });
}

function remoteUrl(source: string) {
	if (!/^https?:/i.test(source.trim())) return;
	try {
		const url = new URL(source);
		url.hash = "";
		return url;
	} catch { throw new Error("INVALID_URL"); }
}

export function createImageImporter(signal: AbortSignal, archive?: NotionZip) {
	const uploaded = new Map<string, UploadResult>();
	return async (markdown: string, zh: boolean, page?: string, results: ImageResult[] = [], sourceFiles?: ReadonlyMap<string, File>) => {
		const references: MarkdownImage[] = [];
		const blocks = markdownToEditorBlocks(markdown, zh, references);
		const images: (MarkdownNode | undefined)[] = [];
		for (const reference of references) {
			signal.throwIfAborted();
			try {
				const embedded = sourceFiles?.get(reference.source) ?? embeddedFile(reference.source);
				const url = remoteUrl(reference.source);
				const path = page && relativeImagePath(page, reference.source);
				const key = embedded ? reference.source : url?.href ?? path;
				if (!key) throw new Error("UNSUPPORTED_SOURCE");
				const existing = uploaded.get(key);
				let outcome = existing;
				if (!outcome) {
					if (uploaded.size >= 100) throw new Error("TOO_MANY_IMAGES");
					try {
						const file = embedded ?? (url ? await remoteFile(url, signal) : await archive!.image(path!));
						if (!file.size) throw new Error("UNSUPPORTED_IMAGE");
						if (file.size > maxImageBytes) throw new Error("IMAGE_TOO_LARGE");
						const media = await uploadMedia(file, { signal });
						const mediaUrl = media.url || (media.storageKey && mediaFileUrl(media.storageKey));
						if (!mediaUrl) throw new Error("UPLOAD_FAILED");
						outcome = { media: { ...media, url: mediaUrl } };
					} catch (error) {
						signal.throwIfAborted();
						outcome = { error: error instanceof Error ? error.message : "UPLOAD_FAILED" };
					}
					uploaded.set(key, outcome);
				}
				if ("error" in outcome) throw new Error(outcome.error);
				results.push({ ...reference, reused: !!existing });
				const item = outcome.media;
				images.push({ type: "image", attrs: {
					src: item.url, mediaId: item.id, alt: reference.alt, width: item.width, height: item.height,
					blurhash: item.blurhash, dominantColor: item.dominantColor,
				} });
			} catch (error) {
				signal.throwIfAborted();
				results.push({ ...reference, error: error instanceof Error ? error.message : "UPLOAD_FAILED" });
				images.push(undefined);
			}
		}
		return blocks.flatMap((block) => liftImages(block, images));
	};
}

export function liftImages(node: MarkdownNode, images: (MarkdownNode | undefined)[]): MarkdownNode[] {
	if (node.type === "markdownImage") {
		const image = images[Number(node.attrs?.index)];
		return image ? [image] : node.content ?? [];
	}
	if (!node.content?.length) return [node];

	const blocks: MarkdownNode[] = [];
	let children: MarkdownNode[] = [];
	let startIndex = 0;
	let lastIndex = 0;
	const flush = () => {
		if (!children.length) return;
		if (node.type === "listItem" && children[0].type !== "paragraph") {
			children.unshift({ type: "paragraph" });
		}
		if (node.type === "tableRow") {
			const blank = (cell: MarkdownNode) => ({ ...cell, content: [{ type: "paragraph" }] });
			children = [
				...node.content!.slice(0, startIndex).map(blank),
				...children,
				...node.content!.slice(lastIndex + 1).map(blank),
			];
		}
		const attrs = node.type === "orderedList" && startIndex
			? { ...node.attrs, start: Number(node.attrs?.start ?? 1) + startIndex } : node.attrs;
		blocks.push({ ...node, attrs, content: children });
		children = [];
	};

	for (const [index, child] of node.content.entries()) {
		for (const piece of liftImages(child, images)) {
			if (piece.type === "image") {
				flush();
				blocks.push(piece);
			} else {
				if (!children.length) startIndex = index;
				lastIndex = index;
				children.push(piece);
			}
		}
	}
	flush();
	return blocks;
}
