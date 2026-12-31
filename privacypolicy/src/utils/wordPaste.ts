/**
 * Word / WPS 剪贴板 HTML 预处理。
 *
 * 背景：Jodit 的 paste-from-word 插件会把带 `mso-list` 的段落转成真正的 <ul>/<ol>。
 * `1.` / `a.` / `(1)` 可以识别为有序列表，但 `一、`、`（一）`、`①` 等中文序号会被
 * 当成项目符号，原编号文字被删除，章节标题就变成了 “• 我们如何收集……”。
 *
 * 本模块在 Jodit 处理剪贴板之前，把“非项目符号”的 mso-list 标记还原为段落开头的
 * 文字（保留字体/加粗/缩进），并去掉段落的 mso-list 与 Word 书签锚点；
 * 真正的 •、·、▪ 项目符号不处理，留给 Jodit 转成 <ul>。
 *
 * 另外：Word/WPS 中右对齐的表格会以 `<div align="right"><table>`（或 table 自身
 * align/style）进入剪贴板。Web 富文本的可用宽度与纸张不同，保留右对齐会让表格
 * 明显“跑右边”；这里统一把表格及其包裹层的右对齐去掉（左对齐），居中表格不动。
 *
 * 纯函数，仅依赖 DOMParser，不依赖任何编辑器实例或外部 DOM。
 * 逻辑移植自 docs/jodit-demo/demo.js 的 fixWordNumberedHeadings（已在真实 WPS 文档上验证）。
 */

function normalizeMarkerText(text: string | null | undefined): string {
  return (text || "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 判断 mso-list:Ignore 标记文字是否是“编号”而非真正的项目符号。
 * 一、 / （一） / 1. / (1) / a． / ① 等返回 true；• / · / ▪ 返回 false。
 */
export function isNumberedMarker(marker: string | null | undefined): boolean {
  const text = normalizeMarkerText(marker);
  if (!text) return false;
  return (
    /^[（(][^（）()]{1,8}[）)]$/.test(text) /* （一） (1) (a) */ ||
    /^[0-9]+[.．、)）]$/.test(text) /* 1. 1． 1) */ ||
    /^[A-Za-z][.．、)）]$/.test(text) /* a. a． a) */ ||
    /^[一二三四五六七八九十百千〇零]+[、.．,，]$/.test(text) /* 一、 二. */ ||
    /^[①-⑳⑴-⒇⒈-⒛]$/.test(text) /* 带圈 / 括号数字 */
  );
}

/**
 * 清除 mso-list:Ignore，并把 mso-ansi-font-weight 之类提示转成标准 CSS。
 */
function normalizeMsoMarker(node: Element): void {
  const nodes: Element[] = [node, ...Array.from(node.querySelectorAll("*"))];
  for (const el of nodes) {
    const styleAttr = el.getAttribute("style");
    if (!styleAttr) continue;
    let extra = "";
    if (
      /mso-(?:ansi-|bidi-|fareast-)?font-weight\s*:\s*bold/i.test(styleAttr) &&
      !/(^|;)\s*font-weight\s*:/i.test(styleAttr)
    ) {
      extra += "font-weight:bold;";
    }
    if (
      /mso-(?:ansi-|bidi-|fareast-)?font-style\s*:\s*italic/i.test(styleAttr) &&
      !/(^|;)\s*font-style\s*:/i.test(styleAttr)
    ) {
      extra += "font-style:italic;";
    }
    const cleaned = styleAttr
      .replace(/mso-list\s*:\s*Ignore\s*;?/gi, "")
      .replace(/;;+/g, ";")
      .replace(/^\s*;\s*|\s*;\s*$/g, "");
    const next = extra
      ? cleaned
        ? cleaned.replace(/;\s*$/, "") + "; " + extra
        : extra
      : cleaned;
    if (next) el.setAttribute("style", next);
    else el.removeAttribute("style");
  }
}

const MSO_LIST_IGNORE_RE = /mso-list\s*:\s*Ignore/i;

/**
 * 去掉表格及其包裹元素的右对齐（Word/WPS 的 `<div align="right"><table>` 等）。
 * 只处理 table 自身及其祖先链，不动无关段落；居中（align=center / margin auto 双侧）保留。
 * 返回是否发生了变更。
 *
 * 注意：DOMParser 生成的文档没有 defaultView，这里只用 getAttribute/removeAttribute。
 */
export function normalizeRightAlignedTables(root: ParentNode): boolean {
  const tables = Array.from(root.querySelectorAll("table"));
  let changed = false;

  const stripTextAlignRight = (el: Element): void => {
    const style = el.getAttribute("style");
    if (!style) return;
    if (!/(^|;)\s*text-align\s*:\s*right\b/i.test(style)) return;
    const next = style
      .replace(/(^|;)\s*text-align\s*:\s*right\b[^;]*/gi, "$1")
      .replace(/;;+/g, ";")
      .replace(/^\s*;\s*|\s*;\s*$/g, "");
    if (next) el.setAttribute("style", next);
    else el.removeAttribute("style");
    changed = true;
  };

  for (const table of tables) {
    let node: Element | null = table;
    let depth = 0;
    while (node && node !== root && depth < 16) {
      const align = (node.getAttribute("align") || "").trim().toLowerCase();
      if (align === "right") {
        node.removeAttribute("align");
        changed = true;
      }

      if (node === table) {
        /* 右对齐有时写成 margin-left:auto; margin-right:0（双侧 auto 的居中不动） */
        const style = node.getAttribute("style");
        if (
          style &&
          /(^|;)\s*margin-left\s*:\s*auto\b/i.test(style) &&
          !/(^|;)\s*margin-right\s*:\s*auto\b/i.test(style)
        ) {
          const next = style
            .replace(/(^|;)\s*margin-left\s*:\s*auto\b[^;]*/gi, "$1")
            .replace(/;;+/g, ";")
            .replace(/^\s*;\s*|\s*;\s*$/g, "");
          if (next) node.setAttribute("style", next);
          else node.removeAttribute("style");
          changed = true;
        }
      }

      stripTextAlignRight(node);
      node =
        node.parentElement && node.parentElement !== root
          ? node.parentElement
          : null;
      depth++;
    }
  }
  return changed;
}

interface CellWidth {
  value: number;
  unit: "px" | "%";
}

/** 读取单元格当前宽度（优先内联 style 的 width，其次 width 属性）；pt 折算成 px。 */
function readCellWidth(cell: Element): CellWidth | null {
  let raw = "";
  const style = cell.getAttribute("style") || "";
  const sm = /(?:^|;)\s*width\s*:\s*([\d.]+)\s*(px|pt|%)?/i.exec(style);
  if (sm) {
    raw = sm[1] + (sm[2] || "px");
  } else {
    const attr = (cell.getAttribute("width") || "").trim();
    if (/^[\d.]+(?:\s*(?:px|pt|%))?$/i.test(attr)) {
      raw = attr.replace(/\s+/g, "");
    }
  }
  if (!raw) return null;
  const m = /^([\d.]+)(px|pt|%)?$/i.exec(raw);
  if (!m) return null;
  let value = parseFloat(m[1]);
  const unit = (m[2] || "px").toLowerCase();
  if (!isFinite(value) || value <= 0) return null;
  if (unit === "pt") value = (value * 4) / 3;
  return { value, unit: unit === "%" ? "%" : "px" };
}

/**
 * Word/WPS 表格布局规范化（在 Jodit Word Keep 之后、交付给页面之前执行）：
 * - 去掉右对齐（见 normalizeRightAlignedTables）；
 * - 表格宽度设为 100%（撑满网页正文列，效果等价于 WPS/Word 页面里表格占满正文宽度；
 *   旧 wangEditor 也是统一 width:100%）；
 * - 按原单元格宽度（px/pt/%）计算百分比列宽，table-layout:fixed，保持原列比例；
 * - 只改表格/单元格的 width、margin 与 table-layout，保留字体、颜色、背景、边框、内边距等其他样式。
 *
 * 仅对 Word/WPS 粘贴路径调用；通用 HTML 的表格不动（见 fixWordNumberedHeadings 的 isWordHtml 判断）。
 * 返回是否发生了变更。
 */
export function normalizeWordTables(root: ParentNode): boolean {
  let changed = normalizeRightAlignedTables(root);
  const tables = Array.from(root.querySelectorAll("table"));

  for (const table of tables) {
    const rows = Array.from(table.querySelectorAll("tr")).filter(
      (tr) => tr.closest("table") === table,
    );
    if (!rows.length) continue;

    /* 找到一条所有单元格都能解析宽度、且没有合并单元格的行，得到列宽比例 */
    let colWidths: number[] | null = null;
    for (const row of rows) {
      const cells = Array.from(row.children).filter(
        (el) => el.tagName === "TD" || el.tagName === "TH",
      );
      if (cells.length < 2) continue;
      if (
        cells.some(
          (c) =>
            Number(c.getAttribute("colspan") || 1) > 1 ||
            Number(c.getAttribute("rowspan") || 1) > 1,
        )
      ) {
        continue;
      }
      const parsed = cells.map(readCellWidth);
      if (parsed.some((p) => !p)) continue;
      const units = new Set(parsed.map((p) => p!.unit));
      if (units.size !== 1) continue;
      const total = parsed.reduce((sum, p) => sum + p!.value, 0);
      if (!(total > 0)) continue;
      colWidths = parsed.map((p) => (p!.value / total) * 100);
      break;
    }

    const tableStyle = table.getAttribute("style") || "";
    const nextTableStyle = (
      tableStyle
        .replace(
          /(^|;)\s*(margin-left|margin-right|width|table-layout)\s*:[^;]*/gi,
          "$1",
        )
        .replace(/;;+/g, ";")
        .replace(/^\s*;\s*|\s*;\s*$/g, "") +
      (tableStyle ? ";" : "") +
      " width: 100%; table-layout: " +
      (colWidths ? "fixed" : "auto")
    )
      .replace(/^\s*;\s*/, "")
      .replace(/;;+/g, ";");
    if (nextTableStyle !== tableStyle) {
      table.setAttribute("style", nextTableStyle);
      changed = true;
    }
    if (table.hasAttribute("width")) {
      table.removeAttribute("width");
      changed = true;
    }

    if (colWidths) {
      for (const row of rows) {
        const cells = Array.from(row.children).filter(
          (el) => el.tagName === "TD" || el.tagName === "TH",
        );
        if (cells.length !== colWidths.length) continue;
        if (
          cells.some(
            (c) =>
              Number(c.getAttribute("colspan") || 1) > 1 ||
              Number(c.getAttribute("rowspan") || 1) > 1,
          )
        ) {
          continue;
        }
        cells.forEach((cell, idx) => {
          const cellStyle = cell.getAttribute("style") || "";
          const cleaned = cellStyle
            .replace(/(^|;)\s*width\s*:[^;]*/gi, "$1")
            .replace(/;;+/g, ";")
            .replace(/^\s*;\s*|\s*;\s*$/g, "");
          const pct = Math.round(colWidths![idx] * 100) / 100;
          cell.setAttribute(
            "style",
            (cleaned ? cleaned.replace(/;\s*$/, "") + "; " : "") +
              "width: " +
              pct +
              "%",
          );
          if (cell.hasAttribute("width")) cell.removeAttribute("width");
          changed = true;
        });
      }
    }
  }
  return changed;
}

/**
 * 把 Word/WPS 的 mso-list 中文序号还原为段落前缀文字。
 *
 * - 只解析含 `mso-list` 或 Word/WPS 表格的 HTML；不满足条件时原样返回同一个字符串。
 * - 处理成功时返回包含 `<!doctype html>` 的完整文档 HTML。
 * - DOMParser 解析失败时安全回退为原始 HTML。
 */
export function fixWordNumberedHeadings(rawHtml: string): string {
  if (typeof rawHtml !== "string" || !rawHtml) return rawHtml;
  const hasMsoList = /mso-list/i.test(rawHtml);
  const isWordHtml =
    /urn:schemas-microsoft-com:office:(?:word|excel)|MsoTableGrid|MsoNormal|Word\.Document|Microsoft Word/i.test(
      rawHtml,
    );
  const hasWordTables = isWordHtml && /<table\b/i.test(rawHtml);
  if (!hasMsoList && !hasWordTables) return rawHtml;

  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(rawHtml, "text/html");
  } catch {
    return rawHtml;
  }
  if (!doc || !doc.body) return rawHtml;

  let changed = false;

  /* Word/WPS 表格布局规范化：左对齐 + width:100% + 按原列宽比例分配百分比列宽
   * （既解决右对齐“跑右边”，也还原 WPS 里表格撑满正文宽度的效果） */
  if (normalizeWordTables(doc.body)) changed = true;

  /* 去掉 Word 书签锚点（<a name="_Hlk..."></a>）：无视觉意义，且在 Jodit 编辑区会显示成小方块 */
  const bookmarks = Array.from(
    doc.body.querySelectorAll("a[name]:not([href])"),
  );
  for (let b = bookmarks.length - 1; b >= 0; b--) {
    const bookmark = bookmarks[b];
    if (bookmark.parentNode) bookmark.parentNode.removeChild(bookmark);
    changed = true;
  }

  const candidates = Array.from(doc.body.querySelectorAll("[style]"));

  for (const el of candidates) {
    const styleAttr = el.getAttribute("style") || "";
    if (!/(^|;)\s*mso-list\s*:/i.test(styleAttr)) continue;

    /* 找 mso-list:Ignore 标记元素 */
    let markerEl: Element | null = null;
    const inner = Array.from(el.querySelectorAll("[style]"));
    for (const candidate of inner) {
      const ms = candidate.getAttribute("style") || "";
      if (MSO_LIST_IGNORE_RE.test(ms)) {
        markerEl = candidate;
        break;
      }
    }
    if (!markerEl) continue;

    const marker = normalizeMarkerText(markerEl.textContent);
    if (!isNumberedMarker(marker)) continue; /* 项目符号等交给 Jodit 转列表 */

    /* 向上找到“只包着标记”的最外层包裹（保留其字体/字号/加粗样式） */
    let wrapper: Element = markerEl;
    while (wrapper.parentElement && wrapper.parentElement !== el) {
      const parent = wrapper.parentElement;
      if (
        normalizeMarkerText(parent.textContent) ===
        normalizeMarkerText(wrapper.textContent)
      ) {
        wrapper = parent;
      } else {
        break;
      }
    }

    const markerClone = wrapper.cloneNode(true) as Element;
    normalizeMsoMarker(markerClone);

    /* 删除原标记，把标记文字作为段落开头文字保留下来 */
    if (wrapper.parentElement) wrapper.parentElement.removeChild(wrapper);
    el.insertBefore(markerClone, el.firstChild);

    /* 去掉段落的 mso-list，Jodit 便不会再把它转成项目符号列表；保留 margin/text-indent */
    const newStyle = styleAttr
      .replace(/(^|;)\s*mso-list\s*:[^;]*(;|$)/gi, "$1")
      .replace(/;;+/g, ";")
      .replace(/^\s*;\s*|\s*;\s*$/g, "");
    if (newStyle) el.setAttribute("style", newStyle);
    else el.removeAttribute("style");

    changed = true;
  }

  if (!changed) return rawHtml;
  return "<!doctype html>" + doc.documentElement.outerHTML;
}
