import { z } from "zod";

export class InputError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

/** 对 JSON 请求设置类型、来源和体积边界，并在读取时限制实际字节数。 */
export async function readJson<Output>(request: Request, schema: z.ZodType<Output>): Promise<Output> {
  const origin = request.headers.get("origin");
  const internalUrl = new URL(request.url);
  const host = request.headers.get("host") || internalUrl.host;
  if (origin && origin !== `${internalUrl.protocol}//${host}`) throw new InputError("只接受工作台同源请求。", 403);
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") throw new InputError("请求必须是 JSON。", 415);
  const limit = 128 * 1024;
  if (Number(request.headers.get("content-length")) > limit) throw new InputError("请求过大。", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new InputError("缺少请求正文。");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let total = 0;
  let text = "";
  let input: unknown;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      total += chunk.value.byteLength;
      if (total > limit) { await reader.cancel(); throw new InputError("请求过大。", 413); }
      text += decoder.decode(chunk.value, { stream: true });
    }
    input = JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError("请求正文不是有效的 UTF-8 JSON。");
  } finally { reader.releaseLock(); }
  const checked = schema.safeParse(input);
  if (!checked.success) throw new InputError(`输入校验失败：${checked.error.issues[0]?.path.join(".") || "请求正文"}。`);
  return checked.data;
}

/** 不将数据库查询、询价原文、模型响应或凭据回传给浏览器。 */
export function errorResponse(error: unknown) {
  if (error instanceof InputError) return Response.json({ error: error.message }, { status: error.status });
  console.error("QuoteWorkbench request failed:", error instanceof Error ? error.name : "unknown");
  return Response.json({ error: "服务暂不可用，请检查 PostgreSQL 和初始化状态后重试。" }, { status: 500 });
}
