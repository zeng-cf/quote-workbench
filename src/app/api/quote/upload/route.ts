import { z } from "zod";
import { verifyModelAccess } from "@/lib/ai";
import { maxUploadBytes, uploadKinds } from "@/lib/contracts";
import { assertSameOrigin, errorResponse, InputError } from "@/lib/http";

export const runtime = "nodejs";
let uploadInFlight = false;

/** 按原始字节读取上传文件，在读取过程中执行体积上限。 */
async function readFile(request: Request) {
  if (request.headers.get("content-type") !== "application/octet-stream") throw new InputError("请以二进制文件上传。", 415);
  if (Number(request.headers.get("content-length")) > maxUploadBytes) throw new InputError("文件超过 3 MiB，请拆分后上传。", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new InputError("请选择需要上传的文件。");
  let total = 0;
  const chunks: Uint8Array[] = [];
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (signal.aborted) throw new InputError("上传已中断或超时。", 408);
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      total += chunk.value.byteLength;
      if (total > maxUploadBytes) { await reader.cancel(); throw new InputError("文件超过 3 MiB，请拆分后上传。", 413); }
      chunks.push(chunk.value);
    }
    if (signal.aborted) throw new InputError("上传已中断或超时。", 408);
  } finally { signal.removeEventListener("abort", cancel); reader.releaseLock(); }
  if (!total) throw new InputError("上传文件为空。");
  return Buffer.concat(chunks, total);
}

/** 校验扩展类型与文件签名；返回文本和来源，不持久化上传的二进制。 */
export async function POST(request: Request) {
  let acquired = false;
  try {
    assertSameOrigin(request);
    const checked = z.enum(uploadKinds).safeParse(new URL(request.url).searchParams.get("kind"));
    if (!checked.success) throw new InputError("仅支持 XLSX、XLS、PDF、PNG、JPEG、WebP。", 415);
    if (uploadInFlight) return Response.json({ error: "文件转换繁忙，请稍后重试。", retryAfterSeconds: 2 },
      { status: 429, headers: { "Retry-After": "2" } });
    acquired = uploadInFlight = true;
    const kind = checked.data;
    const data = await readFile(request);
    const mime = kind === "png" ? "image/png" : kind === "webp" ? "image/webp" : "image/jpeg";
    const hex = data.subarray(0, 8).toString("hex");
    const valid = kind === "pdf" ? data.subarray(0, 5).toString("ascii") === "%PDF-"
      : kind === "xlsx" ? hex.startsWith("504b0304")
      : kind === "xls" ? hex === "d0cf11e0a1b11ae1"
      : kind === "png" ? hex === "89504e470d0a1a0a"
      : kind === "webp" ? data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP"
      : hex.startsWith("ffd8ff");
    if (!valid) throw new InputError("文件内容与所选格式不符，或文件已损坏。", 415);
    try {
      if (kind === "xls" || kind === "xlsx") return Response.json((await import("@/lib/upload-excel")).excelSource(data, kind));
      if (kind === "pdf") return Response.json(await (await import("@/lib/upload-pdf")).pdfSource(data));
      return Response.json(await (await import("@/lib/upload-vision")).visionSource(data, mime, verifyModelAccess(request).allowExternalModel));
    } catch (error) {
      if (error instanceof InputError) throw error;
      throw new InputError("无法读取文件，请检查是否损坏、加密，或改为粘贴原文。", 422);
    }
  } catch (error) { return errorResponse(error); }
  finally { if (acquired) uploadInFlight = false; }
}
