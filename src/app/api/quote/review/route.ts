import { reviewSchema } from "@/lib/contracts";
import { errorResponse, readJson } from "@/lib/http";
import { reviewQuote } from "@/lib/quote-service";

/** 仅接受显式人工确认；保存已审版本或生成供浏览器导出使用的最终快照。 */
export async function POST(request: Request) {
  try { return Response.json(await reviewQuote(await readJson(request, reviewSchema))); }
  catch (error) { return errorResponse(error); }
}
