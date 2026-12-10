import { dirname, join } from "node:path";
import { maxQuoteText, maxSourceBlocks } from "./contracts";
import { InputError } from "./http";
import { joinSourceBlocks } from "./source-spans";

/** 只读取嵌入文本，不渲染或运行 PDF 脚本；页和行号来自文档文本层。 */
export async function pdfSource(data: Buffer) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const runtimeRequire = process.getBuiltinModule("node:module")!.createRequire(join(process.cwd(), "package.json"));
  const packagePath = dirname(runtimeRequire.resolve("pdfjs-dist/package.json"));
  const assetPath = (folder: string) => `${join(packagePath, folder)}/`;
  const task = getDocument({ data: Uint8Array.from(data), disableFontFace: true, useSystemFonts: false, useWasm: false,
    stopAtErrors: true, useWorkerFetch: false, cMapPacked: true, cMapUrl: assetPath("cmaps"), standardFontDataUrl: assetPath("standard_fonts") });
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([extract(), new Promise<never>((_, reject) => {
      deadline = setTimeout(() => reject(new InputError("PDF 转换超时，请拆分或复制原文。", 422)), 15_000);
    })]);
  } finally { clearTimeout(deadline); await task.destroy(); }

  async function extract() {
    const document = await task.promise;
    if (document.numPages > 25) throw new InputError("PDF 超过 25 页，请拆分后上传。", 422);
    const blocks: { text: string; label: string }[] = [];
    let characters = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const stream = page.streamTextContent().getReader();
      let line = "";
      let lineNumber = 1;
      let previousEnd: number | undefined;
      let previousY: number | undefined;
      const flush = () => {
        if (line.trim()) {
          characters += line.trim().length + 1;
          if (characters > maxQuoteText + 1 || blocks.length >= maxSourceBlocks) throw new InputError("PDF 转换后超出文本或来源块上限，请拆分文件。", 422);
          blocks.push({ text: line, label: `PDF · 第 ${pageNumber} 页 · 文本第 ${lineNumber++} 行` });
        }
        line = "";
        previousEnd = undefined;
        previousY = undefined;
      };
      try {
        for (let batch = await stream.read(); !batch.done; batch = await stream.read()) {
          for (const item of batch.value.items) {
            if (!("str" in item)) continue;
            const [, , , , left, baseline] = item.transform;
            const tolerance = Math.max(2, item.height * 0.45);
            if (line && previousY !== undefined && Math.abs(previousY - baseline) > tolerance && item.str.trim()) flush();
            if (item.str) {
              const space = line && previousEnd !== undefined && left - previousEnd > 1.5 && !/\s$/.test(line) && !/^\s/.test(item.str);
              line += (space ? " " : "") + item.str.replace(/[\p{Cc}\p{Cf}]/gu, " ");
              if (line.length > maxQuoteText) throw new InputError("PDF 文本行过长，请拆分文件。", 422);
              previousEnd = left + item.width;
              previousY = baseline;
            }
            if (item.hasEOL) flush();
          }
        }
        flush();
      } finally { await stream.cancel().catch(() => undefined); stream.releaseLock(); page.cleanup(); }
    }
    return joinSourceBlocks(blocks);
  }
}
