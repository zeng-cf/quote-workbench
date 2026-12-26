import { maxQuoteText, maxSourceBlocks, sourceLabelSchema, type SourceSpan, type UploadResult } from "./contracts";
import { InputError } from "./http";
import { visionConfigured } from "./upload-vision";

/** 将来源与原文分开；索引使用 JS UTF-16 偏移，与模型返回原文匹配方式一致。 */
export function joinSourceBlocks(blocks: { text: string; label: string }[]): UploadResult {
  let text = "";
  const sources: SourceSpan[] = [];
  for (const block of blocks) {
    const fragment = block.text.trim();
    if (!fragment) continue;
    const label = sourceLabelSchema.parse(block.label);
    const start = text.length ? text.length + 1 : 0;
    const end = start + fragment.length;
    if (end > maxQuoteText || sources.length >= maxSourceBlocks) throw new InputError("转换后超过 16,000 字或 250 个来源块，请拆分文件。", 422);
    text += (text ? "\n" : "") + fragment;
    sources.push({ start, end, label });
  }
  if (!text) throw new InputError(visionConfigured() ? "文件没有可提取的文本，请检查文件内容；扫描 PDF 请改传截图或直接粘贴原文。" : "文件没有可提取的文本（暂不支持扫描版图片 PDF），请复制原文后直接粘贴。", 422);
  return { text, sources };
}

/** 原文中的重复行按提取顺序定位，不把页码或位置混入参数证据。 */
export function locateSources(text: string, spans: SourceSpan[], fragments: string[]) {
  let cursor = 0;
  return fragments.map((raw) => {
    const start = text.indexOf(raw, cursor);
    if (start === -1) return [];
    cursor = start + raw.length;
    return [...new Set(spans.filter((span) => span.start < cursor && span.end > start).map((span) => span.label))];
  });
}
