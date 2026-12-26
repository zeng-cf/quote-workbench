import { inflateRawSync } from "node:zlib";
import * as xlsx from "xlsx";
import { maxQuoteText, maxSourceBlocks } from "./contracts";
import { InputError } from "./http";
import { joinSourceBlocks } from "./source-spans";

const maxRows = 1000;
const maxColumns = 100;
const maxSheets = 12;
const maxExpandedBytes = 24 * 1024 * 1024;

/** 在交给 SheetJS 前读取标准 ZIP 目录并限定实际解压量；不接受 ZIP64 或加密条目。 */
export function inspectWorkbookZip(data: Buffer) {
  const invalid = () => new InputError("Excel 包损坏、加密、使用不支持的 ZIP 格式或解压体积过大。", 422);
  let footer = data.length - 22;
  while (footer >= Math.max(0, data.length - 65_557)) {
    if (data.readUInt32LE(footer) === 0x06054b50 && footer + 22 + data.readUInt16LE(footer + 20) === data.length) break;
    footer--;
  }
  if (footer < Math.max(0, data.length - 65_557)) throw invalid();
  const directoryCount = data.readUInt16LE(footer + 10);
  const directoryStart = data.readUInt32LE(footer + 16);
  const directorySize = data.readUInt32LE(footer + 12);
  if (data.readUInt32LE(footer + 4) !== 0 || !directoryCount || directoryCount > 1024 || directoryStart + directorySize !== footer) throw invalid();
  let cursor = directoryStart;
  let expanded = 0;
  const offsets = new Set<number>();
  for (let index = 0; index < directoryCount; index++) {
    if (cursor + 46 > footer || data.readUInt32LE(cursor) !== 0x02014b50) throw invalid();
    const flags = data.readUInt16LE(cursor + 8);
    const method = data.readUInt16LE(cursor + 10);
    const compressed = data.readUInt32LE(cursor + 20);
    const size = data.readUInt32LE(cursor + 24);
    const local = data.readUInt32LE(cursor + 42);
    expanded += size;
    if (expanded > maxExpandedBytes || (flags & 1) || ![0, 8].includes(method) || offsets.has(local) || local + 30 > directoryStart || data.readUInt32LE(local) !== 0x04034b50 ||
      data.readUInt16LE(local + 8) !== method || (data.readUInt16LE(local + 6) & 1)) throw invalid();
    offsets.add(local);
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    if (start + compressed > directoryStart) throw invalid();
    if (method === 0 && compressed !== size) throw invalid();
    if (method === 8) {
      let actual: number;
      try { actual = inflateRawSync(data.subarray(start, start + compressed), { maxOutputLength: Math.max(1, size) }).length; }
      catch { throw invalid(); }
      if (actual !== size) throw invalid();
    }
    cursor += 46 + data.readUInt16LE(cursor + 28) + data.readUInt16LE(cursor + 30) + data.readUInt16LE(cursor + 32);
  }
  if (cursor !== footer) throw invalid();
}

type Field = "description" | "quantity" | "voltage" | "current" | "protection" | "certification" | "unit" | "exclude";

/** 识别常见中英文标题，同时略过报价、金额和备注等非规格字段。 */
function headerField(value: string): Field | undefined {
  const name = value.normalize("NFKC").toLowerCase().replace(/[\s_]/g, "");
  if (/^(?:数量|需求量|采购量|qty|quantity)(?:\(.*\))?$/.test(name)) return "quantity";
  if (/^(?:额定)?电压(?:[（(]?(?:kv|v)[）)]?)?$|^voltage(?:\(?(?:kv|v)\)?)?$/.test(name)) return "voltage";
  if (/^(?:额定)?电流(?:[（(]?(?:ma|ka|a)[）)]?)?$|^current(?:\(?(?:ma|ka|a)\)?)?$/.test(name)) return "current";
  if (/^(?:防护等级|防护|ip|ip等级|iprating)$/.test(name)) return "protection";
  if (/^(?:认证|认证要求|资质|certifications?)$/.test(name)) return "certification";
  if (/^(?:单位|计量单位|unit|uom)$/.test(name)) return "unit";
  if (/^(?:序号|单价|小计|合计|金额|成本|报价|备注|备注说明|price|amount|total|notes?|remarks?)(?:\(.*\))?$/.test(name)) return "exclude";
  if (/^(?:名称|品名|产品名称|物料名称|设备名称|品类|类别|规格|规格型号|规格参数|技术参数|型号|描述|物料描述|需求描述|产品描述|description|name|category|model|spec(?:ification)?s?|product(?:name)?|itemname)$/.test(name)) return "description";
}

/** 仅为列头明确标注的单位补齐数值单元格；裸数字不推断为 V 或 A。 */
function cellText(value: string, field?: Field, header = "") {
  if (field === "quantity" && /^\d+$/.test(value)) return `数量：${value}`;
  if (/^\d+(?:\.\d+)?$/.test(value) && (field === "voltage" || field === "current")) {
    const pattern = field === "voltage" ? /(?:^|[^A-Z])(KV|V)\)?$/ : /(?:^|[^A-Z])(KA|MA|A)\)?$/;
    const unit = pattern.exec(header.normalize("NFKC").trim().toUpperCase())?.[1];
    return unit ? `${value} ${unit}` : value;
  }
  return value;
}

/** 合并描述单元格可跨行继承，但不复制合并数量；来源行号保持为工作表的实际行号。 */
export function excelSource(data: Buffer, kind: "xls" | "xlsx") {
  if (kind === "xlsx") inspectWorkbookZip(data);
  const workbook = xlsx.read(data, { type: "buffer", sheetRows: maxRows + 1, cellFormula: false, cellHTML: false, cellText: true });
  if (workbook.SheetNames.length > maxSheets) throw new InputError("Excel 工作表超过 12 张，请拆分后上传。", 422);
  const blocks: { text: string; label: string }[] = [];
  let characters = 0;
  let detectedTitle: string | undefined;
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    const address = sheet["!fullref"] ?? sheet["!ref"];
    if (!address) continue;
    const range = xlsx.utils.decode_range(address);
    if (range.e.r >= maxRows || range.e.c >= maxColumns) throw new InputError("Excel 工作表超过 1,000 行或 100 列，请拆分后上传。", 422);
    const merges = sheet["!merges"] ?? [];
    const merged = new Map<number, xlsx.CellAddress>();
    for (const merge of merges) {
      if (merge.s.r < 0 || merge.s.c < 0 || merge.e.r >= maxRows || merge.e.c >= maxColumns) throw new InputError("Excel 合并区域超出大小限制。", 422);
      for (let row = merge.s.r; row <= merge.e.r; row++) for (let column = merge.s.c; column <= merge.e.c; column++) {
        const key = row * maxColumns + column;
        if (merged.has(key)) throw new InputError("Excel 包含重叠的合并区域。", 422);
        merged.set(key, merge.s);
      }
    }
    const clean = (value: string) => value.normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();
    const at = (row: number, column: number) => {
      const cell = sheet[xlsx.utils.encode_cell({ r: row, c: column })] as xlsx.CellObject | undefined;
      return cell && (cell.t === "s" || cell.t === "n") ? clean(String(cell.t === "n" ? cell.v ?? "" : cell.w ?? cell.v ?? "")) : "";
    };
    const columns = Array.from({ length: range.e.c - range.s.c + 1 }, (_, index) => range.s.c + index);
    let header = -1;
    let headings: string[] = [];
    let best = 0;
    for (let row = range.s.r; row <= Math.min(range.e.r, range.s.r + 14); row++) {
      const labels = columns.map((column) => at(row, column));
      const fields = labels.map(headerField);
      const total = fields.filter((field) => field !== undefined).length;
      const signature = fields.includes("description") && fields.some((field) => field && !["description", "exclude", "unit"].includes(field));
      if (signature && total >= 2 && total > best) { header = row; headings = labels; best = total; }
    }
    if (!detectedTitle && header > range.s.r) {
      for (let row = range.s.r; row < header; row++) {
        const line = columns.map((column) => at(row, column)).filter(Boolean).join(" ").trim();
        if (!line) continue;
        const candidate = line.replace(/^(?:项目名称|询价标题|项目|标题|工程名称)(?:\s*[:：]\s*|\s+)/, "").trim().slice(0, 100);
        if (candidate) { detectedTitle = candidate; break; }
      }
    }
    const fields = headings.map(headerField);
    for (let row = header < 0 ? range.s.r : header + 1; row <= range.e.r; row++) {
      const physical = columns.map((column) => at(row, column));
      if (!physical.some(Boolean) || /^(?:合计|小计|总计|TOTAL)$/i.test(physical.find(Boolean) ?? "")) continue;
      const rowCells = columns.map((column, index) => {
        const field = fields[index];
        if (field === "exclude" || field === "unit") return "";
        const anchor = merged.get(row * maxColumns + column);
        const inherited = anchor && anchor.r !== row && column === anchor.c && anchor.r > header && field !== "quantity";
        return cellText(physical[index] || (inherited ? at(anchor.r, anchor.c) : ""), field, headings[index]);
      });
      const text = rowCells.filter(Boolean).join("\t");
      if (text) {
        characters += text.length + 1;
        if (characters > maxQuoteText + 1 || blocks.length >= maxSourceBlocks) throw new InputError("Excel 转换后超出文本或来源块上限，请拆分文件。", 422);
        blocks.push({ text, label: `Excel · ${clean(name).slice(0, 65) || "工作表"} · 第 ${row + 1} 行` });
      }
    }
  }
  const joined = joinSourceBlocks(blocks);
  return detectedTitle ? { ...joined, title: detectedTitle } : joined;
}
