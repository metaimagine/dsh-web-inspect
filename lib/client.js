/**
 * dsh-web-inspect — browser half (no-build Cordis client plugin).
 *
 * What it does
 * ------------
 * 1. Overrides the builtin `.html/.htm` document-preview renderer with an
 *    `extension`-priority implementation. The builtin iframes are opaque-origin
 *    (`sandbox=""` / `sandbox="allow-scripts"`), so their `contentDocument` is
 *    null and nothing outside can inspect them. Our replacement renders the
 *    same file bytes with `srcdoc` into an iframe sandboxed as
 *    `sandbox="allow-scripts"` (opaque origin: previewed pages cannot reach the
 *    app, its credentials or its APIs).
 * 2. Adds the 「检查元素」 toggle to `sidebar.right.tab.document.actions`
 *    (session-scoped list slot, owner prop `absolutePath`).
 * 3. The inspector runtime is injected into the document itself (first inline
 *    script of the srcdoc). It owns the overlay and the DOM reads, and reports
 *    selections to the parent only through `postMessage`. The parent never
 *    touches `contentDocument`; unlike the builtin renderer, the page's own
 *    scripts still run while staying origin-isolated.
 * 4. The context enters the composer as ONE atomic reference chip (the label is
 *    the tag name, e.g. `<div>`). The chip renders through the host's own
 *    ReferenceChip node; the full Markdown rides inside the chip's `ref` and is
 *    expanded by our registered `inputTriggers` codec at send time, so the
 *    composer never shows the multi-line block. Clicking the chip opens a
 *    popover with the full context. Fallbacks: official quote chip
 *    (`inputActions.insertQuote`) → plain text (`inputActions.insertText`) →
 *    host draft initialization. It never calls `submit()`, so nothing is sent.
 * 5. The sent user bubble also folds the block: the wire text carries
 *    machine-readable sentinels around the full Markdown, and a UserText rule
 *    renders it as the same kind of chip (click to expand). Legacy plain
 *    Markdown messages fold too; the model still receives the full context.
 *
 * Loaded by the web shell as `window.__ModuleLoader__.load({ id, factory })`,
 * exactly like the published plugins: no bundler, no JSX, plain ESM.
 */
window.__ModuleLoader__.load({
	id: "dsh-web-inspect",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		let react = require("react");
		let jsxRuntime = require("react/jsx-runtime");
		let jsx = jsxRuntime.jsx;
		let jsxs = jsxRuntime.jsxs;

		//#region constants + parent-document styles
		/** Locale namespace owned by this plugin. */
		const NS = "dsh-web-inspect";
		/** Document-preview renderer identity shared by metadata and the keyed body. */
		const RENDERER_ID = "dsh-web-inspect/html";
		/** Sandboxed iframe: scripts run, the document keeps an opaque origin (cannot reach the app). */
		const FRAME_SANDBOX = "allow-scripts";
		/** File address prefix emitted by the sidebar document preview. */
		const FILE_ADDRESS_PREFIX = "dsh-resource://file/session/";
		/** Input-trigger source name owning our inline reference chips. */
		const TRIGGER_SOURCE = "inspect";
		/** Trigger character the source registers under (chips are inserted directly, not typed). */
		const TRIGGER_CHAR = "@";
		/** Prefix of the self-contained reference payload stored inside a chip. */
		const CHIP_REF_PREFIX = "dsh-web-inspect:v1:";
		/** Reference prefix written by the pre-rename versions; decoded for existing drafts. */
		const CHIP_REF_PREFIX_LEGACY = "dsh-inspect:v1:";
		/** Reference prefix written by the intermediate (element) release. */
		const CHIP_REF_PREFIX_LEGACY_ELEMENT = "dsh-element-inspect:v1:";
		/** Maximum chip label length (e.g. `<a.btn>`). */
		const CHIP_LABEL_MAX = 24;
		/** UserText rule identity: folds sent context blocks in the user bubble. */
		const USER_TEXT_RULE_ID = "dsh-web-inspect";
		/**
		 * Machine-readable boundaries written around the full context at send time.
		 * The opening sentinel sits on its own line directly after the human-readable
		 * `> Selected element: …` quote line (so chat titles stay readable), the closing
		 * one last.
		 */
		const WIRE_OPEN = "<!--dsh-web-inspect:v1-->";
		const WIRE_CLOSE = "<!--/dsh-web-inspect-->";
		/** Sentinels written by the pre-rename versions; old messages keep folding. */
		const WIRE_OPEN_LEGACY = "<!--dsh-inspect:v1-->";
		const WIRE_CLOSE_LEGACY = "<!--/dsh-inspect-->";
		/** Sentinels written by the intermediate (element) release. */
		const WIRE_OPEN_LEGACY_ELEMENT = "<!--dsh-element-inspect:v1-->";
		const WIRE_CLOSE_LEGACY_ELEMENT = "<!--/dsh-element-inspect-->";
		/** postMessage source tag shared by the parent and the injected runtime. */
		const MESSAGE_SOURCE = "dsh-web-inspect";
		/**
		 * First line of a context block: a blockquote so chat titles and previews stay
		 * human-readable. `Element:` is the current (short) prefix — it keeps more of
		 * the conversation title for the user's own words. `Selected element:` (0.2.x)
		 * and the Chinese `选中元素：` (0.2.0 and earlier) are legacy forms; messages
		 * already sent with them must keep folding, so all three are recognised.
		 */
		const CONTEXT_PREFIX = "> Element: ";
		const CONTEXT_START = /^ {0,3}> (?:Element(?:\s+#\d+)?:|Selected element:|选中元素：)/u;
		const CONTEXT_START_GLOBAL = /^ {0,3}> (?:Element(?:\s+#\d+)?:|Selected element:|选中元素：)/gmu;
		/**
		 * Closing hint line. Only written on the plain-text fallback paths (where the
		 * user actually sees the block in the composer); the chip path omits it so
		 * the model does not receive a placeholder per element. Legacy footers stay
		 * recognised for sentinel-free messages sent by older versions.
		 */
		const CONTEXT_FOOTER = "(Add what you want changed about this element here)";
		const CONTEXT_FOOTERS = [
			CONTEXT_FOOTER,
			"（在这里补充你要对这块 HTML 做的修改）"
		];
		/** Global shortcut that toggles inspect mode (matched on `event.code`, layout independent). */
		const SHORTCUT_LABEL = "Alt+Shift+C";
		function isToggleShortcut(event) {
			return event.altKey === true && event.shiftKey === true && event.metaKey !== true && event.ctrlKey !== true && event.code === "KeyC";
		}
		/** Same-element re-insert window (double clicks, accidental repeats). */
		const DUPLICATE_WINDOW_MS = 1500;
		/** How long a success notice stays in the floating pill. */
		const NOTICE_MS = 2600;
		/** Theme-aware host tokens (DSH alias variables) with neutral fallbacks. */
		const ACCENT = "var(--dsw-alias-state-business-primary,#2563eb)";
		const ACCENT_SOFT = "var(--dsw-alias-state-business-tertiary,rgba(37,99,235,.12))";
		const DANGER = "var(--dsw-alias-state-error-primary,#dc2626)";
		const BORDER = "var(--dsw-alias-border-l2,rgba(127,127,127,.35))";
		const LABEL_PRIMARY = "var(--dsw-alias-label-primary,#111827)";
		const LABEL_SECONDARY = "var(--dsw-alias-label-secondary,#6b7280)";
		const LAYER_1 = "var(--dsw-alias-bg-layer-1,#ffffff)";
		const LAYER_2 = "var(--dsw-alias-bg-layer-2,#f4f4f5)";
		const LAYER_3 = "var(--dsw-alias-bg-layer-3,#e4e4e7)";
		const BASE = "var(--dsw-alias-bg-base,#fafafa)";
		/** `<>` glyph shared by composer chips and sent-bubble chips (one visual language). */
		const CODE_GLYPH_SVG = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'><path d='M6.2 4 2.4 8l3.8 4M9.8 4l3.8 4-3.8 4'/></svg>";
		const CODE_GLYPH_URL = "url(\"data:image/svg+xml," + encodeURIComponent(CODE_GLYPH_SVG) + "\")";
		/** Composer chips created by this plugin: the host ReferenceChip whose title is `<…>`. */
		const COMPOSER_CHIP = "[data-composer-input] span[title^=\"<\"][title$=\">\"]";
		/** Parent-realm CSS (composer-independent; only our own class names). */
		const CSS = `
.__dsh_web_inspect_toggle{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:26px;height:24px;padding:0 5px;border:1px solid transparent;border-radius:6px;background:transparent;color:${LABEL_SECONDARY};font:var(--dsw-font-xs-13,12px/16px system-ui);cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s,color .12s,box-shadow .12s}
.__dsh_web_inspect_toggle:hover{background:${LAYER_2};color:${LABEL_PRIMARY}}
.__dsh_web_inspect_toggle:focus-visible{outline:2px solid ${ACCENT};outline-offset:1px}
.__dsh_web_inspect_toggle[data-on="true"]{background:${ACCENT};border-color:${ACCENT};color:#fff;box-shadow:0 1px 4px color-mix(in srgb,${ACCENT} 36%,transparent)}
.__dsh_web_inspect_toggle[data-on="true"]:hover{filter:brightness(1.06);color:#fff}
.__dsh_web_inspect_toggle svg{width:15px;height:15px;flex:none}
.__dsh_web_inspect_toggle_badge{display:inline-flex;align-items:center;justify-content:center;min-width:15px;height:15px;padding:0 4px;border-radius:999px;background:${ACCENT};color:#fff;font:600 10px/1 system-ui,-apple-system,sans-serif}
.__dsh_web_inspect_toggle[data-on="true"] .__dsh_web_inspect_toggle_badge{background:rgba(255,255,255,.24);color:#fff}
.__dsh_web_inspect_frame_wrap{position:relative;display:flex;flex-direction:column;flex:1 1 auto;width:100%;height:100%;min-height:0;min-width:0;background:${BASE}}
.__dsh_web_inspect_frame{flex:1 1 auto;width:100%;min-height:0;border:0;display:block;background:#fff}
.__dsh_web_inspect_frame_wrap[data-inspecting="true"] .__dsh_web_inspect_frame{box-shadow:inset 0 0 0 2px ${ACCENT}}
/* Floating status & comment-action pill: overlays the preview, zero layout shift. */
.__dsh_web_inspect_pill{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:5;max-width:calc(100% - 28px);display:flex;align-items:center;gap:8px;padding:6px 14px;border:1px solid ${BORDER};border-radius:999px;background:${LAYER_1};color:${LABEL_PRIMARY};font:12px/16px system-ui,-apple-system,sans-serif;box-shadow:0 8px 28px rgba(15,23,42,.14),0 1px 3px rgba(15,23,42,.08);pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);animation:__dsh_web_inspect_pill_in .16s ease-out}
.__dsh_web_inspect_pill[data-interactive="true"]{pointer-events:auto;padding:4px 6px 4px 12px}
.__dsh_web_inspect_pill::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:${ACCENT}}
.__dsh_web_inspect_pill[data-tone="ok"]::before{background:#10b981}
.__dsh_web_inspect_pill[data-tone="pins"]::before{background:${ACCENT}}
.__dsh_web_inspect_pill[data-tone="error"]{border-color:${DANGER};color:${DANGER}}
.__dsh_web_inspect_pill[data-tone="error"]::before{background:${DANGER}}
.__dsh_web_inspect_pill>span{overflow:hidden;text-overflow:ellipsis}
.__dsh_web_inspect_pill_actions{display:inline-flex;align-items:center;gap:4px;flex:none}
.__dsh_web_inspect_pill_btn{height:24px;padding:0 10px;border:0;border-radius:999px;background:transparent;color:${LABEL_SECONDARY};font:500 12px/1 system-ui,-apple-system,sans-serif;cursor:pointer;white-space:nowrap;transition:background .12s,color .12s}
.__dsh_web_inspect_pill_btn:hover{background:${LAYER_2};color:${LABEL_PRIMARY}}
.__dsh_web_inspect_pill_btn[data-primary="true"]{background:${ACCENT};color:#fff;font-weight:500}
.__dsh_web_inspect_pill_btn[data-primary="true"]:hover{filter:brightness(1.06)}
@keyframes __dsh_web_inspect_pill_in{from{opacity:0;transform:translate(-50%,4px)}to{opacity:1;transform:translate(-50%,0)}}
/* Folded context chip rendered inside a sent user message bubble. */
.__dsh_web_inspect_bchip{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;margin:0 1px;border:1px solid color-mix(in srgb,${ACCENT} 45%,transparent);border-radius:6px;background:color-mix(in srgb,${ACCENT} 8%,${LAYER_1});color:${LABEL_PRIMARY};font:inherit;line-height:1;cursor:pointer;vertical-align:baseline;white-space:nowrap}
.__dsh_web_inspect_bchip:hover{background:color-mix(in srgb,${ACCENT} 16%,${LAYER_1})}
.__dsh_web_inspect_bchip:focus-visible{outline:2px solid ${ACCENT};outline-offset:1px}
.__dsh_web_inspect_bchip svg{width:12px;height:12px;flex:none;color:${ACCENT}}
/* Composer chips created by this plugin: same <> glyph as the sent bubble, not the generic file icon. */
${COMPOSER_CHIP}{border:1px solid color-mix(in srgb,${ACCENT} 40%,transparent);background:color-mix(in srgb,${ACCENT} 8%,transparent)}
${COMPOSER_CHIP}>svg,${COMPOSER_CHIP}>:first-child:has(svg){display:none}
${COMPOSER_CHIP}::before{content:"";display:inline-block;flex:none;width:12px;height:12px;margin-right:3px;vertical-align:-1px;background-color:${ACCENT};-webkit-mask:${CODE_GLYPH_URL} center/contain no-repeat;mask:${CODE_GLYPH_URL} center/contain no-repeat}
.__dsh_web_inspect_pop{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.45)}
.__dsh_web_inspect_pop_panel{display:flex;flex-direction:column;min-width:min(460px,calc(100vw - 48px));max-width:min(820px,calc(100vw - 48px));max-height:min(72vh,660px);border:1px solid ${BORDER};border-radius:10px;background:${LAYER_1};color:${LABEL_PRIMARY};box-shadow:0 24px 64px rgba(0,0,0,.35);overflow:hidden}
.__dsh_web_inspect_pop_head{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px 4px;background:${LAYER_1};color:${LABEL_PRIMARY};font:600 13px/18px system-ui,-apple-system,sans-serif}
.__dsh_web_inspect_pop_head code{font:12px/16px ui-monospace,SFMono-Regular,Menlo,monospace;color:${ACCENT};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.__dsh_web_inspect_pop_actions{margin-left:auto;display:flex;gap:6px;flex:none}
.__dsh_web_inspect_pop_btn{height:24px;padding:0 8px;border:1px solid ${BORDER};border-radius:6px;background:${LAYER_2};color:${LABEL_PRIMARY};cursor:pointer;font:12px/16px system-ui,-apple-system,sans-serif;flex:none}
.__dsh_web_inspect_pop_btn:hover{background:${LAYER_3}}
.__dsh_web_inspect_pop_btn:focus-visible{outline:2px solid ${ACCENT};outline-offset:1px}
.__dsh_web_inspect_pop_btn[data-done="true"]{color:${ACCENT};border-color:${ACCENT}}
.__dsh_web_inspect_pop_hint{flex:none;padding:0 12px 10px;border-bottom:1px solid ${BORDER};color:${LABEL_SECONDARY};font:12px/16px system-ui,-apple-system,sans-serif}
.__dsh_web_inspect_pop_note{flex:none;display:flex;align-items:flex-start;gap:8px;padding:10px 14px;border-bottom:1px solid ${BORDER};border-left:3px solid ${ACCENT};background:color-mix(in srgb,${ACCENT} 7%,${LAYER_2});color:${LABEL_PRIMARY};font:13px/1.5 system-ui,-apple-system,sans-serif;white-space:pre-wrap;word-break:break-word}
.__dsh_web_inspect_pop_note_tag{flex:none;padding:1px 7px;border-radius:999px;background:color-mix(in srgb,${ACCENT} 14%,transparent);color:${ACCENT};font:600 11px/16px system-ui,-apple-system,sans-serif;margin-top:1px}
.__dsh_web_inspect_pop_body{margin:0;padding:12px 14px;overflow:auto;white-space:pre-wrap;word-break:break-word;font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;background:${BASE};color:${LABEL_PRIMARY};-webkit-user-select:text;user-select:text}
`;
		/** Inject (or refresh) one stylesheet tag in the parent document. */
		function injectParentStyles() {
			const tagId = "dsh-web-inspect/styles";
			if (typeof document === "undefined") return;
			const existing = document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]");
			if (existing !== null) {
				existing.textContent = CSS;
				return;
			}
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-web-inspect";
			tag.dataset.pluginCss = tagId;
			tag.textContent = CSS;
			document.head.appendChild(tag);
		}
		injectParentStyles();
		//#endregion

		//#region locales
		const zh = {
			toggle: "检查元素",
			toggleOn: "退出检查",
			toggleTitle: "检查元素 / 写批注（" + SHORTCUT_LABEL + "）",
			toggleOnTitle: "退出检查（Esc 或 " + SHORTCUT_LABEL + "）",
			title: "HTML",
			frame: "HTML 文档预览（检查器）",
			hint: "点击元素写批注，自动插入输入框 · ↑↓ 切层级 · Esc 退出",
			inserted: "已插入输入框（未发送）",
			insertFailed: "插入失败：已复制到剪贴板",
			noSession: "找不到会话，已复制到剪贴板",
			escape: "Esc 退出",
			selected: "已选中",
			chipInserted: "已添加「{tag}」到输入框（未发送）",
			chipUpdated: "已更新「{tag}」批注",
			chipInsertedKeep: "已添加「{tag}」· 继续点击批注下一处",
			duplicate: "「{tag}」刚刚已插入过",
			pinCountPending: "已批注 {n} 处",
			pinCountDone: "已批注 {n} 处",
			clearNotes: "清空",
			notePlaceholder: "写下批注…",
			noteSave: "添加批注",
			noteUpdate: "保存",
			noteInsert: "直接插入",
			noteCancel: "取消",
			noteDelete: "删除",
			noteEmpty: "点击写批注",
			popoverTitle: "元素上下文",
			popoverClose: "关闭",
			popoverHint: "发送后模型会收到以下完整内容",
			popoverHintSent: "模型已收到以下完整内容",
			popoverNoteLabel: "批注",
			copySelector: "复制选择器",
			copyAll: "复制全部",
			copied: "已复制",
			runtimeBlocked: "该页面的 CSP 或脚本策略阻止了检查脚本，无法检查此页面"
		};
		const en = {
			toggle: "Inspect element",
			toggleOn: "Stop inspecting",
			toggleTitle: "Inspect & comment (" + SHORTCUT_LABEL + ")",
			toggleOnTitle: "Stop inspecting (Esc or " + SHORTCUT_LABEL + ")",
			title: "HTML",
			frame: "HTML preview (inspector)",
			hint: "Click element to comment & insert · ↑↓ parent/child · Esc exit",
			inserted: "Inserted into the input (not sent)",
			insertFailed: "Insert failed: copied to clipboard",
			noSession: "No session found: copied to clipboard",
			escape: "Esc to exit",
			selected: "Selected",
			chipInserted: "Added「{tag}」to input (not sent)",
			chipUpdated: "Updated「{tag}」comment",
			chipInsertedKeep: "Added「{tag}」· click another element to comment more",
			duplicate: "「{tag}」was just inserted",
			pinCountPending: "{n} comment(s)",
			pinCountDone: "{n} comment(s)",
			clearNotes: "Clear",
			notePlaceholder: "Leave a comment",
			noteSave: "Add Comment",
			noteUpdate: "Save",
			noteInsert: "Insert",
			noteCancel: "Cancel",
			noteDelete: "Delete",
			noteEmpty: "Click to comment",
			popoverTitle: "Element context",
			popoverClose: "Close",
			popoverHint: "The model receives the full content below after sending",
			popoverHintSent: "The model received the full content below",
			popoverNoteLabel: "Comment",
			copySelector: "Copy selector",
			copyAll: "Copy all",
			copied: "Copied",
			runtimeBlocked: "This page's CSP or script policy blocked the inspector script"
		};
		//#endregion

		//#region shared toggle & pin-count store (module scope: header button + every body share it)
		const toggleListeners = new Set();
		let inspectEnabled = false;
		let activePinCount = 0;
		const inspectStore = {
			get() {
				return inspectEnabled;
			},
			getPinCount() {
				return activePinCount;
			},
			set(value) {
				const next = value === true;
				if (inspectEnabled === next) return;
				inspectEnabled = next;
				notifyStore();
			},
			setPinCount(count) {
				const next = typeof count === "number" && count > 0 ? Math.floor(count) : 0;
				if (activePinCount === next) return;
				activePinCount = next;
				notifyStore();
			},
			subscribe(listener) {
				toggleListeners.add(listener);
				return () => {
					toggleListeners.delete(listener);
				};
			}
		};
		function notifyStore() {
			for (const listener of [...toggleListeners]) {
				try {
					listener();
				} catch (error) {
					console.error("[dsh-web-inspect] listener failed", error);
				}
			}
		}
		/** Subscribe one component to the shared inspect-mode flag. */
		function useInspectEnabled() {
			const [value, setValue] = react.useState(inspectStore.get());
			react.useEffect(() => inspectStore.subscribe(() => setValue(inspectStore.get())), []);
			return value;
		}
		/** Subscribe one component to the active document's sticky-note count. */
		function usePinCount() {
			const [value, setValue] = react.useState(inspectStore.getPinCount());
			react.useEffect(() => inspectStore.subscribe(() => setValue(inspectStore.getPinCount())), []);
			return value;
		}
		//#endregion

		//#region engine: element → context
		/**
		 * Build the Markdown context block inserted into the composer. The payload
		 * is produced inside the sandboxed preview iframe (opaque origin), so the
		 * parent only formats and inserts it.
		 *
		 * The block is always English: the agent reading it is not the human who
		 * selected the element, and a mixed-language prompt costs tokens without
		 * adding meaning. Element text and user comments stay verbatim.
		 * @param info - describe payload received over postMessage, plus optional
		 * `pinIndex`, `comment`, and provenance fields (`source`/`url`).
		 * @param options - `{ footer: true }` appends the closing hint line (plain
		 * text fallbacks only; the chip path leaves it out).
		 * @returns Markdown context block.
		 */
		function formatContextMarkdown(info, options) {
			if (info === null || info === undefined) return "";
			const lines = [];
			const pinPrefix = typeof info.pinIndex === "number" && info.pinIndex > 0 ? "> Element #" + info.pinIndex + ": " : CONTEXT_PREFIX;
			lines.push(pinPrefix + info.selector + " (" + info.signature + ", " + info.width + "×" + info.height + ")");
			const comment = typeof info.comment === "string" ? info.comment.trim() : "";
			if (comment !== "") {
				const commentLines = comment.split(/\r?\n/u);
				lines.push("");
				lines.push("- Comment: " + commentLines[0]);
				for (let index = 1; index < commentLines.length; index += 1) lines.push("  " + commentLines[index]);
			}
			lines.push("");
			lines.push("```html");
			lines.push(info.html === "" ? "<!-- element has no content -->" : info.html);
			lines.push("```");
			lines.push("");
			if (info.text !== "") lines.push("- Text: 「" + info.text + "」");
			const styleEntries = [...info.styles, ...info.spacing];
			if (styleEntries.length > 0) lines.push("- Styles: " + styleEntries.join("; "));
			if (info.clues.length > 0) lines.push("- Clues: " + info.clues.map((clue) => "`" + clue + "`").join(" · "));
			if (info.positionedAncestor !== null && info.positionedAncestor !== undefined) lines.push("- Positioned ancestor: `" + info.positionedAncestor.selector + "` (position: " + info.positionedAncestor.position + ")");
			// Provenance: without it the agent cannot tell which page the HTML came
			// from, so this is the one line the format always tries to emit.
			if (typeof info.source === "string" && info.source !== "") lines.push("- Source: " + info.source);
			if (typeof info.url === "string" && info.url !== "") lines.push("- URL: " + info.url);
			if (options !== undefined && options !== null && options.footer === true) {
				lines.push("");
				lines.push(CONTEXT_FOOTER);
			}
			while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
			return lines.join("\n");
		}
		/**
		 * CSS selector named on the first line of a context block (any version).
		 * The selector may itself contain parentheses (`:nth-of-type(2)`), so the
		 * signature group is anchored to the end of the line.
		 * @param markdown - context block.
		 * @returns selector, or "" when the line is not recognised.
		 */
		function selectorFromMarkdown(markdown) {
			if (typeof markdown !== "string") return "";
			const newline = markdown.indexOf("\n");
			const first = newline === -1 ? markdown : markdown.slice(0, newline);
			const match =
				/^ {0,3}> (?:Element(?:\s+#\d+)?:|Selected element:)\s*`?(.+?)`?\s+\(([^()]+),\s*\d+×\d+\)\s*$/u.exec(first) ??
				/^ {0,3}> 选中元素：\s*`?(.+?)`?\s*（([^（）]+)[，,]\s*\d+×\d+）\s*$/u.exec(first);
			return match === null ? "" : match[1].trim();
		}
		/**
		 * Extract the sticky-note comment written by the user, if present.
		 * @param markdown - context block.
		 * @returns trimmed comment text or "".
		 */
		function commentFromMarkdown(markdown) {
			if (typeof markdown !== "string") return "";
			const lines = markdown.split(/\r?\n/u);
			for (let index = 0; index < lines.length; index += 1) {
				if (!lines[index].startsWith("- Comment: ")) continue;
				const parts = [lines[index].slice("- Comment: ".length)];
				while (index + 1 < lines.length && lines[index + 1].startsWith("  ")) {
					index += 1;
					parts.push(lines[index].slice(2));
				}
				return parts.join("\n").trim();
			}
			return "";
		}

		/**
		 * Self-contained inspector runtime embedded into the preview document.
		 * It runs inside the sandboxed (opaque-origin) iframe: it owns the hover
		 * overlay and tooltip, reads the DOM itself, computes the whole element
		 * context and talks to the parent only through postMessage. The parent
		 * never touches `contentDocument`. Serialized with Function#toString(),
		 * so it must not reference anything from this factory scope.
		 *
		 * Messages in : enable · disable · key{key,shiftKey} · flash{selector} ·
		 *               unflash · restoreScroll{x,y}
		 * Messages out: ready · select{…,keep} · exit · error · scroll{x,y}
		 */
		function inspectRuntime() {
			var SOURCE = "dsh-web-inspect";
			var win = window;
			var doc = document;
			if (win.__dsh_web_inspect_runtime__ === true) return;
			win.__dsh_web_inspect_runtime__ = true;
			var STYLE_WHITELIST = ["display", "position", "color", "background-color", "font-size", "font-weight", "z-index", "overflow", "overflow-x", "overflow-y", "border-radius", "opacity", "transform", "flex-direction", "justify-content", "align-items", "gap", "float"];
			var MAX_HTML_LINES = 40;
			var MAX_HTML_CHARS = 4000;
			var TEXT_LIMIT = 80;
			var ACTIVE_CLASS = "__dsh_web_inspect_on";
			var labels = {
				notePlaceholder: "写下批注…",
				noteSave: "添加批注",
				noteUpdate: "保存",
				noteInsert: "直接插入",
				noteCancel: "取消",
				noteDelete: "删除",
				noteEmpty: "点击写批注"
			};
			var OVERLAY_CSS = `
.__dsh_web_inspect_mg,.__dsh_web_inspect_pd,.__dsh_web_inspect_hl,.__dsh_web_inspect_flash{position:fixed;left:0;top:0;width:0;height:0;margin:0;padding:0;pointer-events:none;box-sizing:border-box;display:none;z-index:2147483644}
.__dsh_web_inspect_mg{border-style:solid;border-width:0;border-color:rgba(246,178,107,.35);background:transparent}
.__dsh_web_inspect_pd{border-style:solid;border-width:0;border-color:rgba(147,196,125,.36);background:transparent}
.__dsh_web_inspect_hl{z-index:2147483645;border:1.5px solid #3b82f6;background:rgba(59,130,246,.12);border-radius:3px;box-shadow:0 0 0 1px rgba(255,255,255,.85)}
.__dsh_web_inspect_hl[data-pinned="true"],.__dsh_web_inspect_flash{border:1.5px solid #3b82f6;background:rgba(59,130,246,.16);box-shadow:0 0 0 1px rgba(255,255,255,.85)}
.__dsh_web_inspect_flash{z-index:2147483645;border-radius:3px;transition:opacity .25s ease-out}
.__dsh_web_inspect_tip{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;display:none;max-width:min(360px,calc(100vw - 8px));margin:0;padding:3px 7px;border-radius:5px;background:#0f172a;color:#e2e8f0;font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 4px 12px rgba(15,23,42,.28);text-align:left;letter-spacing:0}
.__dsh_web_inspect_tip [data-k="tag"]{color:#f0abfc}
.__dsh_web_inspect_tip [data-k="id"]{color:#fdba74}
.__dsh_web_inspect_tip [data-k="cls"]{color:#93c5fd}
.__dsh_web_inspect_tip [data-k="size"]{color:#94a3b8}
.__dsh_web_inspect_tip [data-k="nav"]{color:#fde68a}
/* Clean modern comment pins layer (stays visible even after exiting inspect hover mode). */
.__dsh_web_inspect_pins{position:fixed;inset:0;z-index:2147483646;pointer-events:none;margin:0;padding:0;border:0}
.__dsh_web_inspect_pin{position:fixed;left:0;top:0;display:inline-flex;align-items:flex-end;gap:6px;transform:translate(-3px,-100%);pointer-events:auto;margin:0;padding:0;border:0;background:transparent;font:12px/1.35 system-ui,-apple-system,sans-serif;text-align:left;letter-spacing:0;z-index:1;transition:transform .14s ease}
.__dsh_web_inspect_pin[data-flip="left"]{flex-direction:row-reverse;transform:translate(calc(-100% + 3px),-100%)}
.__dsh_web_inspect_pin:hover,.__dsh_web_inspect_pin[data-active="true"]{z-index:10;transform:translate(-3px,-100%) scale(1.04)}
.__dsh_web_inspect_pin[data-flip="left"]:hover,.__dsh_web_inspect_pin[data-flip="left"][data-active="true"]{transform:translate(calc(-100% + 3px),-100%) scale(1.04)}
.__dsh_web_inspect_pin_dot{flex:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50% 50% 50% 3px;background:#3b82f6;color:#fff;border:2px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,.22);font:600 11px/1 system-ui,-apple-system,sans-serif;box-sizing:border-box;transition:background .12s,box-shadow .12s}
.__dsh_web_inspect_pin[data-flip="left"] .__dsh_web_inspect_pin_dot{border-radius:50% 50% 3px 50%}
.__dsh_web_inspect_pin[data-inserted="true"] .__dsh_web_inspect_pin_dot{background:#3b82f6}
.__dsh_web_inspect_pin[data-active="true"] .__dsh_web_inspect_pin_dot{background:#2563eb;box-shadow:0 0 0 4px rgba(59,130,246,.28),0 4px 12px rgba(15,23,42,.24)}
.__dsh_web_inspect_pin_note{max-width:200px;padding:5px 10px;border-radius:10px 10px 10px 3px;background:#fff;border:1px solid rgba(15,23,42,.09);color:#0f172a;box-shadow:0 4px 16px rgba(15,23,42,.12),0 1px 2px rgba(15,23,42,.06);font:400 12px/1.35 system-ui,-apple-system,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-sizing:border-box;transition:max-width .12s,border-color .12s}
.__dsh_web_inspect_pin[data-flip="left"] .__dsh_web_inspect_pin_note{border-radius:10px 10px 3px 10px}
.__dsh_web_inspect_pin[data-inserted="true"] .__dsh_web_inspect_pin_note{background:#fff;color:#0f172a;border-color:rgba(15,23,42,.09)}
.__dsh_web_inspect_pin:hover .__dsh_web_inspect_pin_note{max-width:260px;white-space:normal;word-break:break-word;border-color:rgba(59,130,246,.32)}
/* Minimal modern white comment composer card. */
.__dsh_web_inspect_note{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:auto;width:320px;max-width:calc(100vw - 16px);padding:12px 12px 10px;border-radius:14px;background:#fff;border:1px solid rgba(15,23,42,.08);box-shadow:0 16px 44px rgba(15,23,42,.18),0 2px 6px rgba(15,23,42,.06);color:#0f172a;font:13px/1.45 system-ui,-apple-system,sans-serif;text-align:left;letter-spacing:0;overflow:hidden;box-sizing:border-box;animation:__dsh_web_inspect_note_in .14s cubic-bezier(.16,1,.3,1)}
.__dsh_web_inspect_note *{box-sizing:border-box;letter-spacing:0}
.__dsh_web_inspect_note_head{display:flex;align-items:center;gap:6px;padding:0 2px 8px;background:transparent;color:#64748b}
.__dsh_web_inspect_note_num{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:rgba(59,130,246,.12);color:#2563eb;font:600 10px/1 system-ui,-apple-system,sans-serif}
.__dsh_web_inspect_note_sig{min-width:0;flex:1 1 auto;font:500 11px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;color:#475569;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.__dsh_web_inspect_note_size{flex:none;font:10.5px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:#94a3b8}
.__dsh_web_inspect_note_input{display:block;width:100%;min-height:40px;max-height:140px;margin:0;padding:9px 11px;border:1px solid transparent;border-radius:10px;outline:0;resize:none;background:#f1f5f9;color:#0f172a;font:13px/1.45 system-ui,-apple-system,sans-serif;box-shadow:none;transition:background .12s,border-color .12s,box-shadow .12s}
.__dsh_web_inspect_note_input:focus{background:#f8fafc;border-color:rgba(59,130,246,.35);box-shadow:0 0 0 3px rgba(59,130,246,.12)}
.__dsh_web_inspect_note_input::placeholder{color:#64748b}
.__dsh_web_inspect_note_foot{display:flex;align-items:center;gap:6px;padding:10px 2px 0;background:transparent}
.__dsh_web_inspect_note_btn{height:30px;padding:0 10px;border-radius:999px;border:0;background:transparent;color:#64748b;font:500 12.5px/1 system-ui,-apple-system,sans-serif;cursor:pointer;white-space:nowrap;transition:background .12s,color .12s}
.__dsh_web_inspect_note_btn:hover{background:#f1f5f9;color:#0f172a}
.__dsh_web_inspect_note_btn[data-kind="danger"]{color:#dc2626}
.__dsh_web_inspect_note_btn[data-kind="danger"]:hover{background:#fef2f2;color:#b91c1c}
.__dsh_web_inspect_note_btn[data-kind="save"]{margin-left:auto;padding:0 16px;background:#93b4f8;color:#fff;font-weight:500}
.__dsh_web_inspect_note_btn[data-kind="save"]:hover{background:#3b82f6}
.__dsh_web_inspect_note_btn[data-kind="save"][data-has-text="true"]{background:#3b82f6}
.__dsh_web_inspect_note_btn[data-kind="save"][data-has-text="true"]:hover{background:#2563eb}
@keyframes __dsh_web_inspect_note_in{from{opacity:0;transform:scale(.97) translateY(4px)}to{opacity:1;transform:scale(1) translateY(0)}}
html.${ACTIVE_CLASS},html.${ACTIVE_CLASS} *{cursor:crosshair!important;-webkit-user-select:none!important;user-select:none!important}
html.${ACTIVE_CLASS} ::selection{background:transparent!important}
html.${ACTIVE_CLASS} input,html.${ACTIVE_CLASS} textarea{caret-color:transparent!important}
html.${ACTIVE_CLASS} [data-dsh-web-inspect-layer],html.${ACTIVE_CLASS} [data-dsh-web-inspect-layer] *{cursor:auto!important;-webkit-user-select:text!important;user-select:text!important}
html.${ACTIVE_CLASS} [data-dsh-web-inspect-layer] textarea{cursor:text!important;caret-color:#2563eb!important}
html.${ACTIVE_CLASS} [data-dsh-web-inspect-layer] textarea::selection{background:rgba(59,130,246,.22)!important}
html.${ACTIVE_CLASS} [data-dsh-web-inspect-layer] button,html.${ACTIVE_CLASS} [data-dsh-web-inspect-layer] .__dsh_web_inspect_pin,html.${ACTIVE_CLASS} [data-dsh-web-inspect-layer] .__dsh_web_inspect_pin *{cursor:pointer!important;-webkit-user-select:none!important;user-select:none!important}
`;
			var SWALLOWED = ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "auxclick", "contextmenu", "dragstart"];
			var styleEl = null;
			var hl = null;
			var tip = null;
			var mg = null;
			var pd = null;
			var flashEl = null;
			var flashTarget = null;
			var flashTimer = null;
			var pinLayer = null;
			var pins = [];
			var pinSeq = 0;
			var openEditor = null;
			var base = null;
			var current = null;
			var upStack = [];
			var pinned = false;
			var enabled = false;
			var attached = false;
			var readyTimer = null;
			var announceTries = 0;
			var wheelAccum = 0;
			var pendingRestore = null;
			var scrollTimer = null;

			function post(type, payload) {
				try {
					win.parent.postMessage({ source: SOURCE, type: type, payload: payload === undefined ? null : payload }, "*");
				} catch (error) {
					/* parent channel is best effort */
				}
			}

			function announce() {
				post("ready");
			}

			function escapeIdent(value) {
				if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
				return String(value).replace(/[^a-zA-Z0-9_-]/g, function (ch) {
					return "\\" + ch;
				});
			}

			function isUniqueSelector(selector) {
				try {
					return doc.querySelectorAll(selector).length === 1;
				} catch (error) {
					return false;
				}
			}

			function cssPath(element) {
				if (element === null || typeof element !== "object" || element.nodeType !== 1) return "";
				var parts = [];
				var node = element;
				var guard = 0;
				while (node !== null && node.nodeType === 1 && guard < 200) {
					guard += 1;
					var tag = String(node.tagName || "").toLowerCase();
					if (tag === "html" || tag === "body") {
						parts.unshift(tag);
						break;
					}
					if (node.id !== undefined && node.id !== "") {
						var idSegment = "#" + escapeIdent(node.id);
						var candidate = parts.length === 0 ? idSegment : idSegment + " > " + parts.join(" > ");
						if (isUniqueSelector(candidate)) return candidate;
						parts.unshift(idSegment);
						node = node.parentElement;
						continue;
					}
					var index = 1;
					var sibling = node.previousElementSibling;
					while (sibling !== null) {
						if (sibling.tagName === node.tagName) index += 1;
						sibling = sibling.previousElementSibling;
					}
					parts.unshift(tag + ":nth-of-type(" + index + ")");
					node = node.parentElement;
				}
				var path = parts.join(" > ");
				return path === "" ? String(element.tagName || "").toLowerCase() : path;
			}

			function signatureOf(element) {
				var tag = String(element.tagName || "").toLowerCase();
				var id = element.id === undefined || element.id === "" ? "" : "#" + escapeIdent(element.id);
				var classes = element.classList === undefined ? [] : Array.prototype.slice.call(element.classList);
				return tag + id + (classes.length === 0 ? "" : "." + classes.map(escapeIdent).join("."));
			}

			function textSnippetOf(element) {
				var source = typeof element.innerText === "string" && element.innerText.trim() !== "" ? element.innerText : element.textContent !== null && element.textContent !== undefined ? element.textContent : "";
				var normalized = String(source).replace(/\s+/g, " ").trim();
				if (normalized === "") return "";
				return normalized.length > TEXT_LIMIT ? normalized.slice(0, TEXT_LIMIT) + "…" : normalized;
			}

			function nonDefaultStylesOf(element) {
				var computed = win.getComputedStyle(element);
				var probe = null;
				var baseline = null;
				try {
					probe = doc.createElement(element.tagName);
					probe.setAttribute("data-dsh-web-inspect-probe", "");
					probe.style.cssText = "visibility:hidden;pointer-events:none";
					(doc.body === null ? doc.documentElement : doc.body).appendChild(probe);
					baseline = win.getComputedStyle(probe);
				} catch (error) {
					baseline = null;
				}
				var entries = [];
				for (var index = 0; index < STYLE_WHITELIST.length; index += 1) {
					var property = STYLE_WHITELIST[index];
					var value = computed.getPropertyValue(property);
					if (value === "") continue;
					if (baseline !== null && value === baseline.getPropertyValue(property)) continue;
					if (value === "none" || value === "normal" || value === "auto") continue;
					if (property === "opacity" && value === "1") continue;
					entries.push(property + ": " + value);
				}
				if (probe !== null && probe.parentNode !== null) probe.remove();
				return entries;
			}

			function spacingOf(computed) {
				var entries = [];
				var padding = ["padding-top", "padding-right", "padding-bottom", "padding-left"].map(function (key) {
					return computed.getPropertyValue(key);
				});
				if (padding.some(function (value) { return value !== "" && value !== "0px"; })) entries.push("padding: " + padding.join(" "));
				var margin = ["margin-top", "margin-right", "margin-bottom", "margin-left"].map(function (key) {
					return computed.getPropertyValue(key);
				});
				if (margin.some(function (value) { return value !== "" && value !== "0px"; })) entries.push("margin: " + margin.join(" "));
				return entries;
			}

			function cluesOf(element) {
				var clues = [];
				var attributes = Array.prototype.slice.call(element.attributes === undefined ? [] : element.attributes);
				for (var index = 0; index < attributes.length; index += 1) {
					var attribute = attributes[index];
					var name = attribute.name;
					if (name.indexOf("data-") !== 0 && name.indexOf("aria-") !== 0 && name !== "style" && name !== "src" && name !== "href" && name !== "alt" && name !== "title" && name !== "type" && name !== "role" && name !== "name" && name !== "placeholder") continue;
					var value = attribute.value;
					if (value.length > 120) value = value.slice(0, 120) + "…";
					clues.push(name + '="' + value.replace(/\s+/g, " ").trim() + '"');
				}
				return clues;
			}

			function positionedAncestorOf(element) {
				var node = element.parentElement;
				var guard = 0;
				while (node !== null && guard < 30) {
					guard += 1;
					var tag = String(node.tagName || "").toLowerCase();
					if (tag === "body" || tag === "html") return null;
					var position = win.getComputedStyle(node).getPropertyValue("position");
					if (position !== "static" && position !== "") return { selector: cssPath(node), position: position };
					node = node.parentElement;
				}
				return null;
			}

			function ancestryOf(element) {
				var ancestors = [];
				var node = element.parentElement;
				var guard = 0;
				while (node !== null && guard < 8) {
					guard += 1;
					var tag = String(node.tagName || "").toLowerCase();
					if (tag === "html") break;
					if (tag !== "body") {
						ancestors.push({
							selector: cssPath(node),
							signature: signatureOf(node),
							position: win.getComputedStyle(node).getPropertyValue("position")
						});
					}
					node = node.parentElement;
				}
				return ancestors;
			}

			function snippetOf(element) {
				var html = element.outerHTML === undefined ? "" : element.outerHTML;
				if (html.length > MAX_HTML_CHARS) html = html.slice(0, MAX_HTML_CHARS) + "…";
				var lines = html.split("\n");
				if (lines.length <= MAX_HTML_LINES) return html;
				return lines.slice(0, MAX_HTML_LINES).join("\n") + "\n<!-- …truncated: " + lines.length + " lines in total -->";
			}

			function describeElement(element) {
				if (element === null || typeof element !== "object" || element.nodeType !== 1) return null;
				var rect = element.getBoundingClientRect();
				var computed = win.getComputedStyle(element);
				return {
					selector: cssPath(element),
					signature: signatureOf(element),
					tag: String(element.tagName || "").toLowerCase(),
					id: element.id === undefined ? "" : String(element.id),
					classes: element.classList === undefined ? [] : Array.prototype.slice.call(element.classList),
					width: Math.round(rect.width),
					height: Math.round(rect.height),
					rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
					text: textSnippetOf(element),
					styles: nonDefaultStylesOf(element),
					spacing: spacingOf(computed),
					clues: cluesOf(element),
					positionedAncestor: positionedAncestorOf(element),
					ancestors: ancestryOf(element),
					html: snippetOf(element)
				};
			}

			// ---- overlay ---------------------------------------------------------

			function ensureStyle() {
				if (styleEl !== null && styleEl.isConnected === true) return;
				styleEl = doc.createElement("style");
				styleEl.setAttribute("data-dsh-web-inspect", "");
				styleEl.textContent = OVERLAY_CSS;
				(doc.head === null ? doc.documentElement : doc.head).appendChild(styleEl);
			}

			function makeLayer(className) {
				var el = doc.createElement("div");
				el.className = className;
				el.setAttribute("aria-hidden", "true");
				el.setAttribute("data-dsh-web-inspect-layer", "");
				return el;
			}

			function isOurs(node) {
				if (node === null || node === undefined) return false;
				if (node === hl || node === tip || node === mg || node === pd || node === flashEl || node === styleEl || node === pinLayer) return true;
				if (node.nodeType === 1 && typeof node.closest === "function" && node.closest("[data-dsh-web-inspect-layer]") !== null) return true;
				return false;
			}

			function place(el, rect) {
				el.style.left = rect.left + "px";
				el.style.top = rect.top + "px";
				el.style.width = Math.max(0, rect.width) + "px";
				el.style.height = Math.max(0, rect.height) + "px";
			}

			function px(value) {
				var n = parseFloat(value);
				return isFinite(n) && n > 0 ? n : 0;
			}

			function paintBoxModel(element, rect) {
				if (mg === null || pd === null) return;
				var cs = win.getComputedStyle(element);
				var mt = px(cs.marginTop), mr = px(cs.marginRight), mb = px(cs.marginBottom), ml = px(cs.marginLeft);
				if (mt + mr + mb + ml > 0 && !pinned) {
					mg.style.display = "block";
					place(mg, { left: rect.left - ml, top: rect.top - mt, width: rect.width + ml + mr, height: rect.height + mt + mb });
					mg.style.borderWidth = mt + "px " + mr + "px " + mb + "px " + ml + "px";
				} else mg.style.display = "none";
				var bt = px(cs.borderTopWidth), br = px(cs.borderRightWidth), bb = px(cs.borderBottomWidth), bl = px(cs.borderLeftWidth);
				var pt = px(cs.paddingTop), pr = px(cs.paddingRight), pb = px(cs.paddingBottom), pl = px(cs.paddingLeft);
				if (pt + pr + pb + pl > 0 && !pinned) {
					pd.style.display = "block";
					place(pd, { left: rect.left + bl, top: rect.top + bt, width: rect.width - bl - br, height: rect.height - bt - bb });
					pd.style.borderWidth = pt + "px " + pr + "px " + pb + "px " + pl + "px";
				} else pd.style.display = "none";
			}

			function span(kind, text) {
				var el = doc.createElement("span");
				el.setAttribute("data-k", kind);
				el.textContent = text;
				return el;
			}

			function fillTip(element, rect) {
				while (tip.firstChild !== null) tip.removeChild(tip.firstChild);
				tip.appendChild(span("tag", String(element.tagName || "").toLowerCase()));
				if (element.id !== undefined && element.id !== "") tip.appendChild(span("id", "#" + escapeIdent(element.id)));
				var classes = element.classList === undefined ? [] : Array.prototype.slice.call(element.classList);
				if (classes.length > 0) tip.appendChild(span("cls", "." + classes.map(escapeIdent).join(".")));
				tip.appendChild(doc.createTextNode("  "));
				tip.appendChild(span("size", Math.round(rect.width) + "×" + Math.round(rect.height)));
				if (upStack.length > 0) {
					tip.appendChild(doc.createTextNode("  "));
					tip.appendChild(span("nav", "↑" + upStack.length));
				}
			}

			/** Measure the tooltip, then flip/clamp it so it never leaves the viewport. */
			function placeTip(rect) {
				var gap = 4;
				var edge = 4;
				tip.style.display = "block";
				tip.style.left = "0px";
				tip.style.top = "0px";
				var tw = tip.offsetWidth;
				var th = tip.offsetHeight;
				var vw = win.innerWidth || doc.documentElement.clientWidth;
				var vh = win.innerHeight || doc.documentElement.clientHeight;
				var top = rect.top - th - gap;
				if (top < edge) {
					top = rect.bottom + gap;
					if (top + th > vh - edge) top = Math.max(edge, Math.min(rect.top + gap, vh - th - edge));
				}
				var left = rect.left;
				if (left + tw > vw - edge) left = vw - tw - edge;
				if (left < edge) left = edge;
				tip.style.left = left + "px";
				tip.style.top = top + "px";
			}

			function hideHover() {
				if (hl !== null) hl.style.display = "none";
				if (tip !== null) tip.style.display = "none";
				if (mg !== null) mg.style.display = "none";
				if (pd !== null) pd.style.display = "none";
			}

			function paint() {
				if (hl === null || tip === null) return;
				if (openEditor !== null || current === null || current.isConnected !== true) {
					hideHover();
					return;
				}
				var rect = current.getBoundingClientRect();
				hl.style.display = "block";
				place(hl, rect);
				hl.dataset.pinned = pinned ? "true" : "false";
				paintBoxModel(current, rect);
				fillTip(current, rect);
				placeTip(rect);
			}

			// ---- flash (selection confirmation + chip hover cross-highlight) ------

			function paintFlash() {
				if (flashEl === null) return;
				if (flashTarget === null || flashTarget.isConnected !== true) {
					flashEl.style.display = "none";
					return;
				}
				flashEl.style.display = "block";
				flashEl.style.opacity = "1";
				place(flashEl, flashTarget.getBoundingClientRect());
			}

			function flash(element, duration) {
				if (doc.body === null || element === null) return;
				ensureStyle();
				if (flashEl === null || flashEl.isConnected !== true) {
					flashEl = makeLayer("__dsh_web_inspect_flash");
					doc.body.appendChild(flashEl);
				}
				if (flashTimer !== null) clearTimeout(flashTimer);
				flashTimer = null;
				flashTarget = element;
				paintFlash();
				if (typeof duration === "number") {
					flashTimer = setTimeout(function () {
						flashTimer = null;
						if (flashEl !== null) flashEl.style.opacity = "0";
						flashTimer = setTimeout(unflash, 260);
					}, duration);
				}
			}

			function unflash() {
				if (flashTimer !== null) clearTimeout(flashTimer);
				flashTimer = null;
				flashTarget = null;
				if (flashEl !== null) flashEl.style.display = "none";
				setActivePins(null);
			}

			function setActivePins(selector) {
				if (pinLayer === null) return;
				var nodes = pinLayer.querySelectorAll(".__dsh_web_inspect_pin");
				for (var i = 0; i < nodes.length; i += 1) {
					var match = selector !== null && nodes[i].getAttribute("data-selector") === selector;
					nodes[i].setAttribute("data-active", match ? "true" : "false");
				}
			}

			function flashSelector(selector) {
				var element = null;
				try {
					element = typeof selector === "string" && selector !== "" ? doc.querySelector(selector) : null;
				} catch (error) {
					element = null;
				}
				if (element === null) return;
				var rect = element.getBoundingClientRect();
				var vh = win.innerHeight || doc.documentElement.clientHeight;
				if (rect.bottom < 0 || rect.top > vh) {
					try {
						element.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
					} catch (error) {
						element.scrollIntoView();
					}
				}
				flash(element);
				setActivePins(selector);
			}

			// ---- sticky-note pins & editor ---------------------------------------

			function ensurePinLayer() {
				if (doc.body === null) return null;
				ensureStyle();
				if (pinLayer === null || pinLayer.isConnected !== true) {
					pinLayer = doc.createElement("div");
					pinLayer.className = "__dsh_web_inspect_pins";
					pinLayer.setAttribute("data-dsh-web-inspect-layer", "");
					doc.body.appendChild(pinLayer);
				}
				return pinLayer;
			}

			function resolvePinElement(pin) {
				if (pin.element !== null && pin.element !== undefined && pin.element.isConnected === true) return pin.element;
				try {
					pin.element = typeof pin.selector === "string" && pin.selector !== "" ? doc.querySelector(pin.selector) : null;
				} catch (error) {
					pin.element = null;
				}
				return pin.element;
			}

			function anchorOfPin(pin) {
				var el = resolvePinElement(pin);
				if (el === null) return null;
				var rect = el.getBoundingClientRect();
				if (rect.width === 0 && rect.height === 0) return null;
				var rx = typeof pin.relX === "number" && isFinite(pin.relX) ? Math.max(0.04, Math.min(0.96, pin.relX)) : 0.85;
				var ry = typeof pin.relY === "number" && isFinite(pin.relY) ? Math.max(0.08, Math.min(0.92, pin.relY)) : 0.25;
				return {
					x: rect.left + rect.width * rx,
					y: rect.top + rect.height * ry,
					rect: rect,
					el: el
				};
			}

			function positionPins() {
				if (pinLayer === null) return;
				var vw = win.innerWidth || doc.documentElement.clientWidth;
				var vh = win.innerHeight || doc.documentElement.clientHeight;
				for (var i = 0; i < pins.length; i += 1) {
					var pin = pins[i];
					if (pin.dom === null || pin.dom === undefined) continue;
					var anchor = anchorOfPin(pin);
					if (anchor === null || anchor.y < -30 || anchor.y > vh + 40 || anchor.x < -30 || anchor.x > vw + 40) {
						pin.dom.style.display = "none";
						continue;
					}
					pin.dom.style.display = "inline-flex";
					pin.dom.removeAttribute("data-flip");
					var ax = Math.max(6, Math.min(vw - 12, anchor.x));
					var ay = Math.max(28, Math.min(vh - 6, anchor.y));
					var pw = pin.dom.offsetWidth || 24;
					if (ax + pw > vw - 8 && ax - pw >= 6) pin.dom.setAttribute("data-flip", "left");
					else if (ax + pw > vw - 8) ax = Math.max(6, vw - pw - 8);
					pin.dom.style.left = Math.round(ax) + "px";
					pin.dom.style.top = Math.round(ay) + "px";
				}
				if (openEditor !== null) positionEditor();
			}

			function renderPins() {
				if (pins.length === 0 && openEditor === null) {
					if (pinLayer !== null && pinLayer.parentNode !== null) pinLayer.remove();
					pinLayer = null;
					return;
				}
				var layer = ensurePinLayer();
				if (layer === null) return;
				var existing = layer.querySelectorAll(".__dsh_web_inspect_pin");
				for (var j = 0; j < existing.length; j += 1) existing[j].remove();
				for (var i = 0; i < pins.length; i += 1) {
					(function (pin) {
						var btn = doc.createElement("div");
						btn.className = "__dsh_web_inspect_pin";
						btn.setAttribute("role", "button");
						btn.setAttribute("tabindex", "0");
						btn.setAttribute("data-dsh-web-inspect-pin", String(pin.index));
						btn.setAttribute("data-pin-id", pin.id);
						btn.setAttribute("data-selector", pin.selector);
						btn.setAttribute("data-inserted", pin.inserted ? "true" : "false");
						btn.setAttribute("data-active", openEditor !== null && openEditor.pin.id === pin.id ? "true" : "false");
						var dot = doc.createElement("span");
						dot.className = "__dsh_web_inspect_pin_dot";
						dot.textContent = String(pin.index);
						btn.appendChild(dot);
						var text = typeof pin.comment === "string" ? pin.comment.trim() : "";
						if (text !== "") {
							var note = doc.createElement("span");
							note.className = "__dsh_web_inspect_pin_note";
							note.textContent = text;
							btn.appendChild(note);
						}
						btn.addEventListener("mouseenter", function () {
							var el = resolvePinElement(pin);
							if (el !== null) flash(el);
						});
						btn.addEventListener("mouseleave", function () {
							if (openEditor === null) unflash();
						});
						btn.addEventListener("click", function (event) {
							event.preventDefault();
							event.stopPropagation();
							openNoteEditor(pin, false);
						});
						btn.addEventListener("keydown", function (event) {
							if (event.key === "Enter" || event.key === " ") {
								event.preventDefault();
								event.stopPropagation();
								openNoteEditor(pin, false);
							}
						});
						pin.dom = btn;
						layer.appendChild(btn);
					})(pins[i]);
				}
				positionPins();
			}

			function positionEditor() {
				if (openEditor === null || openEditor.dom === null) return;
				var card = openEditor.dom;
				var anchor = anchorOfPin(openEditor.pin);
				var vw = win.innerWidth || doc.documentElement.clientWidth;
				var vh = win.innerHeight || doc.documentElement.clientHeight;
				var cw = card.offsetWidth || 320;
				var ch = card.offsetHeight || 128;
				var edge = 10;
				var gap = 10;
				var rect = anchor !== null ? anchor.rect : null;
				var cx = rect !== null ? rect.left + rect.width / 2 : vw / 2;
				var left = Math.max(edge, Math.min(vw - cw - edge, cx - cw / 2));
				var top = rect !== null ? rect.bottom + gap : vh / 2 - ch / 2;
				if (rect !== null && top + ch > vh - edge) {
					var above = rect.top - ch - gap;
					top = above >= edge ? above : Math.max(edge, vh - ch - edge);
				}
				card.style.left = Math.round(left) + "px";
				card.style.top = Math.round(top) + "px";
			}

			function closeNoteEditor(discardDraft) {
				if (openEditor === null) return;
				var state = openEditor;
				openEditor = null;
				if (state.dom !== null && state.dom.parentNode !== null) state.dom.remove();
				if (discardDraft && state.isNew) {
					pins = pins.filter(function (item) { return item.id !== state.pin.id; });
				}
				unflash();
				renderPins();
			}

			function commitNoteEditor(insertNow) {
				if (openEditor === null) return;
				var state = openEditor;
				var pin = state.pin;
				var comment = String(state.input.value || "").trim();
				var el = resolvePinElement(pin);
				pin.comment = comment;
				pin.inserted = insertNow === true ? true : false;
				var payload = null;
				try {
					payload = el !== null ? describeElement(el) : null;
				} catch (error) {
					post("error", String(error && error.message ? error.message : error));
				}
				closeNoteEditor(false);
				if (payload !== null) {
					payload.pinId = pin.id;
					payload.pinIndex = pin.index;
					payload.comment = comment;
					payload.relX = pin.relX;
					payload.relY = pin.relY;
					payload.insertNow = insertNow === true;
					post("pinSave", payload);
				}
				if (el !== null) flash(el, 550);
			}

			function deletePinById(id) {
				if (openEditor !== null && openEditor.pin.id === id) {
					var card = openEditor.dom;
					openEditor = null;
					if (card !== null && card.parentNode !== null) card.remove();
				}
				pins = pins.filter(function (item) { return item.id !== id; });
				unflash();
				renderPins();
				post("pinDelete", { id: id });
			}

			function openNoteEditor(pin, isNew) {
				if (openEditor !== null) {
					if (openEditor.pin.id === pin.id) {
						if (openEditor.input !== null) openEditor.input.focus();
						return;
					}
					// Auto-save any typed text in the previous editor before switching.
					if (String(openEditor.input.value || "").trim() !== "" || !openEditor.isNew) commitNoteEditor(false);
					else closeNoteEditor(true);
				}
				var layer = ensurePinLayer();
				if (layer === null) return;
				hideHover();
				var el = resolvePinElement(pin);
				if (el !== null) flash(el);

				var card = doc.createElement("div");
				card.className = "__dsh_web_inspect_note";
				card.setAttribute("data-dsh-web-inspect-note-editor", pin.id);
				card.setAttribute("data-dsh-web-inspect-layer", "");

				var head = doc.createElement("div");
				head.className = "__dsh_web_inspect_note_head";
				var num = doc.createElement("span");
				num.className = "__dsh_web_inspect_note_num";
				num.textContent = "#" + pin.index;
				var sig = doc.createElement("span");
				sig.className = "__dsh_web_inspect_note_sig";
				sig.textContent = "<" + (pin.signature || (el !== null ? signatureOf(el) : "element")) + ">";
				var size = doc.createElement("span");
				size.className = "__dsh_web_inspect_note_size";
				var rect = el !== null ? el.getBoundingClientRect() : null;
				size.textContent = rect !== null ? Math.round(rect.width) + "×" + Math.round(rect.height) : "";
				head.appendChild(num);
				head.appendChild(sig);
				head.appendChild(size);

				var input = doc.createElement("textarea");
				input.className = "__dsh_web_inspect_note_input";
				input.setAttribute("rows", "1");
				input.setAttribute("placeholder", labels.notePlaceholder);
				input.value = typeof pin.comment === "string" ? pin.comment : "";

				var foot = doc.createElement("div");
				foot.className = "__dsh_web_inspect_note_foot";

				var leftBtn = doc.createElement("button");
				leftBtn.type = "button";
				leftBtn.className = "__dsh_web_inspect_note_btn";
				if (isNew) {
					leftBtn.textContent = labels.noteCancel;
					leftBtn.addEventListener("click", function (event) {
						event.preventDefault();
						event.stopPropagation();
						closeNoteEditor(true);
					});
				} else {
					leftBtn.setAttribute("data-kind", "danger");
					leftBtn.textContent = labels.noteDelete;
					leftBtn.addEventListener("click", function (event) {
						event.preventDefault();
						event.stopPropagation();
						deletePinById(pin.id);
					});
				}

				var saveBtn = doc.createElement("button");
				saveBtn.type = "button";
				saveBtn.className = "__dsh_web_inspect_note_btn";
				saveBtn.setAttribute("data-kind", "save");
				saveBtn.setAttribute("data-has-text", input.value.trim() !== "" ? "true" : "false");
				saveBtn.textContent = isNew ? labels.noteSave : labels.noteUpdate;
				saveBtn.addEventListener("click", function (event) {
					event.preventDefault();
					event.stopPropagation();
					commitNoteEditor(true);
				});

				function syncInputHeight() {
					input.style.height = "auto";
					input.style.height = Math.min(140, Math.max(40, input.scrollHeight)) + "px";
					saveBtn.setAttribute("data-has-text", input.value.trim() !== "" ? "true" : "false");
				}
				input.addEventListener("input", syncInputHeight);

				foot.appendChild(leftBtn);
				foot.appendChild(saveBtn);

				input.addEventListener("keydown", function (event) {
					event.stopPropagation();
					if (event.isComposing === true || event.keyCode === 229) return;
					if (event.key === "Escape") {
						event.preventDefault();
						closeNoteEditor(true);
						return;
					}
					if (event.key === "Enter" && !event.shiftKey) {
						event.preventDefault();
						commitNoteEditor(true);
					}
				});

				card.appendChild(head);
				card.appendChild(input);
				card.appendChild(foot);
				layer.appendChild(card);

				openEditor = { pin: pin, dom: card, input: input, isNew: isNew };
				renderPins();
				positionEditor();
				setTimeout(function () {
					try {
						syncInputHeight();
						positionEditor();
						input.focus();
						input.setSelectionRange(input.value.length, input.value.length);
					} catch (error) {
						/* ignore */
					}
				}, 0);
			}

			function nextPinIndex() {
				var max = 0;
				for (var i = 0; i < pins.length; i += 1) {
					if (pins[i].index > max) max = pins[i].index;
				}
				return max + 1;
			}

			function createPinForElement(element, clientX, clientY) {
				var rect = element.getBoundingClientRect();
				var relX = rect.width > 0 && typeof clientX === "number" ? (clientX - rect.left) / rect.width : 0.85;
				var relY = rect.height > 0 && typeof clientY === "number" ? (clientY - rect.top) / rect.height : 0.25;
				relX = Math.max(0.05, Math.min(0.95, relX));
				relY = Math.max(0.1, Math.min(0.9, relY));
				pinSeq += 1;
				var pin = {
					id: "pin-" + Date.now() + "-" + pinSeq,
					index: nextPinIndex(),
					selector: cssPath(element),
					signature: signatureOf(element),
					comment: "",
					relX: relX,
					relY: relY,
					inserted: false,
					element: element,
					dom: null
				};
				pins.push(pin);
				openNoteEditor(pin, true);
			}

			function syncPinsFromParent(nextList) {
				if (!Array.isArray(nextList)) return;
				var byId = {};
				for (var i = 0; i < pins.length; i += 1) byId[pins[i].id] = pins[i];
				var updated = [];
				for (var j = 0; j < nextList.length; j += 1) {
					var item = nextList[j];
					if (item === null || typeof item !== "object" || typeof item.id !== "string") continue;
					var prev = byId[item.id];
					updated.push({
						id: item.id,
						index: Number(item.index) || (j + 1),
						selector: String(item.selector || ""),
						signature: String(item.signature || ""),
						comment: String(item.comment || ""),
						relX: typeof item.relX === "number" ? item.relX : 0.85,
						relY: typeof item.relY === "number" ? item.relY : 0.25,
						inserted: item.inserted === true,
						element: prev !== undefined ? prev.element : null,
						dom: null
					});
				}
				pins = updated;
				if (openEditor !== null && !pins.some(function (item) { return item.id === openEditor.pin.id; })) {
					closeNoteEditor(false);
				} else {
					renderPins();
				}
			}

			// ---- picking ---------------------------------------------------------

			function targetOf(event) {
				var target = event.target;
				if (target === null || target === undefined) return null;
				if (target.nodeType === 3) target = target.parentElement;
				if (target === null || target.nodeType !== 1) return null;
				if (isOurs(target)) return null;
				return target;
			}

			function onMove(event) {
				if (openEditor !== null) return;
				var target = targetOf(event);
				if (target === null || target === base) return;
				base = target;
				current = target;
				upStack = [];
				pinned = false;
				paint();
			}

			/** Walk the DOM from the current target: -1 = parent, +1 = child. */
			function navigate(direction) {
				if (openEditor !== null || current === null) return;
				if (direction < 0) {
					var parent = current.parentElement;
					if (parent === null || parent === doc.documentElement) return;
					upStack.push(current);
					current = parent;
				} else {
					if (upStack.length > 0) current = upStack.pop();
					else {
						var child = current.firstElementChild;
						while (child !== null && isOurs(child)) child = child.nextElementSibling;
						if (child === null) return;
						current = child;
					}
				}
				pinned = false;
				paint();
			}

			function swallow(event) {
				if (targetOf(event) === null) return;
				event.preventDefault();
				event.stopPropagation();
			}

			function onClick(event) {
				var target = targetOf(event);
				if (target === null) return;
				event.preventDefault();
				event.stopPropagation();
				if (openEditor !== null) {
					if (String(openEditor.input.value || "").trim() !== "" || !openEditor.isNew) commitNoteEditor(false);
					else closeNoteEditor(true);
					return;
				}
				// Clicking where keyboard/wheel navigation started picks the navigated
				// element (parent/child), not the leaf under the pointer.
				var element = target === base && current !== null ? current : target;
				createPinForElement(element, event.clientX, event.clientY);
			}

			function onDocClickOutsideEditor(event) {
				if (openEditor === null || enabled) return;
				if (isOurs(event.target)) return;
				if (String(openEditor.input.value || "").trim() !== "" || !openEditor.isNew) commitNoteEditor(false);
				else closeNoteEditor(true);
			}

			function handleKey(key, shiftKey, event) {
				if (openEditor !== null) {
					if (key === "Escape") {
						closeNoteEditor(true);
						return true;
					}
					return false;
				}
				if (key === "Escape") {
					post("exit");
					return true;
				}
				if (key === "ArrowUp") {
					navigate(-1);
					return true;
				}
				if (key === "ArrowDown") {
					navigate(1);
					return true;
				}
				if (key === "Enter" && current !== null) {
					var r = current.getBoundingClientRect();
					createPinForElement(current, r.left + r.width * 0.85, r.top + r.height * 0.25);
					return true;
				}
				if (event !== undefined && event.altKey === true && event.shiftKey === true && event.code === "KeyC") {
					post("exit");
					return true;
				}
				return false;
			}

			function onKeyDown(event) {
				if (isOurs(event.target)) return;
				if (handleKey(event.key, event.shiftKey, event)) {
					event.preventDefault();
					event.stopPropagation();
				}
			}

			function onWheel(event) {
				if (openEditor !== null || event.altKey !== true) return;
				event.preventDefault();
				event.stopPropagation();
				wheelAccum += event.deltaY;
				if (Math.abs(wheelAccum) < 40) return;
				navigate(wheelAccum < 0 ? -1 : 1);
				wheelAccum = 0;
			}

			function onViewportChange() {
				if (attached) {
					if (current !== null && current.isConnected !== true) {
						current = null;
						base = null;
						upStack = [];
					}
					paint();
				}
				if (flashTarget !== null) paintFlash();
				if (pins.length > 0 || openEditor !== null) positionPins();
			}

			function attach() {
				if (attached || doc.body === null) return;
				ensureStyle();
				hl = makeLayer("__dsh_web_inspect_hl");
				tip = makeLayer("__dsh_web_inspect_tip");
				mg = makeLayer("__dsh_web_inspect_mg");
				pd = makeLayer("__dsh_web_inspect_pd");
				doc.body.appendChild(mg);
				doc.body.appendChild(pd);
				doc.body.appendChild(hl);
				doc.body.appendChild(tip);
				doc.documentElement.classList.add(ACTIVE_CLASS);
				doc.addEventListener("mousemove", onMove, true);
				doc.addEventListener("click", onClick, true);
				doc.addEventListener("keydown", onKeyDown, true);
				for (var index = 0; index < SWALLOWED.length; index += 1) doc.addEventListener(SWALLOWED[index], swallow, true);
				win.addEventListener("wheel", onWheel, { capture: true, passive: false });
				attached = true;
				if (pins.length > 0) renderPins();
			}

			function detach() {
				if (!attached) return;
				if (openEditor !== null && openEditor.isNew && String(openEditor.input.value || "").trim() === "") closeNoteEditor(true);
				doc.removeEventListener("mousemove", onMove, true);
				doc.removeEventListener("click", onClick, true);
				doc.removeEventListener("keydown", onKeyDown, true);
				for (var index = 0; index < SWALLOWED.length; index += 1) doc.removeEventListener(SWALLOWED[index], swallow, true);
				win.removeEventListener("wheel", onWheel, { capture: true });
				doc.documentElement.classList.remove(ACTIVE_CLASS);
				[hl, tip, mg, pd].forEach(function (el) {
					if (el !== null && el.parentNode !== null) el.remove();
				});
				hl = null;
				tip = null;
				mg = null;
				pd = null;
				base = null;
				current = null;
				upStack = [];
				pinned = false;
				wheelAccum = 0;
				attached = false;
			}

			function receiveMode(nextEnabled) {
				if (readyTimer !== null) {
					clearInterval(readyTimer);
					readyTimer = null;
				}
				enabled = nextEnabled === true;
				if (!enabled) {
					detach();
					return;
				}
				if (doc.readyState === "loading") {
					doc.addEventListener("DOMContentLoaded", function onReady() {
						doc.removeEventListener("DOMContentLoaded", onReady);
						if (enabled) attach();
					});
					return;
				}
				attach();
			}

			// ---- scroll memory (survives the remount after the file changes) -----

			function tryRestore() {
				if (pendingRestore === null) return;
				try {
					win.scrollTo(pendingRestore.x, pendingRestore.y);
				} catch (error) {
					/* ignore */
				}
				if (doc.readyState === "complete") pendingRestore = null;
			}

			function onDocScroll(event) {
				if (event !== undefined && event.target !== doc && event.target !== doc.documentElement && event.target !== win) {
					onViewportChange();
					return;
				}
				onViewportChange();
				if (scrollTimer !== null) return;
				scrollTimer = setTimeout(function () {
					scrollTimer = null;
					post("scroll", { x: win.scrollX || 0, y: win.scrollY || 0 });
				}, 160);
			}

			function onMessage(event) {
				var data = event.data;
				if (data === null || typeof data !== "object" || data.source !== SOURCE) return;
				if (data.type === "enable") receiveMode(true);
				else if (data.type === "disable") receiveMode(false);
				else if (data.type === "locale" && data.payload !== null && typeof data.payload === "object") {
					for (var k in data.payload) {
						if (Object.prototype.hasOwnProperty.call(data.payload, k) && typeof data.payload[k] === "string") labels[k] = data.payload[k];
					}
				} else if (data.type === "syncPins" && data.payload !== null && typeof data.payload === "object") {
					syncPinsFromParent(data.payload.pins);
				} else if (data.type === "key" && attached && data.payload !== null && typeof data.payload === "object") {
					handleKey(data.payload.key, data.payload.shiftKey);
				} else if (data.type === "flash" && data.payload !== null && typeof data.payload === "object") {
					flashSelector(data.payload.selector);
				} else if (data.type === "unflash") {
					unflash();
				} else if (data.type === "restoreScroll" && data.payload !== null && typeof data.payload === "object") {
					var x = Number(data.payload.x);
					var y = Number(data.payload.y);
					if (isFinite(x) && isFinite(y) && (x !== 0 || y !== 0)) {
						pendingRestore = { x: x, y: y };
						tryRestore();
					}
				}
			}

			win.addEventListener("message", onMessage);
			win.addEventListener("scroll", onDocScroll, true);
			win.addEventListener("resize", onViewportChange, true);
			doc.addEventListener("mousedown", onDocClickOutsideEditor, true);
			announce();
			readyTimer = setInterval(function () {
				if (announceTries > 10) {
					clearInterval(readyTimer);
					readyTimer = null;
					return;
				}
				announceTries += 1;
				announce();
			}, 350);
			doc.addEventListener("DOMContentLoaded", function () {
				announce();
				tryRestore();
				if (enabled) attach();
				if (pins.length > 0) renderPins();
			});
			win.addEventListener("load", function () {
				announce();
				tryRestore();
				if (enabled) attach();
				if (pins.length > 0) renderPins();
			});
		}
		/** Serialized runtime injected at the top of the preview document. */
		const INSPECT_RUNTIME_SOURCE = "(" + inspectRuntime.toString() + ")();";
		/** Script tag written into the preview srcdoc; runs before any page script. */
		const INSPECT_RUNTIME_TAG = "<script data-dsh-web-inspect-runtime=\"1\">" + INSPECT_RUNTIME_SOURCE + "</scr" + "ipt>";
		/**
		 * Insert the inspector runtime at the earliest safe point of a document.
		 * Handles a real <head>, a bare <html>, and documents that start with a
		 * doctype. A page CSP that blocks inline scripts is reported by the parent
		 * after the ready timeout instead of failing silently.
		 * @param html - decoded HTML source.
		 * @returns srcdoc with the runtime first.
		 */
		function buildInspectSrcdoc(html) {
			const source = String(html);
			const headMatch = /<head(\s[^>]*)?>/i.exec(source);
			if (headMatch !== null) {
				const at = headMatch.index + headMatch[0].length;
				return source.slice(0, at) + INSPECT_RUNTIME_TAG + source.slice(at);
			}
			const htmlMatch = /<html(\s[^>]*)?>/i.exec(source);
			if (htmlMatch !== null) {
				const at = htmlMatch.index + htmlMatch[0].length;
				return source.slice(0, at) + INSPECT_RUNTIME_TAG + source.slice(at);
			}
			const doctypeMatch = /^\s*<!doctype[^>]*>/i.exec(source);
			if (doctypeMatch !== null) {
				const at = doctypeMatch.index + doctypeMatch[0].length;
				return source.slice(0, at) + INSPECT_RUNTIME_TAG + source.slice(at);
			}
			return INSPECT_RUNTIME_TAG + source;
		}
		/**
		 * Cheap identity for one decoded source, used as the iframe key so a new
		 * document is mounted (rather than mutated) whenever the file changes.
		 * @param text - decoded HTML source.
		 * @returns stable length + rolling-hash signature.
		 */
		function contentSignatureOf(text) {
			let hash = 0;
			for (let index = 0; index < text.length; index += 1) {
				hash = (hash * 31 + text.charCodeAt(index)) | 0;
			}
			return text.length + ":" + hash;
		}
		//#endregion

		//#region composer insertion (session-scoped; never submits)
		/** Session id encoded in one `dsh-resource://file/session/<id>/<path>` address. */
		function sessionIdOfAddress(address) {
			if (typeof address !== "string" || !address.startsWith(FILE_ADDRESS_PREFIX)) return undefined;
			const rest = address.slice(FILE_ADDRESS_PREFIX.length);
			const slash = rest.indexOf("/");
			const segment = slash === -1 ? rest : rest.slice(0, slash);
			if (segment === "") return undefined;
			try {
				return decodeURIComponent(segment);
			} catch (error) {
				return segment;
			}
		}
		/**
		 * Absolute paths of previewed documents, remembered from the preview header.
		 *
		 * The path is the one thing no other channel carries: the runtime lives in a
		 * sandboxed `srcdoc` frame (opaque origin, no URL), and the renderer body slot
		 * only receives the resource address. The header actions slot does get the real
		 * `absolutePath`, but only for the selected tab, so we cache the newest few
		 * and resolve a workspace-relative address against them by path suffix.
		 */
		const documentPaths = [];
		const DOCUMENT_PATHS_MAX = 32;
		/** Trailing segment of a `/` or `\\` separated path. */
		function basenameOf(path) {
			const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
			return slash === -1 ? path : path.slice(slash + 1);
		}
		/**
		 * Cache one absolute document path seen in the preview header.
		 * @param absolutePath - path handed to `sidebar.right.tab.document.actions`.
		 */
		function rememberDocumentPath(absolutePath) {
			if (typeof absolutePath !== "string" || absolutePath === "" || basenameOf(absolutePath) === "") return;
			const seen = documentPaths.indexOf(absolutePath);
			if (seen !== -1) documentPaths.splice(seen, 1);
			documentPaths.push(absolutePath);
			if (documentPaths.length > DOCUMENT_PATHS_MAX) documentPaths.shift();
		}
		/**
		 * Absolute path for a workspace-relative address path, newest first.
		 * A path-suffix match wins over a bare basename match, so `docs/a/index.html`
		 * and `docs/b/index.html` cannot shadow each other.
		 * @param path - relative path from the resource address.
		 * @returns absolute path when one was seen in the header, else undefined.
		 */
		function absoluteDocumentPathOf(path) {
			const suffix = "/" + path;
			for (let index = documentPaths.length - 1; index >= 0; index -= 1) {
				if (documentPaths[index].endsWith(suffix)) return documentPaths[index];
			}
			const basename = basenameOf(path);
			for (let index = documentPaths.length - 1; index >= 0; index -= 1) {
				if (basenameOf(documentPaths[index]) === basename) return documentPaths[index];
			}
			return undefined;
		}
		/** `true` for POSIX (`/…`) and Windows (`C:\\…`) absolute paths. */
		function isAbsolutePath(value) {
			return value.startsWith("/") || /^[a-z]:[\\/]/iu.test(value);
		}
		/** Decoded `<path>` part of `dsh-resource://file/session/<sessionId>/<path>`. */
		function addressPathOf(address) {
			if (typeof address !== "string" || !address.startsWith(FILE_ADDRESS_PREFIX)) return undefined;
			const rest = address.slice(FILE_ADDRESS_PREFIX.length);
			const slash = rest.indexOf("/");
			if (slash === -1 || slash === rest.length - 1) return undefined;
			try {
				return decodeURIComponent(rest.slice(slash + 1));
			} catch (error) {
				return rest.slice(slash + 1);
			}
		}
		/**
		 * Where the selected element came from, as provenance fields for the context
		 * block. Absolute addresses are used directly; workspace-relative ones are
		 * resolved against the path the preview header reported for that file.
		 * @param address - resource address of the previewed document.
		 * @returns `{source}` for files, `{url}` for http(s) documents, else `{}`.
		 */
		function provenanceOf(address) {
			const path = addressPathOf(address);
			if (path === undefined || path === "") return {};
			if (/^https?:\/\//iu.test(path)) return { url: path };
			if (isAbsolutePath(path)) return { source: path };
			const known = absoluteDocumentPathOf(path);
			return known === undefined ? {} : { source: known };
		}
		/**
		 * Current plain draft of a session's composer (undefined when unavailable).
		 * @param ctx - plugin context.
		 * @param sessionId - target session.
		 * @returns draft text or undefined.
		 */
		function sessionDraftTextOf(ctx, sessionId) {
			if (typeof sessionId !== "string" || sessionId === "") return undefined;
			try {
				const scope = ctx.sessions.scope(sessionId);
				const conversation = scope === undefined || scope === null ? undefined : scope.get("conversation");
				const input = conversation === undefined || conversation === null ? undefined : conversation.input.for(scope);
				const snapshot = typeof input?.state?.getSnapshot === "function" ? input.state.getSnapshot() : undefined;
				return typeof snapshot?.draft === "string" ? snapshot.draft : undefined;
			} catch (error) {
				return undefined;
			}
		}
		/**
		 * Append one Markdown block to a session's composer without sending it.
		 * Uses the contract method `requestDraftInitialization(binding, {prompt, whenDraftExists:"append"})`
		 * (SessionInputShell has no `appendDraft`; `setDraft` is destructive and only a last resort).
		 * @param ctx - plugin context (root; the session binding is resolved here).
		 * @param sessionId - target session.
		 * @param markdown - plain Markdown text.
		 * @returns whether the draft accepted the text.
		 */
		function insertMarkdownIntoSession(ctx, sessionId, markdown) {
			if (typeof sessionId !== "string" || sessionId === "") return false;
			try {
				const binding = ctx.sessions.binding(sessionId);
				const conversation = binding === undefined || binding === null ? undefined : ctx.get("conversation");
				if (binding !== undefined && binding !== null && conversation !== undefined && conversation !== null) {
					const result = conversation.input.requestDraftInitialization(binding, {
						prompt: markdown,
						whenDraftExists: "append"
					});
					if (result === "applied" || result === "preserved") return true;
					if (result === "blocked") return false;
				}
			} catch (error) {
				console.warn("[dsh-web-inspect] requestDraftInitialization failed", error);
			}
			// Last resort: overwrite only when the composer holds no text/reference chips.
			try {
				const scope = ctx.sessions.scope(sessionId);
				const conversation = scope === undefined || scope === null ? undefined : scope.get("conversation");
				const input = conversation === undefined || conversation === null ? undefined : conversation.input.for(scope);
				if (input === undefined || input === null) return false;
				const snapshot = typeof input.state?.getSnapshot === "function" ? input.state.getSnapshot() : undefined;
				const existing = typeof snapshot?.draft === "string" ? snapshot.draft : "";
				if (existing.trim() !== "" || (Array.isArray(snapshot?.occurrences) && snapshot.occurrences.length > 0)) return false;
				if (typeof input.setDraft !== "function") return false;
				input.setDraft(markdown);
				return true;
			} catch (error) {
				console.warn("[dsh-web-inspect] draft write fallback failed", error);
				return false;
			}
		}
		//#endregion

		//#region reference chips (atomic composer node + full context on the wire)
		/** Base64url-encode one UTF-8 string (browser realm only). */
		function b64urlEncodeUtf8(text) {
			const bytes = new TextEncoder().encode(text);
			let binary = "";
			const chunk = 0x8000;
			for (let index = 0; index < bytes.length; index += chunk) {
				binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
			}
			return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
		}
		/** Decode one base64url UTF-8 string; throws on malformed input. */
		function b64urlDecodeUtf8(value) {
			const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
			const padded = normalized + "===".slice((normalized.length + 3) % 4);
			const binary = atob(padded);
			const bytes = new Uint8Array(binary.length);
			for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
			return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
		}
		/** Live markdown overrides keyed by pinId so editing a pin updates its already-inserted chip in place. */
		const livePinMarkdown = new Map();
		/** Self-contained chip reference: the composer keeps it across persistence, so the full Markdown rides inside. */
		function encodeChipRef(markdown, label, pinId) {
			const payload = typeof pinId === "string" && pinId !== "" ? { m: markdown, l: label, p: pinId } : { m: markdown, l: label };
			return CHIP_REF_PREFIX + b64urlEncodeUtf8(JSON.stringify(payload));
		}
		/** Decode a chip reference produced by encodeChipRef (undefined when foreign/corrupt). */
		function decodeChipRef(ref) {
			if (typeof ref !== "string") return undefined;
			let body = null;
			for (const prefix of [CHIP_REF_PREFIX, CHIP_REF_PREFIX_LEGACY, CHIP_REF_PREFIX_LEGACY_ELEMENT]) {
				if (ref.startsWith(prefix)) {
					body = ref.slice(prefix.length);
					break;
				}
			}
			if (body === null) return undefined;
			try {
				const parsed = JSON.parse(b64urlDecodeUtf8(body));
				if (parsed === null || typeof parsed !== "object") return undefined;
				if (typeof parsed.m !== "string" || typeof parsed.l !== "string") return undefined;
				const pinId = typeof parsed.p === "string" ? parsed.p : "";
				const live = pinId !== "" ? livePinMarkdown.get(pinId) : undefined;
				return { markdown: typeof live === "string" ? live : parsed.m, label: parsed.l, pinId };
			} catch (error) {
				return undefined;
			}
		}
		/** Chip label for one described element: `<#1 tag#id>` or `<tag.class>`, max 24 chars. */
		function chipLabelOf(info) {
			if (info === null || info === undefined) return "<element>";
			const tag = typeof info.tag === "string" && info.tag !== "" ? info.tag : "element";
			let inner = tag;
			if (typeof info.signature === "string" && info.signature !== "") {
				const name = info.signature.slice(tag.length);
				if (name.startsWith("#") || name.startsWith(".")) inner += name;
			}
			if (typeof info.pinIndex === "number" && info.pinIndex > 0) inner = "#" + info.pinIndex + " " + inner;
			const room = CHIP_LABEL_MAX - 2;
			if (inner.length > room) inner = inner.slice(0, room - 1) + "…";
			return "<" + inner + ">";
		}
		/** Persistent per-document sticky notes (survives iframe remounts after file edits). */
		const pinsByAddress = new Map();
		/** Listeners notified when an inspect chip is serialized for sending. */
		const sendListeners = new Set();
		function emitSent() {
			for (const listener of [...sendListeners]) {
				try {
					listener();
				} catch (error) {
					console.error("[dsh-web-inspect] send listener failed", error);
				}
			}
		}
		/**
		 * Selector behind each composer chip label, newest wins. The host renders
		 * composer chips itself (only `title` reaches the DOM), so hovering a chip
		 * resolves its preview element through this map.
		 */
		const chipSelectors = new Map();
		const CHIP_SELECTORS_MAX = 64;
		function rememberChipSelector(label, selector) {
			if (typeof label !== "string" || typeof selector !== "string" || selector === "") return;
			chipSelectors.delete(label);
			chipSelectors.set(label, selector);
			if (chipSelectors.size > CHIP_SELECTORS_MAX) chipSelectors.delete(chipSelectors.keys().next().value);
		}
		/** Cross-highlight bus: chip hover → every mounted preview body (selector or null). */
		const flashListeners = new Set();
		function emitFlash(selector) {
			for (const listener of [...flashListeners]) {
				try {
					listener(typeof selector === "string" && selector !== "" ? selector : null);
				} catch (error) {
					console.error("[dsh-web-inspect] flash listener failed", error);
				}
			}
		}
		/** Write text to the clipboard; resolves to whether it worked. */
		function copyText(text) {
			try {
				const clipboard = window.navigator === undefined ? null : window.navigator.clipboard;
				if (clipboard !== null && clipboard !== undefined && typeof clipboard.writeText === "function") {
					return clipboard.writeText(text).then(() => true, () => false);
				}
			} catch (error) {
				/* fall through */
			}
			return Promise.resolve(false);
		}
		/** Parent-document popover showing the full context behind one chip. */
		let contextPopover = null;
		let popoverReturnFocus = null;
		function closeContextPopover() {
			if (contextPopover === null) return;
			contextPopover.remove();
			contextPopover = null;
			document.removeEventListener("keydown", onContextPopoverKey, true);
			emitFlash(null);
			const back = popoverReturnFocus;
			popoverReturnFocus = null;
			if (back !== null && back.isConnected === true && typeof back.focus === "function") {
				try {
					back.focus({ preventScroll: true });
				} catch (error) {
					/* ignore */
				}
			}
		}
		function onContextPopoverKey(event) {
			if (event.key !== "Escape" || contextPopover === null) return;
			event.stopPropagation();
			event.preventDefault();
			closeContextPopover();
		}
		/**
		 * Open the context popover.
		 * @param markdown - full context block.
		 * @param label - chip label.
		 * @param t - locale lookup.
		 * @param options - `{ sent: true }` when opened from a sent bubble (the
		 * model already received it), otherwise the composer draft wording.
		 */
		function openContextPopover(markdown, label, t, options) {
			if (typeof document === "undefined") return;
			closeContextPopover();
			const sent = options !== undefined && options !== null && options.sent === true;
			const selector = selectorFromMarkdown(markdown);
			popoverReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
			const root = document.createElement("div");
			root.className = "__dsh_web_inspect_pop";
			root.setAttribute("data-dsh-web-inspect-popover", label);
			const panel = document.createElement("div");
			panel.className = "__dsh_web_inspect_pop_panel";
			panel.setAttribute("role", "dialog");
			panel.setAttribute("aria-modal", "true");
			panel.setAttribute("aria-label", t("popoverTitle") + " " + label);
			const head = document.createElement("div");
			head.className = "__dsh_web_inspect_pop_head";
			const title = document.createElement("span");
			title.textContent = t("popoverTitle");
			const tag = document.createElement("code");
			tag.textContent = label;
			const actions = document.createElement("div");
			actions.className = "__dsh_web_inspect_pop_actions";
			const makeButton = (text, onClick) => {
				const button = document.createElement("button");
				button.type = "button";
				button.className = "__dsh_web_inspect_pop_btn";
				button.textContent = text;
				button.addEventListener("click", onClick);
				return button;
			};
			const makeCopy = (text, value) => {
				const button = makeButton(text, () => {
					copyText(value).then((ok) => {
						if (!ok || !button.isConnected) return;
						button.textContent = t("copied");
						button.dataset.done = "true";
						window.setTimeout(() => {
							if (!button.isConnected) return;
							button.textContent = text;
							delete button.dataset.done;
						}, 1400);
					});
				});
				return button;
			};
			if (selector !== "") actions.append(makeCopy(t("copySelector"), selector));
			actions.append(makeCopy(t("copyAll"), markdown));
			const close = makeButton(t("popoverClose"), () => closeContextPopover());
			close.classList.add("__dsh_web_inspect_pop_close");
			actions.append(close);
			head.append(title, tag, actions);
			const hint = document.createElement("div");
			hint.className = "__dsh_web_inspect_pop_hint";
			hint.textContent = sent ? t("popoverHintSent") : t("popoverHint");
			const comment = commentFromMarkdown(markdown);
			let noteRow = null;
			if (comment !== "") {
				noteRow = document.createElement("div");
				noteRow.className = "__dsh_web_inspect_pop_note";
				const noteBadge = document.createElement("span");
				noteBadge.className = "__dsh_web_inspect_pop_note_tag";
				noteBadge.textContent = t("popoverNoteLabel");
				const noteText = document.createElement("span");
				noteText.textContent = comment;
				noteRow.append(noteBadge, noteText);
			}
			const body = document.createElement("pre");
			body.className = "__dsh_web_inspect_pop_body";
			body.textContent = markdown;
			if (noteRow !== null) panel.append(head, hint, noteRow, body);
			else panel.append(head, hint, body);
			root.append(panel);
			root.addEventListener("pointerdown", (event) => {
				if (event.target === root) closeContextPopover();
			});
			document.body.appendChild(root);
			contextPopover = root;
			document.addEventListener("keydown", onContextPopoverKey, true);
			if (selector !== "") emitFlash(selector);
			try {
				close.focus({ preventScroll: true });
			} catch (error) {
				/* ignore */
			}
		}
		/**
		 * Insert one atomic reference chip into a session's composer.
		 * The chip label is the short tag text; the full Markdown travels inside `ref`
		 * and is expanded by our registered `codec.serialize` at submit time.
		 * @param ctx - plugin context.
		 * @param sessionId - target session.
		 * @param actions - the slot's InputActions (used only for captureInsertion()).
		 * @param markdown - full context block.
		 * @param label - short chip label, e.g. `<div>`.
		 * @returns whether the chip was inserted.
		 */
		function insertReferenceChip(ctx, sessionId, actions, markdown, label, pinId) {
			if (typeof sessionId !== "string" || sessionId === "") return false;
			if (typeof markdown !== "string" || markdown === "") return false;
			const chipLabel = typeof label === "string" && label !== "" ? label : "<element>";
			try {
				const scope = ctx.sessions.scope(sessionId);
				const conversation = scope === undefined || scope === null ? undefined : scope.get("conversation");
				const input = conversation === undefined || conversation === null ? undefined : conversation.input.for(scope);
				if (input === undefined || input === null || typeof input.insertReference !== "function") return false;
				if (actions === undefined || actions === null || typeof actions.captureInsertion !== "function") return false;
				const reference = {
					source: TRIGGER_SOURCE,
					ref: encodeChipRef(markdown, chipLabel, pinId),
					label: chipLabel,
					appearance: "file",
					clipboardText: chipLabel
				};
				const captureSpan = () => {
					const span = actions.captureInsertion();
					if (span === undefined || span === null) return null;
					const composerFocused = typeof document !== "undefined" && document.activeElement?.closest?.("[data-composer-input]") !== null;
					const endOffset = typeof input.projection?.detectText === "string" ? input.projection.detectText.length : null;
					if (!composerFocused && endOffset !== null && endOffset > 0 && span.start === 0 && span.end === 0) {
						return { ...span, start: endOffset, end: endOffset };
					}
					return span;
				};
				const first = captureSpan();
				if (first !== null && input.insertReference(reference, first) === true) return true;
				const retry = captureSpan();
				return retry !== null && input.insertReference(reference, retry) === true;
			} catch (error) {
				console.warn("[dsh-web-inspect] insertReference failed", error);
				return false;
			}
		}
		/**
		 * Register our InputTriggerSource: makes chips openable (popover) and serializable
		 * (full Markdown at send time). Without a codec the host refuses to send chips.
		 * @param ctx - plugin context.
		 * @returns disposer from the trigger service.
		 */
		function registerInspectTriggerSource(ctx) {
			const t = ctx.locale.bind(NS);
			const source = {
				trigger: TRIGGER_CHAR,
				name: TRIGGER_SOURCE,
				order: 500,
				showGroupTitle: false,
				candidates: async () => [],
				onPick: () => "handled",
				openReference: (_session, reference) => {
					const decoded = decodeChipRef(reference === null || reference === undefined ? undefined : reference.ref);
					if (decoded === undefined) return false;
					rememberChipSelector(decoded.label, selectorFromMarkdown(decoded.markdown));
					openContextPopover(decoded.markdown, decoded.label, t, { sent: false });
					return true;
				},
				codec: {
					clipboardText: (ref) => {
						const decoded = decodeChipRef(ref);
						return decoded === undefined ? "" : decoded.label;
					},
					serialize: async (ref) => {
						const decoded = decodeChipRef(ref);
						if (decoded === undefined) throw new Error("dsh-web-inspect: unknown chip reference");
						inspectStore.set(false);
						emitSent();
						return "\n\n" + wrapContextForWire(decoded.markdown) + "\n\n";
					}
				}
			};
			return ctx.inputTriggers.registerSource(source);
		}
		//#endregion

		//#region sent-bubble folding (UserText rule + node component)
		/**
		 * Wrap the full context in machine-readable boundaries for the wire.
		 * The human-readable quote line stays first (so chat titles / previews read
		 * well); the opening sentinel moves to its own line right after it and the
		 * closing sentinel goes last. The model still receives the untouched
		 * Markdown between the comments.
		 * @param markdown - full context block.
		 * @returns text that is written into the sent message.
		 */
		function wrapContextForWire(markdown) {
			const newline = markdown.indexOf("\n");
			const head = newline === -1 ? markdown : markdown.slice(0, newline);
			const rest = newline === -1 ? "" : markdown.slice(newline + 1);
			const body = rest === "" ? "" : rest + "\n";
			return head + "\n" + WIRE_OPEN + "\n" + body + WIRE_CLOSE;
		}
		/**
		 * Derive the bubble chip label (`<h1#doc-title>`) from the context Markdown.
		 * @param markdown - full context block (new or legacy format).
		 * @returns short label, at most CHIP_LABEL_MAX chars.
		 */
		function chipLabelFromMarkdown(markdown) {
			let signature = "";
			let pinPrefix = "";
			try {
				const pinMatch = /^ {0,3}> Element #(\d+):/u.exec(markdown);
				if (pinMatch !== null) pinPrefix = "#" + pinMatch[1] + " ";
				// Current format: `(<signature>, <w>×<h>)` — the last parenthesised group.
				// Legacy (Chinese) format: `（<signature>，…）`.
				const match = /\(([^()\r\n]+?),\s*\d+×\d+\)/u.exec(markdown) ?? /（([^，()\r\n]+)[，)]/u.exec(markdown);
				if (match !== null) signature = match[1].trim();
			} catch (error) {
				signature = "";
			}
			const tag = pinPrefix + (signature === "" ? "element" : signature);
			const room = CHIP_LABEL_MAX - 2;
			const inner = tag.length > room ? tag.slice(0, room - 1) + "…" : tag;
			return "<" + inner + ">";
		}
		/**
		 * Earliest closing hint line at or after `from` — the block end for plain
		 * (sentinel-free) contexts. Both the current English line and the legacy
		 * Chinese one are accepted so old messages keep folding.
		 * @param text - complete original user text.
		 * @param from - offset the block starts at.
		 * @returns position and length of the footer, or undefined.
		 */
		function footerOf(text, from) {
			let best;
			for (const footer of CONTEXT_FOOTERS) {
				const index = text.indexOf(footer, from);
				if (index === -1) continue;
				if (best === undefined || index < best.index) best = { index, length: footer.length };
			}
			return best;
		}
		/**
		 * Find context blocks in original message text (half-open UTF-16 offsets).
		 * Understands both the sentinel format and the legacy plain-Markdown format.
		 * @param text - complete original user text.
		 * @returns ordered nonempty ranges with decoded Markdown and label.
		 */
		function inspectRangesOf(text) {
			const ranges = [];
			const used = [];
			const sentinels = [
				{ open: WIRE_OPEN, close: WIRE_CLOSE },
				{ open: WIRE_OPEN_LEGACY, close: WIRE_CLOSE_LEGACY },
				{ open: WIRE_OPEN_LEGACY_ELEMENT, close: WIRE_CLOSE_LEGACY_ELEMENT }
			];
			for (const sentinel of sentinels) {
				let from = 0;
				for (;;) {
					const open = text.indexOf(sentinel.open, from);
					if (open === -1) break;
					const close = text.indexOf(sentinel.close, open + sentinel.open.length);
					if (close === -1) break;
					const end = close + sentinel.close.length;
					const inner = text.slice(open + sentinel.open.length, close).replace(/^\r?\n/u, "").replace(/\r?\n$/u, "").trim();
					// The wire starts with a human-readable quote line, then the open
					// sentinel on its own line; pull that line into the folded node.
					const openLineStart = text.lastIndexOf("\n", open - 1) + 1;
					const prevLineStart = openLineStart === 0 ? 0 : text.lastIndexOf("\n", openLineStart - 2) + 1;
					const prevLine = openLineStart === 0 ? "" : text.slice(prevLineStart, openLineStart - 1);
					const readable = CONTEXT_START.test(prevLine);
					const start = readable ? prevLineStart : open;
					const markdown = inner === "" ? prevLine : readable ? prevLine + "\n" + inner : inner;
					const prevEnd = ranges.length === 0 ? -1 : ranges[ranges.length - 1].end;
					if (start > prevEnd) {
						ranges.push({ start, end, markdown, label: chipLabelFromMarkdown(markdown), kind: "sentinel" });
						used.push([start, end]);
					}
					from = end;
				}
			}
			for (const match of text.matchAll(CONTEXT_START_GLOBAL)) {
				const start = match.index;
				if (used.some(([low, high]) => start >= low && start < high)) continue;
				const footer = footerOf(text, start);
				if (footer === undefined) continue;
				const end = footer.index + footer.length;
				if (used.some(([low, high]) => start < high && end > low)) continue;
				const markdown = text.slice(start, end);
				ranges.push({ start, end, markdown, label: chipLabelFromMarkdown(markdown), kind: "legacy" });
			}
			ranges.sort((left, right) => left.start - right.start);
			// A mixed-format edit can leave overlapping candidates; keep the leftmost.
			const merged = [];
			for (const range of ranges) {
				if (merged.length > 0 && range.start < merged[merged.length - 1].end) continue;
				merged.push(range);
			}
			return merged;
		}
		/** Fold context blocks in sent user text; surrounding blank lines collapse to one space. */
		const inspectUserTextRule = {
			id: USER_TEXT_RULE_ID,
			// Must outrank @deepseek-ai/dsh-message-quotes quoteRule (order -10): on
			// the readable wire line both candidates can start at 0, and the host
			// runs rules in ascending order so the first traversal wins the tie.
			order: -20,
			match(text, from) {
				const ranges = inspectRangesOf(text);
				for (const range of ranges) {
					for (const start of [range.start - 2, range.start, range.end]) {
						if (start < from) continue;
						if (start === range.start) {
							return {
								id: USER_TEXT_RULE_ID,
								start,
								end: range.end,
								data: { label: range.label, markdown: range.markdown, kind: range.kind }
							};
						}
						if (text.slice(start, start + 2) === "\n\n") return { id: "text", start, end: start + 2, data: { text: "\n\n", display: " " } };
					}
				}
				return undefined;
			}
		};
		/** Small tag glyph for a folded sent-bubble chip. */
		function ChipGlyph() {
			return jsxs("svg", {
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				children: [
					jsx("path", { d: "M6.2 4 2.4 8l3.8 4", stroke: "currentColor", strokeWidth: "1.4", strokeLinecap: "round", strokeLinejoin: "round" }),
					jsx("path", { d: "M9.8 4l3.8 4-3.8 4", stroke: "currentColor", strokeWidth: "1.4", strokeLinecap: "round", strokeLinejoin: "round" })
				]
			});
		}
		/** Sent-bubble node: chip label that expands the original context on click. */
		function InspectUserText(props) {
			const node = props !== null && props !== undefined ? props.node : undefined;
			const data = node !== null && node !== undefined && typeof node === "object" && node.data !== null && typeof node.data === "object" ? node.data : {};
			const label = typeof data.label === "string" && data.label !== "" ? data.label : "<element>";
			const markdown = typeof data.markdown === "string" ? data.markdown : "";
			const t = typeof props.t === "function" ? props.t : (key) => key;
			const onActivate = () => openContextPopover(markdown, label, t, { sent: true });
			const onHighlight = () => {
				const selector = selectorFromMarkdown(markdown);
				if (selector !== "") emitFlash(selector);
			};
			const onClear = () => {
				if (contextPopover === null) emitFlash(null);
			};
			return jsxs("button", {
				type: "button",
				className: "__dsh_web_inspect_bchip",
				title: label,
				"data-dsh-web-inspect-chip": label,
				onPointerDown: (event) => {
					event.preventDefault();
				},
				onMouseEnter: onHighlight,
				onFocus: onHighlight,
				onMouseLeave: onClear,
				onBlur: onClear,
				onClick: onActivate,
				children: [jsx(ChipGlyph, {}), jsx("span", { children: label })]
			});
		}
		//#endregion

		//#region components
		/** Return focus from the preview iframe back to the session composer so the user can type right away. */
		function focusComposer(ctx, sessionId) {
			if (typeof window === "undefined") return;
			try {
				window.focus();
			} catch (error) {
				/* ignore */
			}
			const attempt = () => {
				if (typeof sessionId === "string" && sessionId !== "") {
					try {
						const scope = ctx.sessions.scope(sessionId);
						const conversation = scope === undefined || scope === null ? undefined : scope.get("conversation");
						const input = conversation === undefined || conversation === null ? undefined : conversation.input.for(scope);
						if (input !== undefined && input !== null && typeof input.editor?.focus === "function") {
							input.editor.focus();
							return;
						}
					} catch (error) {
						/* fall back to DOM focus */
					}
				}
				try {
					const el = typeof document === "undefined" ? null : document.querySelector("[data-composer-input]");
					if (el !== null && typeof el.focus === "function") el.focus({ preventScroll: true });
				} catch (error) {
					/* ignore */
				}
			};
			if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(attempt);
			else attempt();
		}
		/** True when a keyboard event originates from a text input or editable area. */
		function isEditableTarget(target) {
			if (target === null || target === undefined || typeof target !== "object") return false;
			if (target.isContentEditable === true) return true;
			const tag = typeof target.tagName === "string" ? target.tagName.toUpperCase() : "";
			return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
		}
		/** Delegate hover on composer ReferenceChips so they cross-highlight the preview element. */
		function installComposerChipHover() {
			if (typeof document === "undefined") return () => {};
			let activeChip = null;
			const onOver = (event) => {
				const target = event.target;
				const chip = target !== null && typeof target.closest === "function" ? target.closest(COMPOSER_CHIP) : null;
				if (chip === activeChip) return;
				activeChip = chip;
				if (chip === null) {
					if (contextPopover === null) emitFlash(null);
					return;
				}
				const label = chip.getAttribute("title") || "";
				const selector = chipSelectors.get(label);
				if (typeof selector === "string" && selector !== "") emitFlash(selector);
			};
			const onOut = (event) => {
				if (activeChip === null) return;
				const related = event.relatedTarget;
				if (related !== null && activeChip.contains(related)) return;
				activeChip = null;
				if (contextPopover === null) emitFlash(null);
			};
			document.addEventListener("mouseover", onOver, true);
			document.addEventListener("mouseout", onOut, true);
			return () => {
				document.removeEventListener("mouseover", onOver, true);
				document.removeEventListener("mouseout", onOut, true);
				activeChip = null;
			};
		}
		/** Small inline glyph for the toggle button (no icon package dependency). */
		function CrosshairGlyph() {
			return jsxs("svg", {
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				children: [
					jsx("circle", { cx: "8", cy: "8", r: "4.25", stroke: "currentColor", strokeWidth: "1.4" }),
					jsx("path", { d: "M8 1v3M8 12v3M1 8h3M12 8h3", stroke: "currentColor", strokeWidth: "1.4", strokeLinecap: "round" })
				]
			});
		}
		/**
		 * Header action: toggle inspect mode for HTML previews.
		 * @param props - slot owner props (`absolutePath`) plus locale `t`.
		 */
		function InspectToggleAction(props) {
			const on = useInspectEnabled();
			const pinCount = usePinCount();
			const t = typeof props.t === "function" ? props.t : (key) => key;
			const path = typeof props.absolutePath === "string" ? props.absolutePath : "";
			const prevPathRef = react.useRef(path);
			const lower = path.toLowerCase();
			const isHtml = lower.endsWith(".html") || lower.endsWith(".htm");
			// The header is the only slot that knows the real path; remember it for the
			// context block (the body slot only sees the resource address). Also reset
			// inspect mode when switching to another document tab.
			react.useEffect(() => {
				rememberDocumentPath(path);
				if (prevPathRef.current !== path) {
					prevPathRef.current = path;
					inspectStore.set(false);
				}
			}, [path]);
			// Global shortcut (Alt+Shift+C) toggles inspect mode while an HTML preview is active.
			react.useEffect(() => {
				if (!isHtml) return undefined;
				const onKeyDown = (event) => {
					if (contextPopover !== null) return;
					if (!isToggleShortcut(event)) return;
					event.preventDefault();
					inspectStore.set(!inspectStore.get());
				};
				window.addEventListener("keydown", onKeyDown);
				return () => window.removeEventListener("keydown", onKeyDown);
			}, [isHtml]);
			if (!isHtml) return null;
			return jsxs("button", {
				type: "button",
				className: "__dsh_web_inspect_toggle",
				"data-on": on ? "true" : "false",
				"aria-pressed": on,
				"aria-label": on ? t("toggleOn") : t("toggle"),
				title: on ? t("toggleOnTitle") : t("toggleTitle"),
				onPointerDown: (event) => {
					event.preventDefault();
				},
				onClick: () => {
					inspectStore.set(!inspectStore.get());
				},
				children: [
					jsx(CrosshairGlyph, {}),
					pinCount > 0 ? jsx("span", { className: "__dsh_web_inspect_toggle_badge", children: String(pinCount) }) : null
				]
			});
		}
		/**
		 * Preview body: renders the source in a sandboxed iframe with an opaque
		 * origin. The inspector runtime is injected into the document itself
		 * (see INSPECT_RUNTIME_TAG) and reports back over postMessage, so the
		 * parent never reads `contentDocument` and page scripts stay isolated
		 * from the app origin.
		 * @param props - keyed body owner props plus injected helpers and locale `t`.
		 */
		function InspectHtmlBody(props) {
			const t = typeof props.t === "function" ? props.t : (key) => key;
			const enabled = useInspectEnabled();
			const address = typeof props.resourceAddress === "string" ? props.resourceAddress : "";
			const frameRef = react.useRef(null);
			const readyRef = react.useRef(false);
			const enabledRef = react.useRef(enabled);
			const propsRef = react.useRef(props);
			propsRef.current = props;
			const scrollPosRef = react.useRef({ x: 0, y: 0 });
			const noticeTimerRef = react.useRef(null);
			const [html, setHtml] = react.useState(null);
			const [notice, setNotice] = react.useState(null);
			const [pins, setPins] = react.useState(() => pinsByAddress.get(address) ?? []);
			const pinsRef = react.useRef(pins);
			pinsRef.current = pins;
			const pinSaveRef = react.useRef(null);
			const showNotice = react.useCallback((next, autoClearMs) => {
				if (noticeTimerRef.current !== null) {
					window.clearTimeout(noticeTimerRef.current);
					noticeTimerRef.current = null;
				}
				setNotice(next);
				if (next !== null && typeof autoClearMs === "number" && autoClearMs > 0) {
					noticeTimerRef.current = window.setTimeout(() => {
						noticeTimerRef.current = null;
						setNotice(null);
					}, autoClearMs);
				}
			}, []);
			/** Send one message to the runtime inside the preview iframe. */
			const postToFrame = react.useCallback((type, payload) => {
				const frame = frameRef.current;
				if (frame === null) return;
				try {
					const win = frame.contentWindow;
					if (win === null) return;
					win.postMessage({ source: MESSAGE_SOURCE, type, payload: payload === undefined ? null : payload }, "*");
				} catch (error) {
					/* iframe not ready yet; the runtime announces itself later */
				}
			}, []);
			/** Tell the runtime (inside the iframe) whether inspect mode is on. */
			const postMode = react.useCallback((nextEnabled) => {
				postToFrame(nextEnabled ? "enable" : "disable");
			}, [postToFrame]);
			const syncPinsToFrame = react.useCallback((list) => {
				postToFrame("syncPins", {
					pins: list.map((pin) => ({
						id: pin.id,
						index: pin.index,
						selector: pin.selector,
						signature: pin.signature,
						comment: pin.comment,
						relX: pin.relX,
						relY: pin.relY,
						inserted: pin.inserted === true
					}))
				});
			}, [postToFrame]);
			const pushLocaleToFrame = react.useCallback(() => {
				const lt = propsRef.current.t;
				if (typeof lt !== "function") return;
				postToFrame("locale", {
					notePlaceholder: lt("notePlaceholder"),
					noteSave: lt("noteSave"),
					noteUpdate: lt("noteUpdate"),
					noteInsert: lt("noteInsert"),
					noteCancel: lt("noteCancel"),
					noteDelete: lt("noteDelete"),
					noteEmpty: lt("noteEmpty")
				});
			}, [postToFrame]);
			const updatePins = react.useCallback((updater) => {
				const currentAddress = typeof propsRef.current.resourceAddress === "string" ? propsRef.current.resourceAddress : "";
				const next = typeof updater === "function" ? updater(pinsRef.current) : updater;
				pinsRef.current = next;
				if (currentAddress !== "") {
					if (next.length > 0) pinsByAddress.set(currentAddress, next);
					else pinsByAddress.delete(currentAddress);
				}
				inspectStore.setPinCount(next.length);
				setPins(next);
				if (readyRef.current) syncPinsToFrame(next);
			}, [syncPinsToFrame]);
			react.useEffect(() => {
				inspectStore.setPinCount(pins.length);
			}, [pins.length]);
			react.useEffect(() => {
				const content = propsRef.current.content;
				if (content === null || content === undefined) {
					setHtml(null);
					return;
				}
				let source = null;
				try {
					if (content.kind === "bytes") source = new TextDecoder("utf-8").decode(content.data);
					else if (content.kind === "text") source = content.text;
				} catch (error) {
					source = null;
				}
				setHtml(source);
			}, [props.content]);
			// Switching to a different file resets scroll memory, inspect mode and loads that file's pins.
			const prevAddressRef = react.useRef(address);
			react.useEffect(() => {
				if (prevAddressRef.current !== address) {
					prevAddressRef.current = address;
					scrollPosRef.current = { x: 0, y: 0 };
					inspectStore.set(false);
					const restored = pinsByAddress.get(address) ?? [];
					pinsRef.current = restored;
					setPins(restored);
					inspectStore.setPinCount(restored.length);
				}
			}, [address]);
			// Clean up timers and inspect mode when this preview body unmounts.
			react.useEffect(() => () => {
				if (noticeTimerRef.current !== null) {
					window.clearTimeout(noticeTimerRef.current);
					noticeTimerRef.current = null;
				}
				inspectStore.set(false);
				inspectStore.setPinCount(0);
			}, []);
			enabledRef.current = enabled;
			react.useEffect(() => {
				readyRef.current = false;
			}, [html]);
			react.useEffect(() => {
				if (!readyRef.current) return;
				postMode(enabled);
			}, [enabled, postMode]);
			// The runtime announces `ready` from inside the document; a document CSP
			// that blocks inline scripts never reports, so surface that explicitly.
			react.useEffect(() => {
				if (!enabled || html === null) return undefined;
				const timer = window.setTimeout(() => {
					if (readyRef.current) return;
					showNotice({ tone: "error", text: propsRef.current.t("runtimeBlocked") });
				}, 2500);
				return () => window.clearTimeout(timer);
			}, [enabled, html, showNotice]);
			// Clear sticky CSP errors when exiting inspect mode; let transient ok notices finish.
			react.useEffect(() => {
				if (!enabled) {
					setNotice((prev) => (prev !== null && prev.tone === "error" ? null : prev));
				}
			}, [enabled]);
			// Forward cross-highlight requests (from hovering chips or opening the popover).
			react.useEffect(() => {
				const onFlash = (selector) => {
					if (!readyRef.current) return;
					if (selector === null) postToFrame("unflash");
					else postToFrame("flash", { selector });
				};
				flashListeners.add(onFlash);
				return () => {
					flashListeners.delete(onFlash);
				};
			}, [postToFrame]);
			// After the user sends the message, clear the inserted pins from the preview.
			react.useEffect(() => {
				const onSent = () => {
					updatePins((prev) => prev.filter((pin) => pin.inserted !== true));
				};
				sendListeners.add(onSent);
				return () => {
					sendListeners.delete(onSent);
				};
			}, [updatePins]);
			// Keyboard handling from the parent realm while inspect mode is active:
			// Escape always exits; ArrowUp/ArrowDown/Enter forward to the runtime when
			// focus is not inside an editable field.
			react.useEffect(() => {
				if (!enabled) return undefined;
				const onKeyDown = (event) => {
					if (contextPopover !== null) return;
					if (event.key === "Escape") {
						event.preventDefault();
						inspectStore.set(false);
						return;
					}
					if ((event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "Enter") && !isEditableTarget(event.target)) {
						event.preventDefault();
						postToFrame("key", { key: event.key, shiftKey: event.shiftKey === true });
					}
				};
				window.addEventListener("keydown", onKeyDown);
				return () => window.removeEventListener("keydown", onKeyDown);
			}, [enabled, postToFrame]);
			/** Insert one described element / sticky note into the session composer (never submits). */
			const insertOneContext = react.useCallback((info) => {
				const current = propsRef.current;
				const currentAddress = typeof current.resourceAddress === "string" ? current.resourceAddress : "";
				const provenance = provenanceOf(currentAddress);
				const chipLabel = chipLabelOf(info);
				const sessionId = typeof current.sessionId === "string" && current.sessionId !== "" ? current.sessionId : sessionIdOfAddress(currentAddress);
				const selector = typeof info?.selector === "string" ? info.selector : "";
				const chipMarkdown = formatContextMarkdown({ ...info, ...provenance }, { footer: false });
				const fallbackMarkdown = formatContextMarkdown({ ...info, ...provenance }, { footer: true });
				const wireFallback = wrapContextForWire(fallbackMarkdown);
				const insertChip = typeof current.insertChip === "function" ? current.insertChip : () => false;
				const insertContext = typeof current.insertContext === "function" ? current.insertContext : () => false;
				const draftText = typeof current.draftText === "function" ? current.draftText : () => "";
				const actions = current.inputActions;
				let inserted = false;
				let chipMode = false;
				if (sessionId !== null && actions !== undefined && actions !== null) {
					try {
						inserted = insertChip(sessionId, actions, chipMarkdown, chipLabel, info.pinId) === true;
						chipMode = inserted;
					} catch (error) {
						inserted = false;
						chipMode = false;
					}
					if (!inserted) {
						try {
							inserted = actions.insertQuote(chipMarkdown) === true;
							chipMode = inserted;
						} catch (error) {
							inserted = false;
							chipMode = false;
						}
					}
					if (!inserted) {
						let existing = "";
						try {
							existing = draftText(sessionId);
						} catch (error) {
							existing = "";
						}
						const separator = typeof existing === "string" && existing.trim() !== "" ? "\n\n" : "";
						try {
							inserted = actions.insertText(separator + wireFallback, actions.captureInsertion()) === true;
						} catch (error) {
							inserted = false;
						}
						if (!inserted) {
							try {
								inserted = actions.insertText(separator + wireFallback, actions.captureInsertion()) === true;
							} catch (error) {
								inserted = false;
							}
						}
					}
				}
				if (!inserted && sessionId !== null) {
					try {
						inserted = insertContext(sessionId, wireFallback) === true;
					} catch (error) {
						inserted = false;
					}
				}
				if (inserted) rememberChipSelector(chipLabel, selector);
				return { inserted, chipMode, chipLabel, chipMarkdown, sessionId, fallbackMarkdown };
			}, []);
			const clearAllPins = react.useCallback(() => {
				for (const pin of pinsRef.current) livePinMarkdown.delete(pin.id);
				updatePins([]);
			}, [updatePins]);
			pinSaveRef.current = (payload) => {
				if (payload === null || typeof payload !== "object") return;
				const current = propsRef.current;
				const pinId = typeof payload.pinId === "string" && payload.pinId !== "" ? payload.pinId : "pin-" + Date.now();
				const pinIndex = typeof payload.pinIndex === "number" && payload.pinIndex > 0 ? payload.pinIndex : pinsRef.current.length + 1;
				const comment = typeof payload.comment === "string" ? payload.comment.trim() : "";
				const existingPin = pinsRef.current.find((item) => item.id === pinId);
				const record = {
					id: pinId,
					index: pinIndex,
					selector: typeof payload.selector === "string" ? payload.selector : "",
					signature: typeof payload.signature === "string" ? payload.signature : "",
					comment,
					relX: typeof payload.relX === "number" ? payload.relX : 0.85,
					relY: typeof payload.relY === "number" ? payload.relY : 0.25,
					inserted: false,
					info: payload
				};
				const upsert = (prev, insertedFlag) => {
					const exists = prev.some((item) => item.id === pinId);
					const nextItem = { ...record, inserted: insertedFlag };
					const next = exists ? prev.map((item) => (item.id === pinId ? nextItem : item)) : [...prev, nextItem];
					next.sort((a, b) => a.index - b.index);
					return next;
				};
				const currentAddress = typeof current.resourceAddress === "string" ? current.resourceAddress : "";
				const chipLabel = chipLabelOf({ ...payload, pinIndex });
				const updatedMarkdown = formatContextMarkdown({ ...payload, ...provenanceOf(currentAddress), pinIndex, comment }, { footer: false });
				// Re-editing an already-inserted pin updates its chip payload in place (no duplicate chip).
				if (existingPin !== undefined && existingPin.inserted === true) {
					livePinMarkdown.set(pinId, updatedMarkdown);
					updatePins((prev) => upsert(prev, true));
					showNotice({ tone: "ok", text: current.t("chipUpdated").replace("{tag}", chipLabel) }, NOTICE_MS);
					return;
				}
				// Every new comment immediately inserts into the composer while keeping inspect mode active for multi-commenting.
				const result = insertOneContext({ ...payload, pinId, pinIndex, comment });
				if (result.inserted) {
					livePinMarkdown.set(pinId, result.chipMarkdown);
					updatePins((prev) => upsert(prev, true));
					const message = result.chipMode ? current.t("chipInserted").replace("{tag}", result.chipLabel) : current.t("inserted");
					showNotice({ tone: "ok", text: message }, NOTICE_MS);
				} else {
					updatePins((prev) => upsert(prev, false));
					showNotice({ tone: "error", text: current.t("insertFailed") }, NOTICE_MS + 1400);
					copyText(result.fallbackMarkdown);
				}
			};
			react.useEffect(() => {
				const onMessage = (event) => {
					const frame = frameRef.current;
					if (frame === null || event.source !== frame.contentWindow) return;
					const data = event.data;
					if (data === null || typeof data !== "object" || data.source !== MESSAGE_SOURCE) return;
					if (data.type === "ready") {
						readyRef.current = true;
						setNotice((prev) => (prev !== null && prev.tone === "error" ? null : prev));
						pushLocaleToFrame();
						postMode(enabledRef.current);
						if (pinsRef.current.length > 0) syncPinsToFrame(pinsRef.current);
						const pos = scrollPosRef.current;
						if (pos.x !== 0 || pos.y !== 0) postToFrame("restoreScroll", pos);
						return;
					}
					if (data.type === "scroll" && data.payload !== null && typeof data.payload === "object") {
						const x = Number(data.payload.x);
						const y = Number(data.payload.y);
						if (isFinite(x) && isFinite(y)) scrollPosRef.current = { x, y };
						return;
					}
					if (data.type === "pinSave") {
						const handler = pinSaveRef.current;
						if (handler !== null) handler(data.payload);
						return;
					}
					if (data.type === "pinDelete" && data.payload !== null && typeof data.payload === "object") {
						const id = data.payload.id;
						if (typeof id === "string") updatePins((prev) => prev.filter((item) => item.id !== id));
						return;
					}
					if (data.type === "exit") {
						inspectStore.set(false);
						return;
					}
					if (data.type === "error") {
						showNotice({ tone: "error", text: propsRef.current.t("runtimeBlocked") });
					}
				};
				window.addEventListener("message", onMessage);
				return () => window.removeEventListener("message", onMessage);
			}, [postMode, postToFrame, pushLocaleToFrame, showNotice, syncPinsToFrame, updatePins]);
			// Render the iframe only once the source is known, so the sandboxed
			// document is created with its final `srcdoc` in one navigation. A
			// sandboxed `srcdoc` frame that first mounts empty and only later gets
			// its attribute filled may drop that follow-up navigation, leaving a
			// blank preview; remounting per source change keeps the load reliable.
			if (html === null) return null;
			const srcdoc = buildInspectSrcdoc(html);
			const hasPins = pins.length > 0;
			const showPill = enabled || notice !== null || hasPins;
			const pillInteractive = hasPins && (notice === null || notice.tone !== "error");
			const pillTone = notice !== null ? notice.tone : hasPins ? "pins" : "hint";
			const pillText =
				notice !== null
					? notice.text
					: hasPins
						? t("pinCountDone").replace("{n}", String(pins.length))
						: t("hint");
			return jsxs("div", {
				className: "__dsh_web_inspect_frame_wrap",
				"data-inspecting": enabled ? "true" : "false",
				children: [
					jsx("iframe", {
						key: contentSignatureOf(html),
						ref: frameRef,
						className: "__dsh_web_inspect_frame",
						title: t("frame"),
						sandbox: FRAME_SANDBOX,
						srcDoc: srcdoc,
						"data-dsh-web-inspect-frame": true,
						onLoad: () => {
							// Push the current mode once loaded, but do NOT mark `readyRef` here:
							// a page whose CSP blocks inline scripts still fires `load`, and only
							// the runtime's own `ready` postMessage proves inspection is alive.
							postMode(enabledRef.current);
						}
					}),
					showPill
						? jsxs("div", {
								className: "__dsh_web_inspect_pill",
								role: "status",
								"aria-live": "polite",
								"data-tone": pillTone,
								"data-interactive": pillInteractive ? "true" : "false",
								children: [
									jsx("span", { children: pillText }),
									pillInteractive
										? jsxs("div", {
												className: "__dsh_web_inspect_pill_actions",
												children: [
													jsx("button", {
														type: "button",
														className: "__dsh_web_inspect_pill_btn",
														"data-dsh-web-inspect-clear-pins": "true",
														onClick: clearAllPins,
														children: t("clearNotes")
													})
												]
											})
										: null
								]
							})
						: null
				]
			});
		}

		//#endregion

		//#region plugin
		/** Services this browser half waits for. */
		const inject = ["slots", "locale", "sessions", "documentPreviews", "inputTriggers", "uiConversation"];
		/**
		 * Register dictionaries, the HTML renderer override, its body and the header toggle.
		 * @param ctx - client root context.
		 */
		function apply(ctx) {
			const t = ctx.locale.bind(NS);
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-web-inspect: dictionaries");
			ctx.effect(() => registerInspectTriggerSource(ctx), "dsh-web-inspect: reference chip source");
			ctx.effect(() => ctx.uiConversation.userText.register(inspectUserTextRule), "dsh-web-inspect: user text rule");
			ctx.effect(() => installComposerChipHover(), "dsh-web-inspect: composer chip hover");
			ctx.slots.inject("conversation.user.text.node", () => ctx.slots.register({
				name: "conversation.user.text.node",
				key: USER_TEXT_RULE_ID,
				priority: 100,
				locale: NS
			}, InspectUserText));
			ctx.effect(() => ctx.documentPreviews.register({
				id: RENDERER_ID,
				extensions: ["html", "htm"],
				priority: "extension",
				title: () => t("title"),
				loading: "bytes-complete",
				wrap: false
			}), "dsh-web-inspect: html renderer metadata");
			ctx.slots.inject("sidebar.right.tab.document", () => ctx.slots.register({
				name: "sidebar.right.tab.document",
				key: RENDERER_ID,
				locale: NS,
				inject: () => ({
					insertContext: (sessionId, markdown) => insertMarkdownIntoSession(ctx, sessionId, markdown),
					insertChip: (sessionId, actions, markdown, label, pinId) => insertReferenceChip(ctx, sessionId, actions, markdown, label, pinId),
					draftText: (sessionId) => sessionDraftTextOf(ctx, sessionId),
					focusComposer: (sessionId) => focusComposer(ctx, sessionId)
				})
			}, InspectHtmlBody));
			ctx.slots.inject("sidebar.right.tab.document.actions", () => ctx.slots.register({
				name: "sidebar.right.tab.document.actions",
				id: "dsh-web-inspect",
				locale: NS,
				order: 100
			}, InspectToggleAction));
		}
		//#endregion

		exports.apply = apply;
		exports.inject = inject;
		exports.name = "dsh-web-inspect";
		return module.exports;
	}
});
