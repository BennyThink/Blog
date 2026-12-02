import type { FileEntry, ZipReader as ArchiveReader } from "@zip.js/zip.js";
import { imageExtensions, maxImageBytes, maxMarkdownBytes } from "./limits.ts";

const maxArchiveBytes = 64 * 1024 * 1024;
const maxEntries = 2500;
const notionId = / [a-f0-9]{32}(?=(?:_all)?\.[^.]+$)/i;

export function readMarkdown(bytes: BufferSource): string {
	try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
	catch { throw new Error("INVALID_UTF8"); }
}

function archivePath(path: string): string | undefined {
	if (/^[\\/]|^[a-z]:|[\u0000-\u001f]/i.test(path)) return;
	const parts: string[] = [];
	for (const part of path.replaceAll("\\", "/").normalize("NFC").split("/")) {
		if (!part || part === ".") continue;
		if (part === "..") {
			if (!parts.length) return;
			parts.pop();
		} else parts.push(part);
	}
	return parts.join("/") || undefined;
}

export function relativeImagePath(page: string, source: string): string | undefined {
	try {
		const path = decodeURIComponent(source.split(/[?#]/, 1)[0]);
		if (!path || /^[\\/]|^[a-z][a-z\d+.-]*:/i.test(path)) return;
		return archivePath(page.slice(0, page.lastIndexOf("/") + 1) + path);
	} catch { return; }
}

export function pageTitle(path: string): string {
	return path.split("/").at(-1)!.replace(notionId, "").replace(/\.md$/i, "");
}

async function extract(entry: FileEntry, maxBytes: number, tooLarge: string): Promise<Blob> {
	if (entry.uncompressedSize > maxBytes) throw new Error(tooLarge);
	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	await entry.getData(new WritableStream<Uint8Array>({
		write(chunk) {
			size += chunk.byteLength;
			if (size > maxBytes) throw new Error(tooLarge);
			chunks.push(Uint8Array.from(chunk));
		},
	}), { checkSignature: true, useWebWorkers: false });
	return new Blob(chunks);
}

export async function openNotionZip(file: Blob) {
	if (file.size > maxArchiveBytes) throw new Error("ARCHIVE_TOO_LARGE");
	const { BlobReader, ZipReader } = await import("@zip.js/zip.js");
	const entries = new Map<string, FileEntry>();
	const readers: ArchiveReader<Blob>[] = [];
	let count = 0;
	let nestedBytes = 0;

	async function index(blob: Blob, prefix = "", nested = false) {
		const reader = new ZipReader(new BlobReader(blob));
		readers.push(reader);
		const archives: [string, FileEntry][] = [];
		let pages = 0;
		for await (const entry of reader.getEntriesGenerator()) {
			if (++count > maxEntries) throw new Error("TOO_MANY_ENTRIES");
			if (entry.directory) continue;
			const path = archivePath(entry.filename);
			if (!path || path.split("/").some((part) => part === "__MACOSX" || part.startsWith("."))) continue;
			const key = prefix + path;
			if (entries.has(key)) throw new Error("DUPLICATE_ENTRY");
			entries.set(key, entry);
			if (/\.md$/i.test(path)) pages++;
			if (/\.zip$/i.test(path)) archives.push([key, entry]);
		}
		// Workspace exports can wrap the Markdown & CSV files in ZIP parts.
		if (!nested && !pages) {
			for (const [path, entry] of archives) {
				const part = await extract(entry, maxArchiveBytes - nestedBytes, "ARCHIVE_TOO_LARGE");
				nestedBytes += part.size;
				await index(part, path + "/", true);
			}
		}
	}

	async function close() { await Promise.all(readers.map((reader) => reader.close())); }

	try {
		await index(file);
		const databaseFolders = new Set([...entries.keys()].filter((path) => /\.csv$/i.test(path))
			.map((path) => path.replace(/(?:_all)?\.csv$/i, "")));
		const pages = [...entries.keys()].filter((path) => {
			if (!/\.md$/i.test(path) || databaseFolders.has(path.slice(0, -3))) return false;
			const parts = path.split("/");
			parts.pop();
			return !parts.some((_, index) => databaseFolders.has(parts.slice(0, index + 1).join("/")));
		}).sort((a, b) => a.localeCompare(b));

		return {
			pages,
			close,
			async markdown(path: string) {
				const blob = await extract(entries.get(path)!, maxMarkdownBytes, "MARKDOWN_TOO_LARGE");
				return readMarkdown(await blob.arrayBuffer());
			},
			async image(path: string) {
				const entry = entries.get(path);
				if (!entry) throw new Error("IMAGE_MISSING");
				const extension = path.split(".").at(-1)?.toLowerCase();
				const mime = extension === "jpeg" ? "image/jpeg" :
					Object.keys(imageExtensions).find((type) => imageExtensions[type] === extension);
				if (!mime) throw new Error("UNSUPPORTED_IMAGE");
				const blob = await extract(entry, maxImageBytes, "IMAGE_TOO_LARGE");
				return new File([blob], path.split("/").at(-1)!, { type: mime });
			},
		};
	} catch (error) {
		await close();
		throw error;
	}
}

export type NotionZip = Awaited<ReturnType<typeof openNotionZip>>;
