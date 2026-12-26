import assert from "node:assert/strict";
import { test } from "node:test";
import * as xlsx from "xlsx";
import { parseLocally } from "./ai";
import { parseSchema } from "./contracts";
import { joinSourceBlocks, locateSources } from "./source-spans";
import { excelSource } from "./upload-excel";
import { pdfSource } from "./upload-pdf";
import { visionSource } from "./upload-vision";
import { POST as upload } from "../app/api/quote/upload/route";
import { maxUploadBytes } from "./contracts";

/** 构造带字体、文本层和 xref 的两页测试 PDF，不依赖外部服务。 */
function samplePdf(lines: string[]) {
  const pages = lines.map((_, index) => 4 + index * 2);
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((page) => `${page} 0 R`).join(" ")}] /Count ${lines.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for (const [index, text] of lines.entries()) {
    const content = `BT /F1 12 Tf 20 200 Td (${text}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pages[index] + 1} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  let document = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = document.length;
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = document.length;
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(document);
}

test("Excel .xls 和 .xlsx：嗅探标题、补明确单位、继承合并品名、不复制合并数量", () => {
  const book = xlsx.utils.book_new();
  const sheet = xlsx.utils.aoa_to_sheet([
    ["询价测试"], ["设备名称", "额定电压(V)", "电流(A)", "认证要求", "需求量", "单价"],
    ["断路器", 400, 32, "CE", 2, 100], [null, 400, 63, "CCC", null, 200], ["合计", null, null, null, null, 300],
  ]);
  sheet["!merges"] = ["A3:A4", "E3:E4"].map(xlsx.utils.decode_range);
  xlsx.utils.book_append_sheet(book, sheet, "配电");
  for (const extension of ["xls", "xlsx"] as const) {
    const result = excelSource(xlsx.write(book, { type: "buffer", bookType: extension, compression: true }), extension);
    assert.equal(result.title, "询价测试");
    assert.equal(result.text, "断路器\t400 V\t32 A\tCE\t数量：2\n断路器\t400 V\t63 A\tCCC");
    assert.deepEqual(result.sources.map(({ label }) => label), ["Excel · 配电 · 第 3 行", "Excel · 配电 · 第 4 行"]);
    assert.deepEqual(parseLocally(result.text).map(({ voltage, current, quantity }) => ({ voltage, current, quantity })), [
      { voltage: 400, current: 32, quantity: 2 }, { voltage: 400, current: 63, quantity: null },
    ]);
  }
  const titledBook = xlsx.utils.book_new();
  const titledSheet = xlsx.utils.aoa_to_sheet([
    ["项目名称", "车间配电改造辅料询价"],
    ["设备名称", "额定电压(V)", "需求量"],
    ["断路器", 400, 5],
  ]);
  xlsx.utils.book_append_sheet(titledBook, titledSheet, "询价单");
  assert.equal(excelSource(xlsx.write(titledBook, { type: "buffer", bookType: "xlsx", compression: true }), "xlsx").title, "车间配电改造辅料询价");
});

test("文本 PDF 提取页码和行号；空白文本层友好拒绝", async () => {
  const result = await pdfSource(samplePdf(["400V 32A IP20 CE x2", "380V 25A IP20 CCC x3"]));
  assert.equal(result.text, "400V 32A IP20 CE x2\n380V 25A IP20 CCC x3");
  assert.deepEqual(result.sources.map(({ label }) => label), ["PDF · 第 1 页 · 文本第 1 行", "PDF · 第 2 页 · 文本第 1 行"]);
  await assert.rejects(pdfSource(samplePdf([""])), /没有可提取的文本/);
});

test("上传护栏拒绝超限字节、PDF 页数、Excel 行数及并发，并释放槽位", async () => {
  const endpoint = "http://localhost/api/quote/upload?kind=pdf";
  const headers = { "content-type": "application/octet-stream" };
  const send = (body: Uint8Array<ArrayBuffer>, kind = "pdf") => upload(new Request(endpoint.replace("=pdf", `=${kind}`), { method: "POST", headers, body }));
  assert.equal((await send(new Uint8Array(maxUploadBytes + 1))).status, 413);
  assert.equal((await send(new Uint8Array(samplePdf(Array.from({ length: 26 }, () => "400V"))))).status, 422);
  const book = xlsx.utils.book_new();
  const sheet = xlsx.utils.aoa_to_sheet(Array.from({ length: 1001 }, () => ["400V"]));
  xlsx.utils.book_append_sheet(book, sheet, "Test");
  assert.equal((await send(new Uint8Array(xlsx.write(book, { type: "buffer", bookType: "xlsx" })), "xlsx")).status, 422);
  const abort = new AbortController();
  const pending = upload(new Request(endpoint, { method: "POST", headers, body: new ReadableStream(), signal: abort.signal, duplex: "half" } as RequestInit));
  const throttled = await send(new Uint8Array());
  assert.equal(throttled.status, 429);
  assert.equal(throttled.headers.get("retry-after"), "2");
  abort.abort();
  assert.equal((await pending).status, 408);
  assert.equal((await send(new Uint8Array(samplePdf(["400V"])))).status, 200);
});

test("来源独立于规格；重复内容按次序定位，伪造不对齐区间被拒绝", () => {
  const result = joinSourceBlocks([{ text: "400V", label: "第 1 页" }, { text: "400V", label: "第 2 页" }]);
  assert.ok(parseSchema.safeParse({ title: "测试", ...result }).success);
  assert.deepEqual(locateSources(result.text, result.sources, ["400V", "400V"]), [["第 1 页"], ["第 2 页"]]);
  assert.equal(parseSchema.safeParse({ title: "测试", ...result, sources: [{ ...result.sources[0], end: 99 }] }).success, false);
});

test("视觉转录：缺配置或授权不外发；授权后返回文本与有效区域", async (context) => {
  const settings = { VISION_API_KEY: "synthetic-key", VISION_BASE_URL: "https://example.test/v1", VISION_MODEL: "synthetic-vision" };
  const before = new Map(Object.keys(settings).map((key) => [key, process.env[key]]));
  for (const key of before.keys()) delete process.env[key];
  context.after(() => { for (const [key, value] of before) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  const image = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  let right = 90;
  const mock = context.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    assert.equal(url, "https://example.test/v1/chat/completions");
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.response_format, { type: "json_object" });
    assert.match(JSON.stringify(body.messages), /data:image\/png;base64,/);
    return Response.json({ id: "vision", model: "synthetic-vision", created: 1, choices: [{ index: 0, finish_reason: "stop",
      message: { role: "assistant", content: JSON.stringify({ blocks: [{ text: "断路器 400V 32A 2台", left: 10, top: 20, right, bottom: 30 }] }) } }] });
  });
  await assert.rejects(visionSource(image, "image/png", true), /未配置截图识别/);
  Object.assign(process.env, settings);
  await assert.rejects(visionSource(image, "image/png", false), /有效演示口令/);
  assert.equal(mock.mock.callCount(), 0);
  const result = await visionSource(image, "image/png", true);
  assert.equal(result.text, "断路器 400V 32A 2台");
  assert.match(result.sources[0].label, /\(10%, 20%\)–\(90%, 30%\)/);
  right = 5;
  await assert.rejects(visionSource(image, "image/png", true), /截图识别失败/);
});
