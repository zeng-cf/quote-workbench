import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { quoteStreamType, type ParseEvent, type ParseResult } from "./contracts";

export const cn = (...values: ClassValue[]) => twMerge(clsx(values));

/** 浏览器同源 JSON POST；展示服务端已清洗错误，不暴露底层响应。 */
export async function postJson<Output>(path: string, value: unknown, passcode?: string): Promise<Output> {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(passcode ? { "x-demo-passcode": passcode } : {}) }, body: JSON.stringify(value) });
  const payload = await response.json();
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "请求未完成，请重试。");
  return payload as Output;
}

/** 逐条读取 UTF-8 NDJSON；没有最终提交事件的流不作为已保存报价处理。 */
export async function postQuoteStream(value: unknown, passcode: string, onProgress: (event: ParseEvent) => void): Promise<ParseResult> {
  const response = await fetch("/api/quote/parse", { method: "POST",
    headers: { "content-type": "application/json", accept: quoteStreamType, ...(passcode ? { "x-demo-passcode": passcode } : {}) },
    body: JSON.stringify(value) });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(typeof payload?.error === "string" ? payload.error : "请求未完成，请重试。");
  }
  if (!response.body || !response.headers.get("content-type")?.startsWith(quoteStreamType)) throw new Error("服务未返回报价流。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value: chunk, done } = await reader.read();
      if (done) throw new Error("解析连接中断，未收到最终报价。请重试。");
      buffer += decoder.decode(chunk, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n")) !== -1) {
        const event = JSON.parse(buffer.slice(0, end)) as ParseEvent;
        buffer = buffer.slice(end + 1);
        if (event.type === "done") return event.result;
        if (event.type === "error") throw new Error(event.message);
        onProgress(event);
      }
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
