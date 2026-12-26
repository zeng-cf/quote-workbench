import { estimateExtractionTokens, modelConfig, verifyModelAccess } from "@/lib/ai";
import { parseSchema, quoteStreamType, type ParseEvent } from "@/lib/contracts";
import { assertSameOrigin, errorResponse, InputError, readJson } from "@/lib/http";
import { clientBucket, dailyBudget, decideModelAccess, slidingWindow } from "@/lib/parse-limits";
import { createQuote } from "@/lib/quote-service";

const reserveVisitor = dailyBudget();
const rateLimit = slidingWindow(8, 60_000, 2048);
const responseHeaders = { "Cache-Control": "no-store, no-transform", Vary: "Accept" };

/** 无效额度配置按零处理，避免访客因配置拼写错误意外放开。 */
function limitValue(value: string | undefined, fallback: number) {
  const parsed = Number(value ?? fallback);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

/** 先限制请求频次，再独立判定付费权限；NDJSON 用闭合事件预览，事务成功才返回最终报价。 */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const retryAfterSeconds = rateLimit(clientBucket(request.headers, process.env.QUOTE_TRUSTED_IP_HEADER));
    if (retryAfterSeconds) return Response.json({ error: `解析过于频繁，请在 ${retryAfterSeconds} 秒后重试。`, retryAfterSeconds },
      { status: 429, headers: { ...responseHeaders, "Retry-After": String(retryAfterSeconds) } });
    const { text, title, sources, engine } = await readJson(request, parseSchema);
    const hasPasscode = Boolean(request.headers.get("x-demo-passcode")?.trim());
    const authorized = verifyModelAccess(request).allowExternalModel;
    const access = engine === "local" ? { external: false, notice: "已选择纯本地规则；未调用外部模型或混合检索。" } : decideModelAccess({
      authorized,
      hasPasscode,
      guestEnabled: process.env.DEEPSEEK_GUEST_ENABLED === "true" && modelConfig()?.provider === "deepseek",
      reserve: () => reserveVisitor(estimateExtractionTokens(text), limitValue(process.env.DEEPSEEK_GUEST_DAILY_CALLS, 20),
        limitValue(process.env.DEEPSEEK_GUEST_DAILY_TOKENS, 200_000)),
    });
    const { external } = access;
    const notice = "notice" in access ? access.notice
      : !external ? (hasPasscode ? "外部模型口令无效或服务端未配置口令，已降级使用纯本地规则。" : "未填写外部模型口令，已使用纯本地规则。")
      : undefined;
    if (!request.headers.get("accept")?.split(",").some((value) => value.trim() === quoteStreamType)) {
      return Response.json({ ...(await createQuote(title, text, external, sources, { signal: request.signal, notice })), canPersist: authorized }, { status: 201, headers: responseHeaders });
    }
    const abort = new AbortController();
    const signal = AbortSignal.any([request.signal, abort.signal]);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: ParseEvent) => { if (!signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); };
        send({ type: "start", notice });
        void createQuote(title, text, external, sources, { signal, progress: send, notice }).then(
          (result) => send({ type: "done", result: { ...result, canPersist: authorized } }),
          (error: unknown) => {
            if (signal.aborted) return;
            if (!(error instanceof InputError)) console.error("QuoteWorkbench stream failed:", error instanceof Error ? error.name : "unknown");
            send({ type: "error", message: error instanceof InputError ? error.message : "未能保存报价，请稍后重试。" });
          },
        ).finally(() => { if (!abort.signal.aborted) controller.close(); abort.abort(); });
      },
      cancel() { abort.abort(); },
    });
    return new Response(stream, { headers: { ...responseHeaders, "Content-Type": `${quoteStreamType}; charset=utf-8`, "X-Accel-Buffering": "no" } });
  } catch (error) { return errorResponse(error); }
}
