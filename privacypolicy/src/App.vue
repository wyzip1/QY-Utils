<template>
  <a-config-provider :locale="zhCN">
    <resize-area class="w-full h-full" :width-r="400">
      <template #left>
        <div class="pl-2 box-border">
          <a-tabs
            v-model:active-key="activeTab"
            @change="(v) => onChangeTab(v as string)"
          >
            <a-tab-pane key="text-editor" tab="富文本"> </a-tab-pane>
            <a-tab-pane key="code-editor" tab="源码编辑"> </a-tab-pane>
          </a-tabs>
        </div>
        <jodit-editor
          v-show="activeTab === 'text-editor'"
          style="height: calc(100% - 62px)"
          ref="editorRef"
        />
        <code-editor
          v-show="activeTab === 'code-editor'"
          ref="codeEditorRef"
          style="height: calc(100% - 62px)"
        />
      </template>
      <template #right>
        <div class="p-5 pl-2 box-border h-full overflow-auto">
          <form-info ref="formRef" @submit="onSubmit" />

          <div class="data-backup">
            <div class="data-backup-head">
              <span class="data-backup-title">数据导入导出</span>
              <div class="data-backup-actions">
                <a-button size="small" @click="handleExportData"
                  >导出数据</a-button
                >
                <a-button size="small" @click="handleImportData"
                  >导入数据</a-button
                >
                <input
                  ref="importFileInputRef"
                  class="hidden"
                  type="file"
                  accept=".json,application/json"
                  @change="handleImportFileChange"
                />
              </div>
            </div>
            <p class="data-backup-tip">
              导出商家配置、协议缓存和当前编辑内容为 JSON
              备份；导入会覆盖当前数据。备份含 client_secret，请妥善保管。
            </p>
          </div>

          <privacy-manage ref="privacyManageRef" />

          <div class="flex gap-3">
            <a-input v-model:value="inputCode" placeholder="协议标识" />
            <a-button type="primary" danger @click="handleDelete">
              删除
            </a-button>
          </div>
        </div>
      </template>
    </resize-area>
  </a-config-provider>
</template>

<script setup lang="ts">
import { Modal, message } from "ant-design-vue";
import { FormState } from "./components/type";
import { getTokenParams, request } from "./utils";
import type { RichTextEditorInstance } from "@/components/type";
import { sanitizeRichHtml } from "@/utils/richText";
import {
  buildBackupPayload,
  makeBackupFileName,
  parseBackupPayload,
} from "@/utils/dataBackup";
import type { BackupPayload } from "@/utils/dataBackup";
import zhCN from "ant-design-vue/es/locale/zh_CN";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import localState from "./utils/localState";
dayjs.locale("zh-cn");

const activeTab = ref<"text-editor" | "code-editor">("text-editor");
const editorRef = ref<RichTextEditorInstance>();
const codeEditorRef = ref<{
  setCode: (code: string) => void;
  getCode: () => string;
}>();
const privacyManageRef = ref<{ pushCode: any; reload?: () => void }>();
const inputCode = ref("");
const importFileInputRef = ref<HTMLInputElement>();

/** 富文本编辑器的最新 HTML（读 getHtml 会先同步 valueHtml）。 */
const getLatestEditorHtml = () =>
  editorRef.value?.getHtml?.() ?? editorRef.value?.valueHtml ?? "";

/** 交给源码 tab / 提交接口的 rich_text 一律先做安全与规范化清洗。 */
const getRichText = () =>
  sanitizeRichHtml(
    activeTab.value === "text-editor"
      ? getLatestEditorHtml()
      : codeEditorRef.value?.getCode() || "",
  );

function getPrivacyParams(data: FormState, richText = getRichText()) {
  const params: Record<string, any> = {
    ag_prod_name: data.ag_prod_name,
    rich_text: richText,
    description: data.description,
    version: data.version,
    biz_type: data.biz_type,
  };
  // 协议环境：选择「全部」(0) 时不传 channel，选择其它环境时按选择值传入
  if (data.channel) params.channel = data.channel;
  return params;
}

async function onSubmit(data: FormState) {
  try {
    const richText = getRichText();
    if (
      (activeTab.value === "text-editor" && editorRef.value?.isEmpty()) ||
      (activeTab.value === "code-editor" && !codeEditorRef.value?.getCode()) ||
      !richText
    )
      return message.warning("协议内容不能为空");
    const privacyParams = getPrivacyParams(data, richText);
    const tokenParams = getTokenParams(data);
    const res = await request("createAgreement", {
      data: privacyParams,
      tokenParams,
    });

    if (!res.success)
      return message.error(res.message || res.gw_err_resp.err_msg);
    message.success("协议创建成功");
    privacyManageRef.value?.pushCode(tokenParams.grant_id, {
      title: privacyParams.ag_prod_name,
      version: privacyParams.version,
      desc: privacyParams.description,
      client_id: tokenParams.client_id,
      client_secret: tokenParams.client_secret,
      code: res.data?.ag_prod_code,
    });
  } catch (err) {
    console.log("create err", err);
    message.error("协议创建失败");
  }
}

function onChangeTab(v: string) {
  if (v === "code-editor") {
    codeEditorRef.value?.setCode(sanitizeRichHtml(getLatestEditorHtml()));
  } else {
    const code = codeEditorRef.value?.getCode() || "";
    editorRef.value?.setHtml(sanitizeRichHtml(code));
  }
}

function getCacheSnapshot() {
  const codeList = localState.state.codeList;
  return {
    codeList: codeList && typeof codeList === "object" ? codeList : {},
    selectKdtId:
      typeof localState.state.selectKdtId === "string"
        ? localState.state.selectKdtId
        : "",
  };
}

/** 导出表单配置、协议缓存与当前编辑内容为 JSON 备份文件。 */
function handleExportData() {
  const payload = buildBackupPayload({
    form: formRef.value?.getFormData(),
    editor: { activeTab: activeTab.value, content: getRichText() },
    cache: getCacheSnapshot(),
  });
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = makeBackupFileName();
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  message.success("数据已导出");
}

function handleImportData() {
  importFileInputRef.value?.click();
}

/** 把已校验的备份应用到界面与本地缓存。 */
function applyImportedData(data: BackupPayload) {
  formRef.value?.setFormState(data.form);

  const keys = Object.keys(data.cache.codeList);
  const selectKdtId = keys.includes(data.cache.selectKdtId)
    ? data.cache.selectKdtId
    : keys[0] || "";
  localState.setState((state) => {
    state.codeList = data.cache.codeList;
    state.selectKdtId = selectKdtId;
  });
  privacyManageRef.value?.reload?.();

  const content = sanitizeRichHtml(data.editor.content);
  activeTab.value = data.editor.activeTab;
  editorRef.value?.setHtml(content);
  if (data.editor.activeTab === "code-editor") {
    codeEditorRef.value?.setCode(content);
  }
}

async function handleImportFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ""; // 允许再次选择同一个文件
  if (!file) return;

  let text: string;
  try {
    text = await file.text();
  } catch {
    message.error("读取备份文件失败");
    return;
  }

  const result = parseBackupPayload(text);
  if (!result.ok) {
    message.error(result.error);
    return;
  }

  const data = result.data;
  const storeCount = Object.keys(data.cache.codeList).length;
  const itemCount = Object.values(data.cache.codeList).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  Modal.confirm({
    title: "确认导入数据？",
    content: `将覆盖当前表单、协议缓存（${storeCount} 个店铺 / ${itemCount} 条协议）和编辑器内容，是否继续？`,
    okText: "导入并覆盖",
    cancelText: "取消",
    onOk: () => {
      applyImportedData(data);
      message.success("数据导入成功");
    },
  });
}

interface FormInfoInstance {
  setFormState: (state: Partial<FormState>) => void;
  getFormData: () => FormState;
}
const formRef = ref<FormInfoInstance>();

async function handleDelete() {
  const tokenParams = getTokenParams(formRef.value!.getFormData());

  const res = await request("deleteAgreement", {
    data: { ag_prod_code: inputCode.value },
    tokenParams,
  });
  if (!res.success) return message.error(res.message);
  message.success("协议删除成功");

  const idx =
    localState.state.codeList?.[tokenParams.grant_id]?.findIndex(
      (item: any) => item.code === inputCode.value,
    ) ?? -1;

  if (idx === -1) return;
  // 缓存数据同步删除
  localState.setState(({ codeList }) => {
    codeList[tokenParams.grant_id].splice(idx, 1);
    if (codeList[tokenParams.grant_id].length === 0)
      delete codeList[tokenParams.grant_id];
  });
}
</script>

<style lang="scss" scoped>
.data-backup {
  border: 1px solid #ddd;
  padding: 10px 15px;
  margin-bottom: 10px;
  font-size: 14px;
}

.data-backup-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.data-backup-title {
  font-weight: bold;
  font-size: 16px;
}

.data-backup-actions {
  display: flex;
  gap: 8px;
}

.data-backup-tip {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: #888;
}
</style>
