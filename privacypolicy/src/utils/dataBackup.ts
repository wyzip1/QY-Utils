/**
 * 界面“数据导入导出”使用的备份格式与校验工具。
 *
 * 备份为一个 JSON 文件（format/version 固定），包含：
 * - form：商家协议表单配置（client_id/client_secret/店铺ID/协议名称/描述/版本/环境/biz_type）
 * - editor：当前编辑器 tab 与会话内容（导出前经 sanitizeRichHtml 清洗）
 * - cache：隐私协议管理的本地缓存（codeList / selectKdtId）
 *
 * 导入时严格校验格式、版本与类型；只保留已知字段，忽略原型污染键；
 * 编辑器内容会再次 sanitizeRichHtml。
 */
import type { FormState } from "@/components/type";
import { sanitizeRichHtml } from "./richText";

export const DATA_BACKUP_FORMAT = "privacy-policy-tool-backup";
export const DATA_BACKUP_VERSION = 1;
export const DATA_BACKUP_MAX_CHARS = 10 * 1024 * 1024;

export type BackupTab = "text-editor" | "code-editor";

export interface BackupEditorState {
  activeTab: BackupTab;
  content: string;
}

export interface BackupAgreementItem {
  title: string;
  version: string;
  desc: string;
  client_id: string;
  client_secret: string;
  code: string;
}

export interface BackupCacheState {
  codeList: Record<string, BackupAgreementItem[]>;
  selectKdtId: string;
}

export interface BackupPayload {
  format: string;
  version: number;
  exportedAt: string;
  form: FormState;
  editor: BackupEditorState;
  cache: BackupCacheState;
}

export interface BackupBuildInput {
  form?: Partial<FormState> | null;
  editor?: { activeTab?: string; content?: string | null } | null;
  cache?: { codeList?: Record<string, unknown>; selectKdtId?: string } | null;
}

export type ParseBackupResult =
  | { ok: true; data: BackupPayload }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function normalizeChannel(value: unknown): number | string {
  return value === "h5" || value === "weapp" ? value : 0;
}

function cloneForm(raw: unknown): FormState {
  const src = isRecord(raw) ? raw : {};
  return {
    client_id: text(src.client_id),
    client_secret: text(src.client_secret),
    grant_id: text(src.grant_id),
    ag_prod_name: text(src.ag_prod_name),
    description: text(src.description),
    version: text(src.version),
    biz_type: text(src.biz_type) || "TEXT_BESPOKE",
    channel: normalizeChannel(src.channel),
  };
}

function isUnsafeKey(key: string): boolean {
  return key === "__proto__" || key === "prototype" || key === "constructor";
}

function cloneAgreement(raw: unknown): BackupAgreementItem | null {
  if (!isRecord(raw)) return null;
  return {
    title: text(raw.title),
    version: text(raw.version),
    desc: text(raw.desc),
    client_id: text(raw.client_id),
    client_secret: text(raw.client_secret),
    code: text(raw.code),
  };
}

function normalizeCache(raw: unknown): BackupCacheState {
  const src = isRecord(raw) ? raw : {};
  const rawList = isRecord(src.codeList) ? src.codeList : {};
  const codeList: Record<string, BackupAgreementItem[]> = {};
  for (const key of Object.keys(rawList)) {
    if (isUnsafeKey(key)) continue;
    const list = rawList[key];
    if (!Array.isArray(list)) continue;
    const items: BackupAgreementItem[] = [];
    for (const item of list) {
      const cloned = cloneAgreement(item);
      if (cloned) items.push(cloned);
    }
    codeList[key] = items;
  }
  return {
    codeList,
    selectKdtId: text(src.selectKdtId),
  };
}

/** 组装导出用的备份对象（纯函数，方便测试）。 */
export function buildBackupPayload(
  input: BackupBuildInput = {},
): BackupPayload {
  const tab: BackupTab =
    input.editor?.activeTab === "code-editor" ? "code-editor" : "text-editor";
  return {
    format: DATA_BACKUP_FORMAT,
    version: DATA_BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    form: cloneForm(input.form),
    editor: {
      activeTab: tab,
      content: sanitizeRichHtml(input.editor?.content || ""),
    },
    cache: normalizeCache(input.cache),
  };
}

/** 解析并校验导入文件内容；校验失败返回可展示给用户的中文错误。 */
export function parseBackupPayload(input: string): ParseBackupResult {
  if (typeof input !== "string" || !input.trim()) {
    return { ok: false, error: "备份文件内容为空" };
  }
  if (input.length > DATA_BACKUP_MAX_CHARS) {
    return { ok: false, error: "备份文件过大（超过 10MB）" };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(input);
  } catch {
    return { ok: false, error: "文件不是有效的 JSON 数据" };
  }
  if (!isRecord(raw)) {
    return { ok: false, error: "备份数据格式不正确" };
  }
  if (raw.format !== DATA_BACKUP_FORMAT) {
    return { ok: false, error: "不是本工具导出的备份文件" };
  }
  if (raw.version !== DATA_BACKUP_VERSION) {
    return { ok: false, error: `不支持的数据版本：${String(raw.version)}` };
  }
  if (!isRecord(raw.form)) {
    return { ok: false, error: "备份缺少表单数据（form）" };
  }
  if (!isRecord(raw.editor)) {
    return { ok: false, error: "备份缺少编辑器数据（editor）" };
  }
  if (!isRecord(raw.cache)) {
    return { ok: false, error: "备份缺少缓存数据（cache）" };
  }

  const activeTab =
    raw.editor.activeTab === "code-editor"
      ? "code-editor"
      : raw.editor.activeTab === "text-editor"
        ? "text-editor"
        : null;
  if (!activeTab) {
    return { ok: false, error: "编辑器数据格式不正确（activeTab）" };
  }
  if (typeof raw.editor.content !== "string") {
    return { ok: false, error: "编辑器数据格式不正确（content）" };
  }

  if (!isRecord(raw.cache.codeList)) {
    return { ok: false, error: "协议缓存数据格式不正确（codeList）" };
  }
  for (const key of Object.keys(raw.cache.codeList)) {
    if (isUnsafeKey(key)) continue;
    const list = raw.cache.codeList[key];
    if (!Array.isArray(list)) {
      return { ok: false, error: "协议缓存数据格式不正确（店铺列表）" };
    }
    for (const item of list) {
      if (!isRecord(item)) {
        return { ok: false, error: "协议缓存数据格式不正确（协议条目）" };
      }
    }
  }
  if (
    raw.cache.selectKdtId !== undefined &&
    typeof raw.cache.selectKdtId !== "string"
  ) {
    return { ok: false, error: "协议缓存数据格式不正确（selectKdtId）" };
  }

  return {
    ok: true,
    data: {
      format: DATA_BACKUP_FORMAT,
      version: DATA_BACKUP_VERSION,
      exportedAt:
        typeof raw.exportedAt === "string"
          ? raw.exportedAt
          : new Date().toISOString(),
      form: cloneForm(raw.form),
      editor: {
        activeTab,
        content: sanitizeRichHtml(raw.editor.content),
      },
      cache: normalizeCache(raw.cache),
    },
  };
}

/** 生成带时间戳的备份文件名，如 privacy-policy-backup-20261231-150102.json */
export function makeBackupFileName(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(
    date.getDate(),
  )}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `privacy-policy-backup-${stamp}.json`;
}
