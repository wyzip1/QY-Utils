<template>
  <div ref="rootRef" class="jodit-editor-host">
    <!-- Jodit 会在挂载点前插入自己的 .jodit-container 并隐藏挂载点，
         根元素保持不变，用来承接父组件传入的 class 与 style（height）。 -->
    <div ref="mountRef"></div>
  </div>
</template>

<script setup lang="ts">
import { Jodit } from "jodit";
import "jodit/es2021/jodit.min.css";
// Jodit 的 ESM 入口只内置基础插件集；按工具栏/粘贴需求显式注册（不使用 all.js，避免引入 class-span）
import "jodit/esm/plugins/paste/paste.js";
import "jodit/esm/plugins/paste-from-word/paste-from-word.js";
import "jodit/esm/plugins/justify/justify.js";
import "jodit/esm/plugins/indent/indent.js";
import "jodit/esm/plugins/fullsize/fullsize.js";
import "jodit/esm/plugins/hr/hr.js";
import "jodit/esm/plugins/clean-html/clean-html.js";
import "jodit/esm/plugins/copy-format/copy-format.js";
import { fixWordNumberedHeadings, isRichHtmlEmpty } from "@/utils/richText";

type JoditInstance = ReturnType<typeof Jodit.make>;

/**
 * 常用按钮子集。不配置 alignClasses、不启用 class-span 插件，避免导出 class。
 */
const TOOLBAR_BUTTONS: string[] = [
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "superscript",
  "subscript",
  "|",
  "ul",
  "ol",
  "outdent",
  "indent",
  "|",
  "fontsize",
  "fontfamily",
  "brush",
  "color",
  "|",
  "align",
  "|",
  "link",
  "table",
  "image",
  "hr",
  "|",
  "eraser",
  "copyformat",
  "|",
  "undo",
  "redo",
  "fullsize",
];

const rootRef = ref<HTMLDivElement>();
const mountRef = ref<HTMLDivElement>();

/** 与编辑器内容实时同步的 HTML；空内容统一归一化为空串。 */
const valueHtml = ref("");

let editor: JoditInstance | null = null;
let resizeObserver: ResizeObserver | null = null;
let resizeRaf: number | null = null;
let syncTimer: number | null = null;
let editorInputHandler: (() => void) | null = null;
let editorBlurHandler: (() => void) | null = null;

/** 空内容（空标签 / 空段落 / &nbsp; / 空白）归一化为空串，其余原样返回。 */
function normalizeEditorValue(raw: string): string {
  return isRichHtmlEmpty(raw) ? "" : raw;
}

/** 从 Jodit 读取最新值并同步到 valueHtml。 */
function syncValue(): void {
  if (!editor || editor.isInDestruct) return;
  const raw = editor.value || "";
  const next = normalizeEditorValue(raw);
  if (valueHtml.value !== next) valueHtml.value = next;
}

/** 立即同步一次，并在短延迟后再同步一次，兜住粘贴/格式化的异步 DOM 变更。 */
function scheduleSync(): void {
  syncValue();
  if (syncTimer !== null) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => {
    syncTimer = null;
    syncValue();
  }, 60);
}

/**
 * 让 Jodit 重新计算内部高度/宽度。
 * - 编辑区被 v-show 隐藏（offsetHeight = 0）后重新显示时，Jodit 的 size 插件需要一次 resize 事件；
 * - 父级左右分栏拖动改变宽度时，ResizeObserver 同样触发该逻辑，工具栏自适应随之重排。
 */
function resizeEditorNow(): void {
  if (!editor || editor.isInDestruct) return;
  const root = rootRef.value;
  if (!root) return;
  const rect = root.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  editor.e.fire("resize");
}

function scheduleResize(): void {
  if (resizeRaf !== null) window.cancelAnimationFrame(resizeRaf);
  resizeRaf = window.requestAnimationFrame(() => {
    resizeRaf = null;
    resizeEditorNow();
  });
}

function handleRootResize(): void {
  scheduleResize();
}

function getHtml(): string {
  syncValue();
  return valueHtml.value;
}

function isEmpty(): boolean {
  syncValue();
  if (editor && !editor.isInDestruct) {
    return isRichHtmlEmpty(editor.value || "");
  }
  return isRichHtmlEmpty(valueHtml.value);
}

function setHtml(html: string): void {
  const next = typeof html === "string" ? html : "";
  if (!editor || editor.isInDestruct) {
    valueHtml.value = normalizeEditorValue(next);
    return;
  }
  editor.value = next;
  syncValue();
  scheduleSync();
  // 从源码 tab 切回富文本时，容器可能刚刚从 display:none 恢复，下一帧重新计算布局
  scheduleResize();
}

/**
 * Word/WPS 中文序号预处理：在 document 捕获阶段、Jodit 处理剪贴板之前拦截 paste。
 * 只有 text/html 含 `mso-list:Ignore` 且 target 位于本实例编辑区内时才处理；
 * 多实例下各组件只响应自己编辑区内的粘贴。处理后的 HTML 送回 Jodit 的 processHTML
 * （paste-from-word：applyStyles 内联 <style> → pasteInsertHtml），返回 false 时兜底插入。
 */
function handleDocumentPaste(e: ClipboardEvent): void {
  if (!editor || editor.isInDestruct) return;
  const clipboard = e.clipboardData;
  if (!clipboard) return;

  const target = e.target;
  if (!(target instanceof Node)) return;
  const editorEl = editor.editor;
  if (target !== editorEl && !editorEl.contains(target)) return;

  const rawHtml = clipboard.getData("text/html");
  if (!rawHtml) return;

  /* 命中条件：① Word 中文序号标记（mso-list:Ignore）；② 含表格的 Word/WPS HTML
   * （表格需要做左对齐 + width:100% + 百分比列宽规范化，还原 WPS 里撑满正文宽度的效果）。
   * 普通网页 HTML 不拦截。 */
  const hasHeadingMarker = /mso-list\s*:\s*Ignore/i.test(rawHtml);
  const isWordHtml =
    /urn:schemas-microsoft-com:office:(?:word|excel)|MsoTableGrid|MsoNormal|Word\.Document|Microsoft Word/i.test(
      rawHtml,
    );
  const hasWordTable = isWordHtml && /<table\b/i.test(rawHtml);
  if (!hasHeadingMarker && !hasWordTable) return;

  let processed = rawHtml;
  try {
    processed = fixWordNumberedHeadings(rawHtml);
  } catch {
    return;
  }
  if (!processed || processed === rawHtml) return;

  e.preventDefault();
  e.stopImmediatePropagation();

  const texts = {
    html: processed,
    plain: clipboard.getData("text/plain") || "",
    rtf: clipboard.getData("text/rtf") || "",
  };

  let handled = false;
  try {
    handled = editor.e.fire(
      "processHTML",
      { type: "paste", target: editorEl },
      processed,
      texts,
    );
  } catch {
    handled = false;
  }

  if (!handled) {
    try {
      editor.selection.insertHTML(processed);
    } catch {
      // 忽略兜底插入失败，避免阻断粘贴事件
    }
  }
  scheduleSync();
}

onMounted(() => {
  const mount = mountRef.value;
  const root = rootRef.value;
  if (!mount || !root) return;

  editor = Jodit.make(mount, {
    language: "zh_cn",
    // 内置 zh_cn 语言包在 ESM 构建中已默认生效，这里补齐其缺失的几个工具栏文案
    i18n: {
      zh_cn: {
        fontfamily: "字体",
        color: "文字颜色",
        align: "对齐",
        copyformat: "复制格式",
      },
    },
    width: "100%",
    height: "100%",
    minHeight: 0,
    placeholder: "请输入内容...",
    toolbarAdaptive: true,
    toolbarSticky: false,
    showCharsCounter: false,
    showWordsCounter: false,
    showXPathInStatusbar: false,
    // 由外层容器控制高度，禁用 Jodit 自带拖拽手柄，避免高度脱离父级布局
    allowResizeX: false,
    allowResizeY: false,
    buttons: TOOLBAR_BUTTONS,
    /* Word Keep：保留格式，粘贴时把 <style> 规则内联到导出 HTML */
    askBeforePasteHTML: false,
    defaultActionOnPaste: Jodit.constants.INSERT_AS_HTML,
    askBeforePasteFromWord: false,
    defaultActionOnPasteFromWord: Jodit.constants.INSERT_AS_HTML,
    processPasteFromWord: true,
    /* 不设置 alignClasses、不启用 class-span 插件，避免导出依赖 class */
    events: {
      change: () => syncValue(),
      afterPaste: () => scheduleSync(),
    },
  });

  // 挂载前若已通过 setHtml 传入内容，在创建后回填
  if (valueHtml.value) {
    editor.value = valueHtml.value;
  }
  syncValue();

  const editorEl = editor.editor;
  editorInputHandler = () => scheduleSync();
  editorBlurHandler = () => syncValue();
  editorEl.addEventListener("input", editorInputHandler);
  editorEl.addEventListener("blur", editorBlurHandler);

  document.addEventListener("paste", handleDocumentPaste, true);

  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(handleRootResize);
    resizeObserver.observe(root);
  }
});

onBeforeUnmount(() => {
  if (syncTimer !== null) {
    window.clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (resizeRaf !== null) {
    window.cancelAnimationFrame(resizeRaf);
    resizeRaf = null;
  }

  document.removeEventListener("paste", handleDocumentPaste, true);

  resizeObserver?.disconnect();
  resizeObserver = null;

  if (editor) {
    const editorEl = editor.editor;
    if (editorEl) {
      if (editorInputHandler) {
        editorEl.removeEventListener("input", editorInputHandler);
      }
      if (editorBlurHandler) {
        editorEl.removeEventListener("blur", editorBlurHandler);
      }
    }
    editorInputHandler = null;
    editorBlurHandler = null;

    if (!editor.isInDestruct) {
      // Jodit 4.22.5 的销毁 API 为 destruct()（没有 destroy()）
      editor.destruct();
    }
    editor = null;
  }
});

defineExpose({
  valueHtml,
  getHtml,
  isEmpty,
  setHtml,
});
</script>

<style scoped>
.jodit-editor-host {
  position: relative;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.jodit-editor-host > :deep(.jodit-container) {
  box-sizing: border-box;
  max-width: 100%;
}

.jodit-editor-host > :deep(.jodit-container .jodit-workplace) {
  min-height: 0;
}
</style>
