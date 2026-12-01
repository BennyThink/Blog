const editorBinding = `const rendersWidget = React$1.useCallback((field) => resolvePluginFieldWidget(field.widget, pluginAdmins, manifest) !== null, [manifest, pluginAdmins]);`;

const bodyRenderer = `return room ? /* @__PURE__ */ jsx(RoomFieldRenderer, {`;
const bodyRendererEnd = `...fieldProps
															}, fieldKey);`;

// EmDash 1.6 has no extension slot beside the body editor. Use its existing
// editor instance so the import participates in undo, autosave, and co-editing.
export const adminMarkdownImport = {
	name: "dmesg-admin-markdown-import",
	enforce: "pre",
	transform(code, id) {
		if (!/\/@emdash-cms\/admin\/dist\/App-[\w-]+\.js$/.test(id)) return;
		const edits = [
			[editorBinding, `${editorBinding}
	const MarkdownImport = pluginAdmins["markdown-import"]?.MarkdownImport;
	const appendMarkdown = (blocks) => {
		const editor = portableTextEditor;
		if (!editor || editor.isDestroyed || !editor.isEditable) return false;
		const { state } = editor;
		const { doc, schema } = state;
		const nodes = blocks.map((block) => schema.nodeFromJSON(block));
		for (const node of nodes) node.check();
		// Validate with the host serializer before changing the document.
		prosemirrorToPortableText({ type: "doc", content: nodes.map((node) => node.toJSON()) });
		const empty = doc.childCount === 1 && isEmptyParagraph(doc.firstChild) && !doc.firstChild.attrs[PORTABLE_TEXT_KEY_ATTR];
		const from = empty ? 0 : withoutTrailingEmptyParagraph(doc).content.size;
		const tr = state.tr.replaceWith(from, doc.content.size, nodes);
		tr.setSelection(Selection.near(tr.doc.resolve(from), 1));
		editor.view.dispatch(closeHistoryGroup(state, tr.scrollIntoView()));
		editor.view.dispatch(closeHistoryGroup(editor.state, editor.state.tr));
		editor.view.focus();
		return true;
	};`],
			[bodyRenderer, bodyRenderer.replace("return room", "const renderedField = room")],
			[bodyRendererEnd, `${bodyRendererEnd}
															if (collection !== "posts" || !isDocumentBody || !MarkdownImport || rendersWidget(field)) return renderedField;
															const showImport = !readOnly && !isViewing && manifest?.plugins?.["markdown-import"]?.enabled;
															return jsxs(Fragment, { children: [showImport && jsx(MarkdownImport, {
																locale: uiLocale,
																disabled: !portableTextEditor,
																onImport: appendMarkdown
															}), renderedField] }, fieldKey);`],
		];
		for (const [before, after] of edits) {
			if (code.split(before).length !== 2) this.error("The EmDash body editor changed. Review the Markdown import integration.");
			code = code.replace(before, () => after);
		}
		return { code, map: null };
	},
};
