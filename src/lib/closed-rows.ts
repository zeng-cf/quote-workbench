/** 仅在实际收到行对象末尾的 `}` 后派发，绝不采用 SDK 自动补齐的部分对象。 */
export function closedRows(onStart: () => void, onClosed: (value: unknown) => void) {
  let prefix = "";
  let phase: "prefix" | "first" | "next" | "row" | "separator" | "root" | "end" = "prefix";
  let row = "";
  let quoted = false;
  let escaped = false;
  let count = 0;
  let size = 0;
  const stack: string[] = [];
  const invalid = () => { throw new Error("模型未返回完整的询价 JSON 对象。"); };
  const prefixPattern = /^\s*\{\s*"items"\s*:\s*\[$/;
  return {
    push(delta: string) {
      size += delta.length;
      if (size > 512 * 1024) invalid();
      for (const char of delta) {
        if (phase === "prefix") {
          prefix += char;
          if (prefix.length > 128) invalid();
          if (prefixPattern.test(prefix)) phase = "first";
          continue;
        }
        if (phase === "row") {
          row += char;
          if (escaped) escaped = false;
          else if (quoted) {
            if (char === "\\") escaped = true;
            else if (char === '"') quoted = false;
          } else if (char === '"') quoted = true;
          else if (char === "{" || char === "[") stack.push(char === "{" ? "}" : "]");
          else if (char === "}" || char === "]") {
            if (stack.pop() !== char) invalid();
            if (!stack.length) { phase = "separator"; onClosed(JSON.parse(row)); row = ""; }
          }
          continue;
        }
        if (/^[ \r\n\t]$/.test(char)) continue;
        if ((phase === "first" || phase === "next") && char === "{") {
          if (++count > 50) invalid();
          phase = "row"; row = char; stack.push("}"); onStart();
        } else if ((phase === "first" || phase === "separator") && char === "]") phase = "root";
        else if (phase === "separator" && char === ",") phase = "next";
        else if (phase === "root" && char === "}") phase = "end";
        else invalid();
      }
    },
    finish() { if (phase !== "end") invalid(); },
  };
}
