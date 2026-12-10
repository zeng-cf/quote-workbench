import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...values: ClassValue[]) => twMerge(clsx(values));

/** 浏览器同源 JSON POST；展示服务端已清洗错误，不暴露底层响应。 */
export async function postJson<Output>(path: string, value: unknown): Promise<Output> {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
  const payload = await response.json();
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "请求未完成，请重试。");
  return payload as Output;
}
