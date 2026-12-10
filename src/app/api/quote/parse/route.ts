import { verifyModelAccess } from "@/lib/ai";
import { parseSchema } from "@/lib/contracts";
import { errorResponse, readJson } from "@/lib/http";
import { createQuote } from "@/lib/quote-service";

/** 创建一份新询价草稿，返回已匹配并标记风险的明细及历史参考。 */
export async function POST(request: Request) {
  const { allowExternalModel } = verifyModelAccess(request);
  try {
    const { text, title } = await readJson(request, parseSchema);
    return Response.json(await createQuote(title, text, allowExternalModel), { status: 201 });
  } catch (error) { return errorResponse(error); }
}
