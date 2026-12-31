export interface FormState {
  client_id: string;
  client_secret: string;
  grant_id: string;
  ag_prod_name: string;
  description?: string;
  version?: string;
  biz_type: string;
  // 协议环境：0=全部，h5=H5，weapp=微信
  channel?: number | string;
}

export interface RichTextEditorInstance {
  valueHtml?: string;
  getHtml: () => string;
  isEmpty: () => boolean;
  setHtml: (html: string) => void;
}
