/**
 * 富文本工具：
 * - fixWordNumberedHeadings：Word/WPS 中文序号预处理（实现位于 ./wordPaste）。
 * - sanitizeRichHtml：提交 rich_text 前的安全 / 规范化清洗，输出自包含 HTML
 *   （仅保留白名单标签、白名单属性与安全内联样式；不依赖任何 class）。
 * - isRichHtmlEmpty：判空（空标签 / 空段落 / &nbsp; / 空白视为空；含 img/table/hr 等有内容元素不算空）。
 */
import { normalizeRightAlignedTables } from "./wordPaste";

export {
  fixWordNumberedHeadings,
  isNumberedMarker,
  normalizeRightAlignedTables,
  normalizeWordTables,
} from "./wordPaste";

/* -------------------------------------------------------------------------- */
/*                                  判空                                       */
/* -------------------------------------------------------------------------- */

const CONTENT_ELEMENT_RE =
  /<(img|table|hr|video|audio|iframe|object|embed|svg|canvas)\b/i;

export function isRichHtmlEmpty(html: string | null | undefined): boolean {
  if (typeof html !== "string" || !html) return true;

  const withoutInvisible = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      "",
    );

  const text = withoutInvisible
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;|&#xa0;/gi, " ")
    .replace(/&zwnj;|&zwj;/gi, "")
    .replace(
      /[\s\u00a0\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u3000\ufeff]+/g,
      "",
    );

  if (text) return false;
  return !CONTENT_ELEMENT_RE.test(withoutInvisible);
}

/* -------------------------------------------------------------------------- */
/*                                  Sanitize                                  */
/* -------------------------------------------------------------------------- */

/** 允许保留的标签（白名单）。 */
const ALLOWED_TAGS = new Set([
  "p",
  "div",
  "br",
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "strike",
  "del",
  "ins",
  "sub",
  "sup",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "a",
  "img",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "colgroup",
  "col",
  "blockquote",
  "pre",
  "code",
  "hr",
  "font",
]);

/** 需要连同内容一起删除的危险标签。 */
const DROP_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "link",
  "meta",
  "base",
  "title",
  "head",
  "noscript",
  "template",
  "svg",
  "math",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "option",
  "optgroup",
  "frame",
  "frameset",
  "applet",
  "audio",
  "video",
  "source",
  "track",
  "canvas",
  "xml",
  "vml",
  "xmp",
  "plaintext",
  "marquee",
]);

const GLOBAL_ATTRS = new Set([
  "style",
  "title",
  "align",
  "valign",
  "width",
  "height",
  "dir",
]);

const TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(["href", "target", "rel"]),
  img: new Set(["src", "alt", "width", "height", "border"]),
  table: new Set([
    "border",
    "cellpadding",
    "cellspacing",
    "width",
    "height",
    "align",
  ]),
  thead: new Set(["align", "valign"]),
  tbody: new Set(["align", "valign"]),
  tfoot: new Set(["align", "valign"]),
  tr: new Set(["align", "valign", "height"]),
  td: new Set([
    "colspan",
    "rowspan",
    "align",
    "valign",
    "width",
    "height",
    "nowrap",
    "scope",
  ]),
  th: new Set([
    "colspan",
    "rowspan",
    "align",
    "valign",
    "width",
    "height",
    "nowrap",
    "scope",
  ]),
  col: new Set(["span", "width"]),
  colgroup: new Set(["span", "width"]),
  ol: new Set(["start", "type", "reversed"]),
  ul: new Set(["type"]),
  li: new Set(["value", "type"]),
  font: new Set(["face", "color", "size"]),
  hr: new Set(["width", "size", "align", "noshade"]),
};

/* ------------------------------ style 白名单 ------------------------------ */

const SAFE_STYLE_PROPS = new Set([
  "color",
  "background-color",
  "background",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-variant",
  "font",
  "text-align",
  "text-indent",
  "text-transform",
  "text-justify",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "vertical-align",
  "float",
  "clear",
  "display",
  "list-style-type",
  "list-style-position",
  "list-style",
  "white-space",
  "word-break",
  "overflow-wrap",
  "word-wrap",
  "direction",
  "width",
  "height",
  "max-width",
  "min-width",
  "max-height",
  "min-height",
  "table-layout",
  "border-collapse",
  "border-spacing",
]);

function isAllowedStyleProp(prop: string): boolean {
  if (!prop) return false;
  if (prop.startsWith("--") || prop.startsWith("mso-")) return false;
  if (
    prop.startsWith("margin") ||
    prop.startsWith("padding") ||
    prop.startsWith("border") ||
    prop.startsWith("text-decoration")
  ) {
    return true;
  }
  return SAFE_STYLE_PROPS.has(prop);
}

function isSafeStyleValue(value: string): boolean {
  if (!value) return false;
  // 反斜杠可被用于 CSS 转义绕过（如 u\72l(...)）；直接拒绝
  if (value.includes("\\")) return false;
  if (/[<>]/.test(value)) return false;

  const compact = value
    .toLowerCase()
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, "");

  if (!compact) return false;
  return !(
    /url\s*\(/.test(compact) ||
    /expression\s*\(/.test(compact) ||
    /javascript:/.test(compact) ||
    /@import/.test(compact) ||
    /behavior:/.test(compact) ||
    /-moz-binding/.test(compact) ||
    /image-set\s*\(/.test(compact) ||
    /cross-fade\s*\(/.test(compact)
  );
}

interface CssDeclaration {
  prop: string;
  value: string;
  important: boolean;
}

/** 解析 style 字符串（处理引号/括号内的分号，移除 CSS 注释）。 */
function parseStyleDeclarations(styleText: string): CssDeclaration[] {
  const source = styleText.replace(/\/\*[\s\S]*?\*\//g, "");
  const chunks: string[] = [];
  let current = "";
  let quote = "";
  let depth = 0;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      current += ch;
      if (ch === quote && source[i - 1] !== "\\") quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")" && depth > 0) depth--;
    if (ch === ";" && depth === 0) {
      if (current.trim()) chunks.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) chunks.push(current);

  const result: CssDeclaration[] = [];
  for (const chunk of chunks) {
    const colonIndex = chunk.indexOf(":");
    if (colonIndex <= 0) continue;
    const prop = chunk.slice(0, colonIndex).trim().toLowerCase();
    let value = chunk.slice(colonIndex + 1).trim();
    if (!prop || !value) continue;

    let important = false;
    value = value
      .replace(/\s*!\s*important\s*$/i, () => {
        important = true;
        return "";
      })
      .trim();
    if (!value) continue;

    result.push({ prop, value, important });
  }
  return result;
}

function sanitizeStyle(styleText: string): string {
  const kept: string[] = [];
  for (const decl of parseStyleDeclarations(styleText)) {
    if (!isAllowedStyleProp(decl.prop)) continue;
    if (!isSafeStyleValue(decl.value)) continue;
    kept.push(
      `${decl.prop}: ${decl.value}${decl.important ? " !important" : ""}`,
    );
  }
  return kept.join("; ");
}

/* ------------------------------ URL 协议白名单 ------------------------------ */

function compactForScheme(value: string): string {
  // 去掉 ASCII 控制字符与空白，避免 "java\tscript:" 之类绕过
  let compact = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 0x20 && code !== 0x7f) compact += value[i];
  }
  return compact;
}

/** 去掉不可见控制字符（保留普通空白）。 */
function stripControlChars(value: string): string {
  let cleaned = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code !== 0x7f)
    ) {
      cleaned += value[i];
    }
  }
  return cleaned;
}

function getScheme(url: string): string | null {
  const compact = compactForScheme(url);
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  return match ? match[1].toLowerCase() : null;
}

/** 相对链接（含 #、/、?、./、../ 以及无协议路径）与 http/https/mailto/tel。 */
function isAllowedLinkHref(href: string): boolean {
  const compact = compactForScheme(href);
  if (!compact) return false;
  const scheme = getScheme(href);
  if (scheme === null) return true;
  return (
    scheme === "http" ||
    scheme === "https" ||
    scheme === "mailto" ||
    scheme === "tel"
  );
}

/** 相对路径、http/https，以及 data:image/(png|jpeg|jpg|gif|webp|bmp)。 */
function isAllowedImageSrc(src: string): boolean {
  const compact = compactForScheme(src);
  if (!compact) return false;
  const scheme = getScheme(src);
  if (scheme === null) return true;
  if (scheme === "http" || scheme === "https") return true;
  if (scheme === "data") {
    return /^data:image\/(png|jpeg|jpg|gif|webp|bmp)(?:;[a-z0-9=._-]+)*,/i.test(
      compact,
    );
  }
  return false;
}

/* ------------------------------ 属性清洗 ------------------------------ */

function isAllowedAttribute(tag: string, name: string): boolean {
  if (name.startsWith("on")) return false;
  if (name === "class" || name === "id" || name.startsWith("data-"))
    return false;
  if (GLOBAL_ATTRS.has(name)) return true;
  return Boolean(TAG_ATTRS[tag]?.has(name));
}

const ALIGN_RE =
  /^(left|right|center|justify|top|middle|bottom|baseline|char)$/i;
const SIZE_RE = /^\d+(?:\.\d+)?(?:%|px|pt|em|rem)?$/i;
const INT_RE = /^[+-]?\d{1,4}$/;
const TYPE_RE = /^[a-z0-9]{1,12}$/i;
const COLOR_RE =
  /^(#[0-9a-f]{3,8}|[a-z]{1,30}|rgba?\([0-9.,%\s]+\)|hsla?\([0-9.,%\s]+\))$/i;

function sanitizeRel(value: string): string {
  const tokens = value
    .split(/\s+/)
    .map((token) => token.trim().toLowerCase())
    .filter((token) => /^[a-z][a-z-]*$/.test(token));
  return Array.from(new Set(tokens)).join(" ");
}

/**
 * 清洗元素属性；返回 false 表示该元素应当移除（如没有合法 src 的 img）。
 */
function sanitizeAttributes(el: Element, tag: string): boolean {
  const attrs = Array.from(el.attributes);

  for (const attr of attrs) {
    const name = attr.name.toLowerCase();
    const raw = attr.value;
    const value = raw.trim();

    if (name === "style") {
      const cleaned = sanitizeStyle(raw);
      if (cleaned) el.setAttribute("style", cleaned);
      else el.removeAttribute("style");
      continue;
    }

    if (!isAllowedAttribute(tag, name)) {
      el.removeAttribute(attr.name);
      continue;
    }

    if (name === "href") {
      if (!isAllowedLinkHref(raw)) el.removeAttribute(attr.name);
      else el.setAttribute(attr.name, value);
      continue;
    }

    if (name === "src") {
      if (!isAllowedImageSrc(raw)) el.removeAttribute(attr.name);
      else el.setAttribute(attr.name, value);
      continue;
    }

    if (name === "target") {
      if (/^[a-zA-Z_][\w-]*$/.test(value)) el.setAttribute(attr.name, value);
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "rel") {
      const rel = sanitizeRel(value);
      if (rel) el.setAttribute(attr.name, rel);
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "width" || name === "height") {
      if (SIZE_RE.test(value)) el.setAttribute(attr.name, value);
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "colspan" || name === "rowspan" || name === "span") {
      if (/^\d{1,4}$/.test(value)) el.setAttribute(attr.name, value);
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "start" || name === "value" || name === "size") {
      if (INT_RE.test(value)) el.setAttribute(attr.name, value);
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "border" || name === "cellpadding" || name === "cellspacing") {
      if (value === "" || SIZE_RE.test(value))
        el.setAttribute(attr.name, value);
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "align" || name === "valign") {
      if (ALIGN_RE.test(value)) el.setAttribute(attr.name, value.toLowerCase());
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "dir") {
      if (/^(ltr|rtl|auto)$/i.test(value))
        el.setAttribute(attr.name, value.toLowerCase());
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "type") {
      if (TYPE_RE.test(value)) el.setAttribute(attr.name, value);
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "scope") {
      if (/^(row|col|rowgroup|colgroup)$/i.test(value)) {
        el.setAttribute(attr.name, value.toLowerCase());
      } else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "color") {
      if (COLOR_RE.test(value)) el.setAttribute(attr.name, value);
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "face") {
      if (/^[^<>"']{1,120}$/.test(value)) el.setAttribute(attr.name, value);
      else el.removeAttribute(attr.name);
      continue;
    }

    if (name === "nowrap" || name === "noshade" || name === "reversed") {
      el.setAttribute(attr.name, "");
      continue;
    }

    // title / alt / 其它已通过白名单的属性：保留文本，去掉控制字符
    el.setAttribute(attr.name, stripControlChars(raw));
  }

  if (tag === "a") {
    const target = el.getAttribute("target");
    if (target && target.toLowerCase() === "_blank") {
      const tokens = new Set(
        (el.getAttribute("rel") || "").split(/\s+/).filter(Boolean),
      );
      tokens.add("noopener");
      tokens.add("noreferrer");
      el.setAttribute("rel", Array.from(tokens).join(" "));
    }
  }

  if (tag === "img" && !el.hasAttribute("src")) return false;
  return true;
}

/* ------------------------------ DOM 遍历清洗 ------------------------------ */

function isElementNode(node: Node): node is Element {
  return node.nodeType === 1;
}

function cleanChildren(parent: Node): void {
  const children = Array.from(parent.childNodes);
  for (const child of children) cleanNode(child);
}

function cleanNode(node: Node): void {
  // 3 = text, 8 = comment, 1 = element；其它节点（注释、处理指令等）删除
  if (node.nodeType === 3) return;
  if (!isElementNode(node)) {
    node.parentNode?.removeChild(node);
    return;
  }

  const el = node;
  const tag = el.localName.toLowerCase();

  if (DROP_TAGS.has(tag) || tag.startsWith("v:")) {
    el.remove();
    return;
  }

  if (!ALLOWED_TAGS.has(tag)) {
    // 非白名单的普通包裹标签（含 Word 的 o:p / w:* 等）：保留子内容，去掉标签本身
    cleanChildren(el);
    const parent = el.parentNode;
    if (!parent) return;
    while (el.firstChild) parent.insertBefore(el.firstChild, el);
    parent.removeChild(el);
    return;
  }

  cleanChildren(el);
  const keep = sanitizeAttributes(el, tag);
  if (!keep) el.remove();
}

/**
 * 提交前清洗富文本 HTML：
 * - 删除 script/style/iframe/object/embed/link/meta/xml/vml 等危险或 Office 专属标签及注释；
 * - 仅保留白名单标签与属性，删除 class/id/data-* 与所有 on* 事件属性；
 * - style 仅保留安全排版属性，剔除 mso-*、position、z-index、behavior、-moz-binding 以及
 *   值中包含 url(/expression(/javascript:/@import 的声明；删除空 style；
 * - a[href] 仅允许 http/https/mailto/tel 与相对链接；img[src] 仅允许 http/https、
 *   data:image/(png|jpeg|jpg|gif|webp|bmp) 与相对路径；
 * - 输出 body.innerHTML，带内联样式，不依赖 class。
 */
export function sanitizeRichHtml(html: string | null | undefined): string {
  if (typeof html !== "string" || !html.trim()) return "";

  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(html, "text/html");
  } catch {
    return "";
  }
  if (!doc || !doc.body) return "";

  /* 右对齐的表格（Word/WPS 的 <div align="right"><table>）在网页里会明显偏右，统一左对齐 */
  normalizeRightAlignedTables(doc.body);
  cleanChildren(doc.body);
  return doc.body.innerHTML;
}
