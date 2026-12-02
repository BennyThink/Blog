import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { Button } from "@cloudflare/kumo";
import type { MarkdownNode } from "./convert.ts";
import type { ImageResult } from "./images.ts";
import { maxDocxBytes, maxMarkdownBytes } from "./limits.ts";
import { openNotionZip, pageTitle, readMarkdown, type NotionZip } from "./notion-zip.ts";

type PageResult = { path: string; images: ImageResult[]; error?: string; draftId?: string };
const maxPagesPerImport = 50;

const errors: Record<string, [string, string]> = {
	INVALID_UTF8: ["文件需要使用 UTF-8 编码。", "Use UTF-8 encoding."],
	MARKDOWN_TOO_LARGE: ["Markdown 超出 1 MiB。", "Markdown exceeds 1 MiB."],
	ARCHIVE_TOO_LARGE: ["ZIP 超出 64 MiB。", "The ZIP exceeds 64 MiB."],
	TOO_MANY_ENTRIES: ["ZIP 内的文件过多。", "The ZIP contains too many entries."],
	DUPLICATE_ENTRY: ["ZIP 内有重名路径。", "The ZIP contains duplicate paths."],
	NO_PAGES: ["ZIP 内没有可导入的 Markdown 页面。", "The ZIP has no importable Markdown pages."],
	NO_CONTENT: ["没有可导入的正文。", "There is no content to import."],
	EDITOR_CHANGED: ["正文已改变或不可编辑，请重新打开导入入口。", "The body changed or is no longer editable. Reopen the import control."],
	IMAGE_MISSING: ["包内找不到图片", "Image missing from ZIP"],
	UNSUPPORTED_SOURCE: ["无法解析此图片来源", "Image source could not be resolved"],
	UNSUPPORTED_IMAGE: ["图片格式不受支持或文件为空", "Unsupported or empty image"],
	IMAGE_TOO_LARGE: ["图片超出 5 MiB", "Image exceeds 5 MiB"],
	TOO_MANY_IMAGES: ["本次导入已达到 100 张图片的上限", "This import has reached the limit of 100 images"],
	INVALID_URL: ["图片地址无效", "Invalid image URL"],
	BLOCKED_TARGET: ["图片地址或重定向不符合下载规则", "Image URL or redirect is outside the download policy"],
	REDIRECT_LIMIT: ["图片重定向过多或缺少目标", "Too many redirects or missing redirect target"],
	IMAGE_TIMEOUT: ["图片下载超时", "Image download timed out"],
	DOWNLOAD_FAILED: ["无法下载图片", "Could not download the image"],
	UPLOAD_FAILED: ["图片上传失败", "Image upload failed"],
	DOCX_TOO_LARGE: ["Word 文件超出 32 MiB。", "The Word document exceeds 32 MiB."],
	DOCX_INVALID: ["Word 文件损坏或正文无法解析。", "The Word document is damaged or its body cannot be parsed."],
};

export function MarkdownImport({ locale, disabled, onImport, onPasteOpen, onPaste, onCreateDraft }: {
	locale: string;
	disabled: boolean;
	onImport: (blocks: MarkdownNode[]) => boolean;
	onPasteOpen: () => void;
	onPaste: (blocks: MarkdownNode[]) => boolean;
	onCreateDraft: (title: string, blocks: MarkdownNode[]) => Promise<string>;
}) {
	const input = useRef<HTMLInputElement>(null);
	const operation = useRef<AbortController | null>(null);
	const archiveRef = useRef<NotionZip | null>(null);
	const [archive, setArchive] = useState<NotionZip | null>(null);
	const [selected, setSelected] = useState<string[]>([]);
	const [pasteOpen, setPasteOpen] = useState(false);
	const [pasteText, setPasteText] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [results, setResults] = useState<PageResult[]>([]);
	const selectorId = useId();
	const zh = locale.startsWith("zh");
	const label = zh ? "导入 Word、Markdown 或 Notion ZIP" : "Import Word, Markdown, or Notion ZIP";
	const describe = (error: string) => errors[error]?.[zh ? 0 : 1] ?? error;
	const imageLabel = (image: ImageResult) => {
		if (image.alt.trim()) return image.alt;
		if (/^(?:data:image\/|docx-image:)/i.test(image.source)) return zh ? "Word 内嵌图片" : "Embedded Word image";
		return image.source.length > 80 ? `${image.source.slice(0, 77)}…` : image.source || (zh ? "图片" : "Image");
	};

	useEffect(() => () => {
		operation.current?.abort();
		void archiveRef.current?.close();
	}, []);

	function closeArchive() {
		void archiveRef.current?.close();
		archiveRef.current = null;
		setArchive(null);
		setSelected([]);
	}

	async function run(work: (signal: AbortSignal) => Promise<void>) {
		if (disabled || operation.current) return;
		const controller = new AbortController();
		operation.current = controller;
		setBusy(true);
		setError("");
		setResults([]);
		try {
			await work(controller.signal);
		} catch (error) {
			if (!controller.signal.aborted) setError(error instanceof Error ? describe(error.message) :
				(zh ? "导入失败。" : "Import failed."));
		} finally {
			operation.current = null;
			if (!controller.signal.aborted) setBusy(false);
		}
	}

	async function importFile(event: ChangeEvent<HTMLInputElement>) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = "";
		if (!file) return;
		await run(async (signal) => {
			if (/\.docx$/i.test(file.name)) {
				if (file.size > maxDocxBytes) throw new Error("DOCX_TOO_LARGE");
				const { docxToMarkdown } = await import("./docx.ts");
				const converted = await docxToMarkdown(await file.arrayBuffer());
				signal.throwIfAborted();
				const { createImageImporter } = await import("./images.ts");
				const images: ImageResult[] = [];
				const blocks = await createImageImporter(signal)(converted.markdown, zh, undefined, images, converted.images);
				signal.throwIfAborted();
				const error = !blocks.length ? "NO_CONTENT" : onImport(blocks) ? undefined : "EDITOR_CHANGED";
				setResults([{ path: file.name, images, error }]);
				return;
			}
			if (/\.zip$/i.test(file.name)) {
				const opened = await openNotionZip(file);
				if (signal.aborted || !opened.pages.length) {
					await opened.close();
					signal.throwIfAborted();
					throw new Error("NO_PAGES");
				}
				archiveRef.current = opened;
				setArchive(opened);
				setSelected(opened.pages.length === 1 ? opened.pages : []);
				return;
			}
			if (!/\.md$/i.test(file.name)) throw new Error(zh ? "请选择 .docx、.md 或 .zip 文件。" : "Choose a .docx, .md, or .zip file.");
			if (file.size > maxMarkdownBytes) throw new Error("MARKDOWN_TOO_LARGE");
			const markdown = readMarkdown(await file.arrayBuffer());
			const { createImageImporter } = await import("./images.ts");
			const images: ImageResult[] = [];
			const blocks = await createImageImporter(signal)(markdown, zh, undefined, images);
			signal.throwIfAborted();
			const error = !blocks.length ? "NO_CONTENT" : onImport(blocks) ? undefined : "EDITOR_CHANGED";
			setResults([{ path: file.name, images, error }]);
		});
	}

	async function submitPaste() {
		await run(async (signal) => {
			if (new Blob([pasteText]).size > maxMarkdownBytes) throw new Error("MARKDOWN_TOO_LARGE");
			const { createImageImporter } = await import("./images.ts");
			const images: ImageResult[] = [];
			const blocks = await createImageImporter(signal)(pasteText, zh, undefined, images);
			signal.throwIfAborted();
			const error = !blocks.length ? "NO_CONTENT" : onPaste(blocks) ? undefined : "EDITOR_CHANGED";
			setResults([{ path: zh ? "粘贴的 Markdown" : "Pasted Markdown", images, error }]);
			if (error) return;
			setPasteText("");
			setPasteOpen(false);
		});
	}

	async function importPages(createDrafts: boolean) {
		if (!archive) return;
		await run(async (signal) => {
			const { createImageImporter } = await import("./images.ts");
			const convert = createImageImporter(signal, archive);
			const failed: string[] = [];
			for (const path of selected) {
				signal.throwIfAborted();
				const result: PageResult = { path, images: [] };
				try {
					const blocks = await convert(await archive.markdown(path), zh, path, result.images);
					signal.throwIfAborted();
					if (!blocks.length) throw new Error("NO_CONTENT");
					if (createDrafts) result.draftId = await onCreateDraft(pageTitle(path), blocks);
					else if (!onImport(blocks)) throw new Error("EDITOR_CHANGED");
				} catch (error) {
					signal.throwIfAborted();
					result.error = error instanceof Error ? error.message : (zh ? "导入失败" : "Import failed");
					failed.push(path);
				}
				signal.throwIfAborted();
				setResults((previous) => [...previous, result]);
			}
			if (failed.length) setSelected(failed);
			else closeArchive();
		});
	}

	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-2">
			<input ref={input} type="file" accept=".docx,.md,.zip" aria-label={label} hidden onChange={importFile} />
			<Button type="button" size="sm" variant="secondary" disabled={disabled || busy || pasteOpen || !!archive} onClick={() => input.current?.click()}>
				{label}
			</Button>
			<Button type="button" size="sm" variant="secondary" disabled={disabled || busy || pasteOpen || !!archive} onClick={() => { onPasteOpen(); setError(""); setResults([]); setPasteOpen(true); }}>
				{zh ? "粘贴为 Markdown" : "Paste as Markdown"}
			</Button>
			{pasteOpen && <div className="w-full flex flex-col gap-2">
				<label htmlFor={selectorId}>{zh ? "Markdown 内容" : "Markdown content"}</label>
				<textarea id={selectorId} className="w-full min-h-40 border rounded p-2" value={pasteText} disabled={busy} onChange={(event) => setPasteText(event.target.value)} />
				<div className="flex gap-2">
					<Button type="button" size="sm" disabled={disabled || busy} onClick={submitPaste}>{zh ? "插入" : "Insert"}</Button>
					<Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => { setPasteOpen(false); setError(""); setResults([]); }}>{zh ? "取消" : "Cancel"}</Button>
				</div>
			</div>}
			{archive && <fieldset className="w-full grid gap-2" disabled={busy}>
				<legend>{zh ? "选择 Notion 页面" : "Select Notion pages"}</legend>
				<div className="max-h-60 overflow-auto">
					{archive.pages.map((path) => <label key={path} className="flex gap-2 break-all">
						<input type="checkbox" checked={selected.includes(path)} disabled={selected.length >= maxPagesPerImport && !selected.includes(path)}
							onChange={(event) => setSelected(event.target.checked ? [...selected, path] : selected.filter((item) => item !== path))} />
						{path}
					</label>)}
				</div>
				<div className="flex flex-wrap gap-2">
					<Button type="button" size="sm" disabled={disabled || busy || selected.length !== 1} onClick={() => importPages(false)}>{zh ? "导入当前正文" : "Import into this post"}</Button>
					<Button type="button" size="sm" disabled={disabled || busy || !selected.length} onClick={() => importPages(true)}>
						{zh ? `创建草稿（${selected.length}/${maxPagesPerImport}）` : `Create drafts (${selected.length}/${maxPagesPerImport})`}
					</Button>
					<Button type="button" size="sm" variant="secondary" disabled={busy} onClick={closeArchive}>{zh ? "关闭" : "Close"}</Button>
				</div>
			</fieldset>}
			{busy && <span role="status">{zh ? "正在导入…" : "Importing…"}</span>}
			{error && <span role="alert" className="text-sm text-kumo-danger">{error}</span>}
			{!!results.length && <ul aria-live="polite" className="w-full text-sm grid gap-2 break-all">
				{results.map(({ path, images, error, draftId }) => <li key={path}>
					{path} · {error ? <span className="text-kumo-danger">{describe(error)}</span> : draftId
						? <a className="underline" href={`/_emdash/admin/content/posts/${encodeURIComponent(draftId)}`}>{zh ? "已创建草稿" : "Draft created"}</a>
						: (zh ? "已导入正文" : "Imported into the body")}
					{!!images.length && <ul className="ml-4 list-disc">{images.map((image, index) => <li key={index}
						title={/^(?:data:image\/|docx-image:)/i.test(image.source) ? undefined : image.source}>
						{imageLabel(image)} · {image.error ? describe(image.error) : image.reused
							? (zh ? "已复用媒体项" : "Reused media item") : (zh ? "已存入媒体库" : "Saved to Media Library")}
					</li>)}</ul>}
				</li>)}
			</ul>}
		</div>
	);
}
