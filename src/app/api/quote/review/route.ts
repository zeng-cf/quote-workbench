import { reviewSchema } from "@/lib/contracts";
import { assertSameOrigin, errorResponse, readJson } from "@/lib/http";
import { reviewQuote } from "@/lib/quote-service";
import { clientBucket, slidingWindow } from "@/lib/parse-limits";

const limit = slidingWindow(30, 60_000, 2048);

/** 仅接受显式人工确认；保存已审版本或生成供浏览器导出使用的最终快照。 */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const retryAfter = limit(clientBucket(request.headers, process.env.QUOTE_TRUSTED_IP_HEADER));
    if (retryAfter) return Response.json({ error: "审校过于频繁，请稍后重试。", retryAfterSeconds: retryAfter }, { status: 429, headers: { "Retry-After": String(retryAfter) } });
    return Response.json(await reviewQuote(await readJson(request, reviewSchema), request), { headers: { "Cache-Control": "no-store" } });
  }
  catch (error) { return errorResponse(error); }
}
