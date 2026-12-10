"use client";

import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { AlertCircle, ArrowRight, Check, ChevronDown, Download, FileText, History, ListChecks, Pencil, Plus, ScanText, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { editSchema, parseSchema, quantitySchema, type ExportResult, type ParseResult, type Product, type QuoteLine } from "@/lib/contracts";
import { demoText } from "@/lib/demo";
import { audit, candidates, marginBps, money, parseCents } from "@/lib/rules";
import { postJson } from "@/lib/ui";

const column = createColumnHelper<QuoteLine>();
const highlighted = /(IP[0-6X][0-9X]|\d+(?:\.\d+)?\s*(?:V|A)(?![A-Z])|(?<![A-Z])(?:CCC|CE|UL)(?![A-Z]))/gi;
type Step = "draft" | "reviewed" | "exported";

/** 仅将服务端复核后的标准报价写入 Excel；内部成本、毛利和原文不出现在客户版。 */
function saveExcel(xlsx: typeof import("xlsx"), result: ExportResult) {
  const { utils, writeFile } = xlsx;
  const total = result.lines.reduce((sum, item) => sum + item.total, 0);
  const sheet = utils.aoa_to_sheet([
    ["标准报价单"], ["询价项目", result.title], ["说明", "演示数据 · 未含税运 · 不构成实际要约"], [],
    ["序号", "标准 SKU", "品名", "数量", "单价（元）", "小计（元）"],
    ...result.lines.map((item, index) => [index + 1, item.skuCode, item.name, item.quantity, item.unitPrice / 100, item.total / 100]),
    ["合计", null, null, null, null, total / 100],
  ]);
  sheet["!cols"] = [12, 24, 24, 11, 16, 16].map((wch) => ({ wch }));
  for (let row = 6; row <= 6 + result.lines.length; row++) for (const key of [`E${row}`, `F${row}`]) {
    if (sheet[key]?.t === "n") sheet[key].z = "0.00";
  }
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, sheet, "标准报价");
  const safeTitle = result.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 60);
  writeFile(workbook, `标准报价-${safeTitle}.xlsx`);
}

function PriceCell({ line, locked, onStart, onChange, onError, index }: {
  line: QuoteLine; locked: boolean; onStart: () => void; onChange: (value: number) => void; onError: (message: string) => void; index: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const start = () => {
    if (locked) return;
    onStart();
    setInvalid(false);
    setDraft(line.unitPrice === null ? "" : (line.unitPrice / 100).toFixed(2));
  };
  const commit = () => {
    if (draft === null) return;
    const cents = parseCents(draft);
    if (cents === null) { setInvalid(true); onError(`第 ${index} 行单价无效：请输入 0 到 1,000,000 元，最多两位小数。`); }
    else onChange(cents);
    setDraft(null);
  };
  return draft !== null ? <input autoFocus aria-label={`第 ${index} 行单价（元）`} inputMode="decimal" className="field min-h-7 w-23 px-1.5 font-mono text-xs" value={draft}
    onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => {
      if (event.key === "Enter") event.currentTarget.blur();
      if (event.key === "Escape") setDraft(null);
    }} /> : <button type="button" title="双击编辑，或按 Enter" disabled={locked} aria-label={`编辑第 ${index} 行单价，当前 ${line.unitPrice === null ? "未填" : money(line.unitPrice)}`}
    className={`group flex items-center gap-1 whitespace-nowrap rounded font-mono text-xs hover:underline ${invalid ? "text-red-700" : "text-zinc-900"}`}
    onDoubleClick={start} onClick={(event) => { if (event.detail === 0) start(); }}>
    {line.unitPrice === null ? "—" : money(line.unitPrice)}{!locked && <Pencil size={10} className="text-zinc-500" aria-hidden />}
  </button>;
}

/** 人工确认前允许修改 SKU、数量和单价；任何改动都会撤销此前的确认。 */
export function Workbench({ catalog, mode }: { catalog: Product[]; mode: string }) {
  const [title, setTitle] = useState("未命名询价");
  const [text, setText] = useState("");
  const [result, setResult] = useState<ParseResult | null>(null);
  const [lines, setLines] = useState<QuoteLine[]>([]);
  const [ack, setAck] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"parse" | "review" | "export" | null>(null);
  const [step, setStep] = useState<Step>("draft");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const products = useMemo(() => new Map(catalog.map((product) => [product.id, product])), [catalog]);
  const findings = new Map(lines.map((line) => [line.id, audit(line, products.get(line.skuId ?? ""))]));
  const warnings = [...findings.values()].filter((flags) => flags.length).length;
  const total = lines.reduce((sum, line) => sum + (line.quantity ?? 0) * (line.unitPrice ?? 0), 0);
  const complete = lines.length > 0 && lines.every((line) => editSchema.safeParse({ id: line.id, skuId: line.skuId, quantity: line.quantity, unitPrice: line.unitPrice }).success);
  const locked = Boolean(busy) || step === "exported";
  const canSubmit = complete && confirmed && (!warnings || ack) && !busy;

  function invalidateApproval() { setConfirmed(false); setAck(false); setNotice(""); if (step === "reviewed") setStep("draft"); }
  function reset(nextText = "", nextTitle = "未命名询价") {
    setTitle(nextTitle); setText(nextText); setResult(null); setLines([]); setStep("draft"); setConfirmed(false); setAck(false); setError(""); setNotice("");
  }
  function updateLine(id: string, patch: Partial<Pick<QuoteLine, "skuId" | "unitPrice" | "quantity">>) {
    setLines((current) => current.map((line) => line.id === id ? { ...line, ...patch } : line));
    setError(""); invalidateApproval();
  }

  async function parse() {
    const payload = parseSchema.safeParse({ text, title });
    if (!payload.success) { setError("请输入 1–100 字标题和 1–16,000 字询价原文。"); return; }
    setBusy("parse"); setError(""); setNotice("");
    try {
      const parsed = await postJson<ParseResult>("/api/quote/parse", payload.data);
      setLines(parsed.lines); setResult(parsed); setStep("draft"); setConfirmed(false); setAck(false);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "未能完成解析。"); }
    finally { setBusy(null); }
  }

  async function submit(action: "review" | "export") {
    if (!result || !canSubmit) return;
    setBusy(action); setError(""); setNotice("");
    try {
      const xlsx = action === "export" ? await import("xlsx") : null;
      const reviewed = await postJson<ExportResult>("/api/quote/review", { requestId: result.requestId, action, confirmed: true, acknowledgeRisks: ack,
        lines: lines.map(({ id, skuId, quantity, unitPrice }) => editSchema.parse({ id, skuId, quantity, unitPrice })) });
      setStep(action === "export" ? "exported" : "reviewed");
      if (xlsx) saveExcel(xlsx, reviewed);
      setNotice(xlsx ? "已发起下载：Excel 仅包含客户版报价字段。" : "已保存人工审校结果，可以导出标准报价。");
    } catch (issue) { setError(issue instanceof Error ? issue.message : "未能完成审校。"); }
    finally { setBusy(null); }
  }

  const columns = [
    column.accessor("spec", { id: "raw", header: "原始描述", cell: ({ getValue }) => <span className="line-clamp-2 min-w-20 break-all text-zinc-600" title={getValue().raw}>{getValue().raw}</span> }),
    column.accessor("spec", { id: "spec", header: "提取规格", cell: ({ getValue }) => {
      const spec = getValue();
      return <div className="min-w-20"><div className="font-medium">{spec.category ?? "未知品类"}</div><div className="mt-1 whitespace-nowrap font-mono text-[10px] text-zinc-600">{spec.voltage === null ? "—" : `${spec.voltage}V`} / {spec.current === null ? "—" : `${spec.current}A`}</div>
        <div className="mt-1 text-[10px] text-zinc-600">{[spec.protection, ...spec.certifications].filter(Boolean).join(" · ") || "无显式 IP／认证"}</div></div>;
    } }),
    column.accessor("skuId", { header: "匹配标准 SKU", cell: ({ row }) => {
      const line = row.original;
      const options = candidates(line.spec, catalog);
      return <select aria-label={`第 ${row.index + 1} 行匹配标准 SKU`} className="field w-full min-w-27 px-1.5 font-mono text-[10px]" value={line.skuId ?? ""} disabled={locked}
        onChange={(event) => updateLine(line.id, { skuId: event.target.value || null, unitPrice: products.get(event.target.value)?.standardPrice ?? null })}>
        <option value="">{options.length ? "请选择" : "暂无匹配"}</option>{options.map((product) => <option key={product.id} value={product.id}>{product.skuCode} · {product.ratedVoltage}V/{product.ratedCurrent}A</option>)}
      </select>;
    } }),
    column.accessor("quantity", { header: "数量", cell: ({ row, getValue }) => <input aria-label={`第 ${row.index + 1} 行数量`} type="number" min="1" max="100000" step="1" disabled={locked} value={getValue() ?? ""} className="field w-14 px-1.5 font-mono text-xs"
      onChange={(event) => { const quantity = quantitySchema.safeParse(event.target.valueAsNumber); updateLine(row.original.id, { quantity: quantity.success ? quantity.data : null }); }} /> }),
    column.accessor("unitPrice", { header: "单价 / 毛利", cell: ({ row }) => {
      const line = row.original;
      const product = products.get(line.skuId ?? "");
      const margin = product ? marginBps(line.unitPrice, product.baseCost) : null;
      return <div className="min-w-19"><PriceCell line={line} index={row.index + 1} locked={locked} onStart={invalidateApproval} onError={setError} onChange={(unitPrice) => updateLine(line.id, { unitPrice })} />
        <div className="mt-1 whitespace-nowrap font-mono text-[10px] text-zinc-600">{margin === null ? "毛利 —" : `${(margin / 100).toFixed(2)}%`}</div></div>;
    } }),
    column.display({ id: "status", header: "防呆状态", cell: ({ row }) => {
      const flags = findings.get(row.original.id) ?? [];
      return flags.length ? <details className="max-w-42"><summary className="list-none" title={flags.map((flag) => flag.message).join("\n")}><Badge variant="warning"><AlertCircle size={11} /> {flags.length} 项预警</Badge></summary>
        <ul className="mt-2 min-w-25 space-y-1 text-xs leading-5 text-red-800">{flags.map((flag) => <li key={flag.code}>{flag.message}</li>)}</ul></details>
        : <Badge variant="success"><Check size={11} /> 通过</Badge>;
    } }),
  ];
  const table = useReactTable({ data: lines, columns, getCoreRowModel: getCoreRowModel(), getRowId: (line) => line.id });

  return <div className="mx-auto max-w-425 px-4 py-6 sm:px-7 lg:px-7 lg:py-8">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div><p className="eyebrow mb-2">工作区 / 01</p><h1 className="text-3xl font-semibold tracking-tight">非标询价工作台</h1><p className="mt-2 text-sm leading-6 text-zinc-600">从杂乱询价原文，到可追溯、可人工复核的标准报价。</p></div>
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!!busy} onClick={() => reset()}><Plus />新建询价</Button>
        <Button variant="outline" disabled={!!busy} onClick={() => reset(demoText, "配电柜辅料 · 样例询价")}><FileText />填充典型样本</Button>
        <Button disabled={!canSubmit} onClick={() => submit("export")}><Download />{busy === "export" ? "正在生成…" : "导出标准报价 Excel"}</Button></div>
    </header>
    <div className="mb-5 flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-xs text-zinc-600">
      <FileText size={14} aria-hidden /><span>录入原文</span><ArrowRight size={12} aria-hidden /><ScanText size={14} aria-hidden /><span>提取与核验</span><ArrowRight size={12} aria-hidden /><ShieldCheck size={14} aria-hidden /><span className="font-medium text-zinc-900">人工确认后导出</span>
      <Badge className="ml-auto">{result?.mode ?? mode}</Badge>
    </div>
    {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
    {!catalog.length && <p role="alert" className="mb-4 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm">标准库未就绪。启动 PostgreSQL 后执行 <code>pnpm db:push</code> 和 <code>pnpm db:seed</code>，再刷新页面。</p>}
    <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section className="panel min-w-0 overflow-hidden" aria-labelledby="input-heading">
        <div className="flex items-start gap-3 border-b border-zinc-200 px-4 py-4 sm:px-5"><span className="grid size-9 shrink-0 place-items-center rounded-lg border border-zinc-200 bg-zinc-50"><FileText size={17} aria-hidden /></span><div><h2 id="input-heading" className="text-base font-semibold">原始非标询价</h2><p className="mt-1 text-xs leading-5 text-zinc-600">粘贴来自微信、PDF 或 Excel 的文本。</p></div></div>
        <div className="space-y-4 p-4 sm:p-5">
          <label className="block"><span className="mb-1.5 block text-xs font-medium">询价标题</span><input className="field w-full" value={title} maxLength={100} disabled={!!busy} onChange={(event) => { reset(text, event.target.value); }} /></label>
          <label className="block"><span className="mb-1.5 block text-xs font-medium">询价原文</span><textarea className="field min-h-52 w-full resize-y py-3 font-mono text-xs leading-6" maxLength={16_000} value={text} disabled={!!busy}
            onChange={(event) => reset(event.target.value, title)} placeholder="将询价原文粘贴在这里。也可以点上方「填充典型样本」。" /></label>
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono text-xs text-zinc-500">{text.length.toLocaleString()} / 16,000 字</span>
            <Button disabled={!!busy || !text.trim() || !catalog.length} onClick={parse}><ScanText />{busy === "parse" ? "正在解析与核验…" : "AI 解析与防呆核验"}</Button></div>
          <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3"><h3 className="text-xs font-medium">规格高亮预览</h3>
            {text ? <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-xs leading-6 text-zinc-700">{text.split(highlighted).map((part, index) => index % 2 ? <mark key={index} className="rounded bg-zinc-200 px-0.5 text-zinc-950">{part}</mark> : part)}</pre>
              : <p className="mt-2 text-xs leading-5 text-zinc-500">原文中的电压、电流、防护和常见认证将在此标出。</p>}</div>
          <p className="text-xs leading-5 text-zinc-500">{mode.startsWith("AI") ? "模型模式会把原文发送至配置的服务，请只提交允许外发的内容。" : "本地规则演示仅识别有限写法，不连接模型服务；请逐行核对原文。"}</p>
        </div>
      </section>
      <div className="min-w-0 space-y-4">
        <section className="panel min-w-0" aria-labelledby="bom-heading">
          <div className="flex items-start justify-between gap-2 px-4 py-4 sm:px-5"><div className="flex items-start gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg border border-zinc-200 bg-zinc-50"><ListChecks size={17} aria-hidden /></span>
            <div><h2 id="bom-heading" className="text-base font-semibold">BOM 报价明细</h2><p className="mt-1 text-xs leading-5 text-zinc-600">切换 SKU 或双击单价，实时更新核验结果。</p></div></div>
            <Badge>{step === "exported" ? "已生成导出" : step === "reviewed" ? "已审校" : result ? `${lines.length} 条待审` : "待解析"}</Badge></div>
          {lines.length ? <>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="可滚动的 BOM 报价表"><table className="grid-table min-w-130"><thead>{table.getHeaderGroups().map((group) => <tr key={group.id}>{group.headers.map((header) => <th key={header.id} scope="col">{flexRender(header.column.columnDef.header, header.getContext())}</th>)}</tr>)}</thead>
              <tbody>{table.getRowModel().rows.map((row) => <tr key={row.id} className="hover:bg-zinc-50">{row.getVisibleCells().map((cell) => <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}</tr>)}</tbody></table></div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-4 py-3 text-xs sm:px-5"><span className="text-zinc-600">{lines.length} 条明细 · {warnings} 条有预警</span><span className="flex items-center gap-2">报价合计 <strong className="font-mono text-sm">{money(total)}</strong></span></div>
            <div className="space-y-3 px-4 py-4 text-xs sm:px-5">
              {!complete && <p className="leading-5 text-red-800">须补齐数量和单价，并选择同品类 SKU；品类无法识别时请补充原文后重新解析。</p>}
              <label className="flex items-start gap-2 leading-5"><input type="checkbox" className="mt-0.5 size-4 accent-zinc-900" checked={confirmed} disabled={locked} onChange={(event) => setConfirmed(event.target.checked)} />我已逐行核对规格、数量及报价，确认这不是自动定价。</label>
              {!!warnings && <label className="flex items-start gap-2 leading-5 text-red-900"><input type="checkbox" className="mt-0.5 size-4 accent-zinc-900" checked={ack} disabled={locked} onChange={(event) => setAck(event.target.checked)} />我已核对红色预警，确认知悉这些例外；该确认不等同于合规认证。</label>}
              {step !== "exported" && <Button variant="outline" disabled={!canSubmit || step === "reviewed"} onClick={() => submit("review")}><ShieldCheck />{busy === "review" ? "正在保存…" : "保存审校"}</Button>}
            </div>
          </> : <div className="mx-4 mb-4 grid min-h-65 place-items-center rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-5 text-center sm:mx-5"><div><ListChecks size={24} className="mx-auto mb-3 text-zinc-500" aria-hidden /><p className="text-sm font-medium">{busy === "parse" ? "正在抽取和校验规格" : "还没有报价明细"}</p><p className="mt-2 text-xs leading-5 text-zinc-600">填充典型样本或粘贴询价原文，解析结果会出现在这里。</p></div></div>}
        </section>
        <details className="panel group" open={result ? true : undefined}>
          <summary className="flex list-none items-center gap-3 px-4 py-4 sm:px-5"><History size={17} aria-hidden /><span className="flex-1 text-sm font-semibold">历史相似报价参考</span><Badge>{result?.history.length ?? 0} 份</Badge><ChevronDown size={16} className="text-zinc-500 group-open:rotate-180" aria-hidden /></summary>
          <div className="grid gap-3 border-t border-zinc-200 p-4 sm:grid-cols-2 sm:p-5">
            {result?.history.length ? result.history.map((history) => <article key={history.id} className="rounded-lg border border-zinc-200 p-3"><div className="flex flex-wrap justify-between gap-1.5"><h3 className="text-sm font-medium">{history.title}</h3><Badge>{history.similarity}% 相似</Badge></div>
              <ul className="my-2 space-y-1 font-mono text-[11px] leading-5 text-zinc-600">{history.details.map(({ skuCode, quantity, unitPrice }) => <li key={skuCode}>{skuCode} × {quantity} · {money(unitPrice)}</li>)}</ul><p className="text-xs">合计 <strong className="font-mono">{money(history.total)}</strong></p></article>)
              : <p className="text-xs text-zinc-600">解析后按品类和额定规格召回，历史价不参与自动报价。</p>}
          </div>
        </details>
      </div>
    </div>
  </div>;
}
