"use client";

import { createColumnHelper, flexRender, getCoreRowModel, useReactTable, type CellContext } from "@tanstack/react-table";
import { AlertCircle, ArrowRight, Check, ChevronDown, Download, FileText, History, ListChecks, Pencil, Plus, ScanText, ShieldCheck, Unlock, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fieldLabels, editSchema, maxQuoteLines, maxQuoteText, maxUploadBytes, parseSchema, quantitySchema, uploadKinds, type ExportResult, type ParseProgress, type ParseResult, type PublicProduct, type QuoteLine, type ReviewResult, type RiskFlag, type SourceSpan, type UploadResult } from "@/lib/contracts";
import { demoText } from "@/lib/demo";
import { auditPublic, candidates, money, parseCents } from "@/lib/rules";
import { postJson, postQuoteStream } from "@/lib/ui";

const column = createColumnHelper<QuoteLine>();
const highlighted = /(IP[0-6X][0-9X]|\d+(?:\.\d+)?\s*(?:V|A)(?![A-Z])|(?<![A-Z])(?:CCC|CE|UL)(?![A-Z]))/gi;
const draftStorageKey = "quote-workbench:draft:v1";
const textUploadKinds = ["xlsx", "xls", "pdf"] as const;
const serverMarginFlag: RiskFlag = { code: "margin", message: "[毛利预警] 服务端核验：单价为零，或毛利率低于 15% 红线。" };
const localZeroPriceFlag: RiskFlag = { code: "margin", message: "[零价预警] 本地预检：单价为 ¥0.00，提交审校时服务端还将核验 15% 毛利红线。" };
type Step = "draft" | "reviewed" | "exported";
type LinePatch = Partial<Pick<QuoteLine, "skuId" | "unitPrice" | "quantity" | "needsConfirmation">>;

type BomTableMeta = {
  catalog: PublicProduct[];
  products: Map<string, PublicProduct>;
  findings: Map<string, RiskFlag[]>;
  locked: boolean;
  updateLine: (id: string, patch: LinePatch) => void;
  setError: (message: string) => void;
};

type SavedDraft = {
  title: string;
  text: string;
  parsedText: string;
  sources: SourceSpan[];
  result: ParseResult | null;
  lines: QuoteLine[];
  step: Step;
  ack: boolean;
  confirmed: boolean;
  localOnly: boolean;
  marginLineIds: string[];
};

/** 仅将服务端复核后的标准报价写入 Excel；内部成本、毛利和原文不出现在客户版。 */
function saveExcel(xlsx: typeof import("xlsx"), result: ExportResult) {
  try {
    const { utils } = xlsx;
    const total = result.lines.reduce((sum, item) => sum + item.total, 0);
    const sheet = utils.aoa_to_sheet([
      ["标准报价单"], ["询价项目", result.title], ["说明", "演示数据 · 未含税运 · 不构成实际要约"], [],
      ["序号", "标准 SKU", "品名", "型号规格", "数量", "单价（元）", "小计（元）", "备注 / 预警"],
      ...result.lines.map((item, index) => [
        index + 1, item.skuCode, item.name, item.specSummary ?? "", item.quantity,
        item.unitPrice / 100, item.total / 100, item.warnings?.join("；") ?? "",
      ]),
      ["合计", null, null, null, null, null, total / 100, null],
    ]);
    sheet["!cols"] = [8, 22, 22, 28, 10, 14, 14, 34].map((wch) => ({ wch }));
    for (let row = 6; row <= 6 + result.lines.length; row++) for (const key of [`F${row}`, `G${row}`]) {
      if (sheet[key]?.t === "n") sheet[key].z = "0.00";
    }
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, sheet, "标准报价");
    const safeTitle = (result.title || "未命名询价").replace(/[\\/:*?"<>|\x00-\x1f·\s]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "报价单";
    const filename = `标准报价-${safeTitle}.xlsx`;
    const buffer = xlsx.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    throw new Error("浏览器未允许下载或写入 Excel 文件失败，请检查下载权限后重试。");
  }
}

/** 解析数量输入：允许整数及带常见数量单位的整数（如“12台”），拒绝小数和越界值。 */
function parseQuantityInput(raw: string): number | null {
  const trimmed = raw.trim();
  const match = /^(\d+)(?:\s*(?:台|只|个|件|套|pcs))?$/i.exec(trimmed);
  if (!match) return null;
  const parsed = quantitySchema.safeParse(Number(match[1]));
  return parsed.success ? parsed.data : null;
}

function QuantityCell({ line, locked, onChange, onError, index }: {
  line: QuoteLine; locked: boolean; onChange: (value: number | null) => void; onError: (message: string) => void; index: number;
}) {
  const [draft, setDraft] = useState(() => (line.quantity === null ? "" : String(line.quantity)));
  const [editing, setEditing] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const skipBlur = useRef(false);

  useEffect(() => {
    if (!editing) {
      setDraft(line.quantity === null ? "" : String(line.quantity));
      if (line.quantity !== null) setInvalid(false);
    }
  }, [line.quantity, editing]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setInvalid(false);
      if (line.quantity !== null) onChange(null);
      return;
    }
    const parsed = parseQuantityInput(trimmed);
    if (parsed !== null) {
      setInvalid(false);
      setDraft(String(parsed));
      if (parsed !== line.quantity) onChange(parsed);
      return;
    }
    setInvalid(true);
    if (line.quantity !== null) onChange(null);
    onError(`第 ${index} 行数量无效（“${trimmed}”）：请输入 1 到 100,000 的正整数。`);
  };

  return <div>
    <input
      aria-label={`第 ${index} 行数量`}
      type="text"
      inputMode="numeric"
      disabled={locked}
      value={draft}
      className={`field w-16 px-1.5 font-mono text-xs ${invalid ? "border-red-400 text-red-700" : ""}`}
      onFocus={() => setEditing(true)}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        const trimmed = next.trim();
        if (!trimmed) {
          setInvalid(false);
          onChange(null);
          return;
        }
        if (/^\d+$/.test(trimmed)) {
          const parsed = quantitySchema.safeParse(Number(trimmed));
          if (parsed.success) {
            setInvalid(false);
            onChange(parsed.data);
          }
        }
      }}
      onBlur={() => {
        setEditing(false);
        if (skipBlur.current) { skipBlur.current = false; return; }
        commit(draft);
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          const current = parseQuantityInput(draft) ?? line.quantity ?? 0;
          const next = Math.min(100_000, Math.max(1, current + (event.key === "ArrowUp" ? 1 : -1)));
          setDraft(String(next));
          setInvalid(false);
          onChange(next);
        } else if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          skipBlur.current = true;
          setDraft(line.quantity === null ? "" : String(line.quantity));
          setInvalid(false);
          setEditing(false);
          event.currentTarget.blur();
        }
      }}
    />
    {invalid && <p className="mt-1 text-[10px] leading-4 text-red-700">1–100,000 正整数</p>}
  </div>;
}

function PriceCell({ line, locked, onChange, onError, index }: {
  line: QuoteLine; locked: boolean; onChange: (value: number) => void; onError: (message: string) => void; index: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalidMessage, setInvalidMessage] = useState("");
  const skipBlur = useRef(false);

  useEffect(() => {
    if (locked && draft !== null) {
      setDraft(null);
      setInvalidMessage("");
    }
  }, [locked, draft]);

  const start = () => {
    if (locked) return;
    setInvalidMessage("");
    setDraft(line.unitPrice === null ? "" : (line.unitPrice / 100).toFixed(2));
  };

  const commit = () => {
    if (skipBlur.current) { skipBlur.current = false; setDraft(null); setInvalidMessage(""); return; }
    if (draft === null) return;
    const cents = parseCents(draft);
    if (cents === null) {
      const msg = `第 ${index} 行单价无效：请输入 0 到 1,000,000 元，最多两位小数。`;
      setInvalidMessage("0–1,000,000，最多两位小数");
      onError(msg);
      return;
    }
    setInvalidMessage("");
    if (cents !== line.unitPrice) onChange(cents);
    setDraft(null);
  };

  if (draft !== null) {
    return <div className="min-w-24">
      <input
        autoFocus
        aria-label={`第 ${index} 行单价（元）`}
        inputMode="decimal"
        className={`field min-h-9 w-24 px-1.5 font-mono text-xs ${invalidMessage ? "border-red-400 text-red-700" : ""}`}
        value={draft}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => { setDraft(event.target.value); if (invalidMessage) setInvalidMessage(""); }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); commit(); }
          if (event.key === "Escape") { event.preventDefault(); skipBlur.current = true; setDraft(null); setInvalidMessage(""); }
        }}
      />
      {invalidMessage && <p className="mt-1 text-[10px] leading-4 text-red-700">{invalidMessage}</p>}
    </div>;
  }

  return <button
    type="button"
    title="点击编辑单价（Enter 保存，Esc 取消）"
    disabled={locked}
    aria-label={`编辑第 ${index} 行单价，当前 ${line.unitPrice === null ? "未填" : money(line.unitPrice)}`}
    className="group flex min-h-10 w-full min-w-20 items-center justify-start gap-1.5 whitespace-nowrap rounded-md px-2 py-1.5 font-mono text-xs text-zinc-900 transition-colors hover:bg-zinc-100 sm:min-h-8"
    onClick={start}>
    <span>{line.unitPrice === null ? "—" : money(line.unitPrice)}</span>
    {!locked && <Pencil size={11} className="shrink-0 text-zinc-500" aria-hidden />}
  </button>;
}

/** 以下单元格组件均定义在模块顶层，避免 TanStack Table flexRender 在每次渲染时重建组件导致输入框失焦。 */
function RawCell({ getValue, row }: CellContext<QuoteLine, QuoteLine["spec"]>) {
  const spec = getValue();
  return <div>
    <span className="line-clamp-2 min-w-20 break-all text-zinc-600" title={spec.raw}>{spec.raw}</span>
    {!!row.original.sources?.length && <details className="mt-1 text-[10px] text-zinc-600"><summary>文件来源</summary>
      <ul>{row.original.sources.map((label) => <li key={label}>{label}</li>)}</ul></details>}
  </div>;
}

function SpecCell({ getValue }: CellContext<QuoteLine, QuoteLine["spec"]>) {
  const spec = getValue();
  return <div className="min-w-20">
    <div className="font-medium">{spec.category ?? "未知品类"}</div>
    <div className="mt-1 whitespace-nowrap font-mono text-[10px] text-zinc-600">{spec.voltage === null ? "—" : `${spec.voltage}V`} / {spec.current === null ? "—" : `${spec.current}A`}</div>
    <div className="mt-1 text-[10px] text-zinc-600">{[spec.protection, ...(spec.certifications ?? [])].filter(Boolean).join(" · ") || "无明确 IP／认证"}</div>
  </div>;
}

function SkuCell({ row, table }: CellContext<QuoteLine, string | null>) {
  const meta = table.options.meta as BomTableMeta;
  const line = row.original;
  const options = line.spec.category ? candidates(line.spec, meta.catalog) : meta.catalog;
  const byId = new Map(options.map((product) => [product.id, product]));
  const quick = (line.candidateSkuIds ?? []).flatMap((id) => byId.get(id) ?? []);
  const quickIds = new Set(quick.map(({ id }) => id));
  const renderOption = (product: PublicProduct) => <option key={product.id} value={product.id}>{product.skuCode} · {product.ratedVoltage}V/{product.ratedCurrent}A</option>;
  return <div>
    {line.confirmationQuestion && (line.needsConfirmation ? <div className="mb-2 min-w-40 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs leading-5 text-amber-950">
      <Badge variant="warning">待确认</Badge> {line.missingFields?.map((field) => fieldLabels[field]).join("、")}
      <p className="my-1 whitespace-normal">{line.confirmationQuestion}</p>
      <button type="button" className="font-medium underline underline-offset-2" disabled={meta.locked}
        onClick={() => meta.updateLine(line.id, { needsConfirmation: false })}>标记已确认</button>
    </div> : <Badge className="mb-1" variant="success">已人工确认</Badge>)}
    <select aria-label={`第 ${row.index + 1} 行匹配标准 SKU`} className="field w-full min-w-27 px-1.5 font-mono text-[10px]" value={line.skuId ?? ""} disabled={meta.locked}
      onChange={(event) => meta.updateLine(line.id, { needsConfirmation: !event.target.value && !!line.confirmationQuestion, skuId: event.target.value || null, unitPrice: meta.products.get(event.target.value)?.standardPrice ?? null })}>
      <option value="">{options.length ? "请选择" : "暂无匹配"}</option>
      {!!quick.length && <optgroup label="混合召回 · Top 5">{quick.map(renderOption)}</optgroup>}
      {options.filter(({ id }) => !quickIds.has(id)).map(renderOption)}
    </select>
    {line.matched_by === "alias_flywheel" && <Badge className="mt-1">别名命中</Badge>}
  </div>;
}

function QuantityTableCell({ row, table }: CellContext<QuoteLine, number | null>) {
  const meta = table.options.meta as BomTableMeta;
  return <QuantityCell line={row.original} index={row.index + 1} locked={meta.locked} onError={meta.setError} onChange={(quantity) => meta.updateLine(row.original.id, { quantity })} />;
}

function PriceTableCell({ row, table }: CellContext<QuoteLine, number | null>) {
  const meta = table.options.meta as BomTableMeta;
  const line = row.original;
  if (line.needsConfirmation) return <span className="text-zinc-500">暂不报价</span>;
  return <PriceCell line={line} index={row.index + 1} locked={meta.locked} onError={meta.setError} onChange={(unitPrice) => meta.updateLine(line.id, { unitPrice })} />;
}

function StatusCell({ row, table }: CellContext<QuoteLine, unknown>) {
  const meta = table.options.meta as BomTableMeta;
  const flags = meta.findings.get(row.original.id) ?? [];
  const hasMargin = flags.some((flag) => flag.code === "margin");
  return flags.length ? <details className="max-w-44" open={hasMargin || undefined}><summary className="list-none" title={flags.map((flag) => flag.message).join("\n")}><Badge variant="warning" className={hasMargin ? "border-red-300 bg-red-100 text-red-900" : undefined}><AlertCircle size={11} /> {flags.length} 项预警{hasMargin ? "（含毛利）" : ""}</Badge></summary>
    <ul className="mt-2 min-w-25 space-y-1 text-xs leading-5 text-red-800">{flags.map((flag) => <li key={flag.code} className={flag.code === "margin" ? "font-semibold text-red-900" : undefined}>{flag.message}</li>)}</ul></details>
    : <Badge variant="success"><Check size={11} /> 通过</Badge>;
}

const bomColumns = [
  column.accessor("spec", { id: "raw", header: "原始描述", cell: RawCell }),
  column.accessor("spec", { id: "spec", header: "提取规格", cell: SpecCell }),
  column.accessor("skuId", { header: "匹配标准 SKU", cell: SkuCell }),
  column.accessor("quantity", { header: "数量", cell: QuantityTableCell }),
  column.accessor("unitPrice", { header: "单价", cell: PriceTableCell }),
  column.display({ id: "status", header: "防呆状态", cell: StatusCell }),
];

/** 人工确认前允许修改 SKU、数量和单价；任何改动都会撤销此前的确认。 */
export function Workbench({ catalog, mode, visionEnabled = false }: { catalog: PublicProduct[]; mode: string; visionEnabled?: boolean }) {
  const [title, setTitle] = useState("未命名询价");
  const [text, setText] = useState("");
  const [parsedText, setParsedText] = useState("");
  const [sources, setSources] = useState<SourceSpan[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [passcode, setPasscode] = useState("");
  const [localOnly, setLocalOnly] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<ParseResult | null>(null);
  const [lines, setLines] = useState<QuoteLine[]>([]);
  const [streamRows, setStreamRows] = useState<ParseProgress[]>([]);
  const [ack, setAck] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"upload" | "parse" | "review" | "export" | null>(null);
  const [step, setStep] = useState<Step>("draft");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [marginLineIds, setMarginLineIds] = useState<string[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  const products = useMemo(() => new Map(catalog.map((product) => [product.id, product])), [catalog]);
  const marginSet = useMemo(() => new Set(marginLineIds), [marginLineIds]);
  const findings = useMemo(() => new Map(lines.map((line) => {
    const base = auditPublic(line, products.get(line.skuId ?? ""));
    if (marginSet.has(line.id)) return [line.id, [...base, serverMarginFlag]];
    if (line.unitPrice === 0 && Boolean(line.skuId)) return [line.id, [...base, localZeroPriceFlag]];
    return [line.id, base];
  })), [lines, products, marginSet]);

  const warnings = [...findings.values()].filter((flags) => flags.length).length;
  const serverMarginCount = lines.filter((line) => marginSet.has(line.id)).length;
  const localZeroPriceCount = lines.filter((line) => !marginSet.has(line.id) && line.unitPrice === 0 && Boolean(line.skuId)).length;
  const totalMarginWarnings = serverMarginCount + localZeroPriceCount;
  const total = lines.reduce((sum, line) => sum + (line.quantity ?? 0) * (line.unitPrice ?? 0), 0);
  const complete = lines.length > 0 && lines.every((line) => editSchema.safeParse({ id: line.id, skuId: line.skuId, quantity: line.quantity, unitPrice: line.unitPrice }).success);
  const locked = Boolean(busy) || step === "reviewed" || step === "exported";
  const canSubmit = complete && confirmed && (!warnings || ack) && !busy;
  const canPersistSession = Boolean(result?.canPersist && passcode.trim());
  const allowedKinds = visionEnabled ? uploadKinds : textUploadKinds;
  const kind = file?.name.split(".").at(-1)?.toLowerCase();
  const isImage = kind === "png" || kind === "jpg" || kind === "jpeg" || kind === "webp";
  const lineCount = useMemo(() => text.split(/\r?\n/).filter((row) => row.trim()).length, [text]);
  const textDirty = Boolean(result && lines.length > 0 && text !== parsedText);
  const hasWork = Boolean(text.trim() || lines.length || (title.trim() && title.trim() !== "未命名询价"));

  /** 启动时恢复本地草稿（不含口令）。 */
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(draftStorageKey);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<SavedDraft>;
        if (typeof saved.text === "string" || (Array.isArray(saved.lines) && saved.lines.length > 0)) {
          if (typeof saved.title === "string") setTitle(saved.title);
          if (typeof saved.text === "string") setText(saved.text);
          if (typeof saved.parsedText === "string") setParsedText(saved.parsedText);
          if (Array.isArray(saved.sources)) setSources(saved.sources);
          if (saved.result) {
            setResult(saved.result);
            setHistoryOpen(saved.result.history.length > 0);
          }
          if (Array.isArray(saved.lines)) setLines(saved.lines);
          if (saved.step === "draft" || saved.step === "reviewed" || saved.step === "exported") setStep(saved.step);
          if (typeof saved.ack === "boolean") setAck(saved.ack);
          if (typeof saved.confirmed === "boolean") setConfirmed(saved.confirmed);
          if (typeof saved.localOnly === "boolean") setLocalOnly(saved.localOnly);
          if (Array.isArray(saved.marginLineIds)) setMarginLineIds(saved.marginLineIds);
          if ((saved.text && saved.text.trim()) || (Array.isArray(saved.lines) && saved.lines.length > 0)) {
            setNotice("已自动恢复上次未完成的本地草稿。");
          }
        }
      }
    } catch {
      window.localStorage.removeItem(draftStorageKey);
    } finally {
      setHydrated(true);
    }
  }, []);

  /** 自动持久化当前草稿至 localStorage（绝不写入口令）。 */
  useEffect(() => {
    if (!hydrated) return;
    try {
      if (!hasWork) {
        window.localStorage.removeItem(draftStorageKey);
        return;
      }
      const payload: SavedDraft = { title, text, parsedText, sources, result, lines, step, ack, confirmed, localOnly, marginLineIds };
      window.localStorage.setItem(draftStorageKey, JSON.stringify(payload));
    } catch {
      // 忽略存储配额或隐私模式异常
    }
  }, [hydrated, hasWork, title, text, parsedText, sources, result, lines, step, ack, confirmed, localOnly, marginLineIds]);

  /** 未导出前离开或刷新页面提醒。 */
  useEffect(() => {
    if (!hasWork || step === "exported") return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasWork, step]);

  function invalidateApproval() {
    setConfirmed(false);
    setAck(false);
    if (step === "reviewed") setStep("draft");
  }
  function reset(nextText = "", nextTitle = "未命名询价", nextSources: SourceSpan[] = []) {
    setTitle(nextTitle); setText(nextText); setParsedText(""); setResult(null); setLines([]); setStep("draft");
    setConfirmed(false); setAck(false); setError(""); setNotice(""); setSources(nextSources); setMarginLineIds([]); setHistoryOpen(false);
  }
  function clearUpload() {
    if (fileInput.current) fileInput.current.value = "";
    setFile(null);
  }
  function handleNewQuote() {
    if (hasWork && !window.confirm("当前有未完成的询价内容，确定清空并新建询价吗？")) return;
    clearUpload();
    setPasscode("");
    setLocalOnly(false);
    reset();
    try { window.localStorage.removeItem(draftStorageKey); } catch { /* ignore */ }
  }
  function handleFillDemo() {
    if (lines.length === 0 && text === demoText && title === "配电柜辅料 · 样例询价") {
      setNotice("当前已是典型样本原文，无需重复填充。");
      return;
    }
    if ((lines.length > 0 || (hasWork && text !== demoText)) && !window.confirm("填充典型样本将覆盖当前询价内容和已解析明细，是否继续？")) return;
    clearUpload();
    reset(demoText, "配电柜辅料 · 样例询价");
  }
  function unlockEditing() {
    setStep("draft");
    setConfirmed(false);
    setAck(false);
    setError("");
    setNotice("已解锁编辑，保留当前手工改价与选型；修改完成后请重新确认审校。");
  }
  function updateLine(id: string, patch: LinePatch) {
    setLines((current) => current.map((line) => line.id === id ? { ...line, ...patch, matched_by: "skuId" in patch && patch.skuId !== line.skuId ? undefined : line.matched_by } : line));
    if ("skuId" in patch || "unitPrice" in patch) {
      setMarginLineIds((current) => current.filter((item) => item !== id));
    }
    setError("");
    invalidateApproval();
  }

  /** 先校验并提取文件文本，提取成功后再询问是否覆盖当前输入与明细。 */
  async function upload() {
    if (!file || !allowedKinds.some((option) => option === kind)) {
      setError(visionEnabled ? "请选择 XLSX、XLS、PDF、PNG、JPEG 或 WebP 文件。" : "请选择 XLSX、XLS 或 PDF 文件。");
      return;
    }
    if (file.size === 0 || file.size > maxUploadBytes) { setError("请上传非空且不超过 3 MiB 的文件。"); return; }
    setBusy("upload"); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/quote/upload?kind=${kind}`, { method: "POST", body: file, headers: {
        "content-type": "application/octet-stream", ...(isImage && passcode.trim() ? { "x-demo-passcode": passcode.trim() } : {}),
      } });
      const payload = await response.json() as UploadResult & { error?: string };
      if (!response.ok) throw new Error(payload.error || "文件转换失败。");
      if ((text.trim() || lines.length) && !window.confirm("文件转换成功，是否用新内容替换当前输入和已解析明细？")) {
        setNotice("已取消替换，保留当前输入与报价明细。");
        return;
      }
      const nextTitle = payload.title && (!title.trim() || title.trim() === "未命名询价") ? payload.title : title;
      reset(payload.text, nextTitle, payload.sources);
      setNotice(isImage
        ? "截图转录完成。请对照截图核对文字，区域为模型估计。"
        : `已转换 ${payload.sources.length} 个来源块${payload.title && nextTitle === payload.title ? `，并自动填入标题「${payload.title}」` : ""}，请核对后解析。`);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "文件转换失败。"); }
    finally { setBusy(null); }
  }

  async function parse() {
    const payload = parseSchema.safeParse({ text, title, ...(localOnly ? { engine: "local" } : {}), ...(sources.length ? { sources } : {}) });
    if (!payload.success) { setError("请输入 1–100 字标题和 1–16,000 字询价原文。"); return; }
    if (lines.length > 0 && !window.confirm("重新解析将覆盖当前 BOM 明细及手工改价，是否继续？")) return;
    setBusy("parse"); setError(""); setNotice(""); setMarginLineIds([]);
    try {
      const parsed = await postQuoteStream(payload.data, passcode.trim(), (event) => {
        if (event.type === "start" && event.notice) setNotice(event.notice);
        if (event.type === "row") setStreamRows((previous) => {
          const next = previous.slice();
          next[event.index] = event;
          return next;
        });
      });
      setLines(parsed.lines);
      setResult(parsed);
      setParsedText(text);
      setStep("draft");
      setConfirmed(false);
      setAck(false);
      setHistoryOpen(parsed.history.length > 0);
      setNotice(parsed.notice ?? "");
    } catch (issue) {
      setLines([]);
      setResult(null);
      setParsedText("");
      setStep("draft");
      setConfirmed(false);
      setAck(false);
      setHistoryOpen(false);
      setError(issue instanceof Error ? issue.message : "未能完成解析。");
    }
    finally { setStreamRows([]); setBusy(null); }
  }

  async function submit(action: "review" | "export") {
    if (!result || !canSubmit) return;
    setBusy(action); setError(""); setNotice("");
    try {
      const xlsx = action === "export" ? await import("xlsx") : null;
      const reviewed = await postJson<ReviewResult>("/api/quote/review", {
        requestId: result.requestId,
        reviewToken: result.reviewToken,
        action,
        confirmed: true,
        acknowledgeRisks: ack,
        title: title.trim() || result.title,
        lines: lines.map(({ id, skuId, quantity, unitPrice }) => editSchema.parse({ id, skuId, quantity, unitPrice })),
      }, passcode.trim());
      const flaggedMarginIds = reviewed.lines.filter((item) => item.marginWarning && item.id).map((item) => item.id!);
      setMarginLineIds(flaggedMarginIds);
      setStep(action === "export" ? "exported" : "reviewed");
      if (xlsx) saveExcel(xlsx, reviewed);
      const marginTip = flaggedMarginIds.length ? `（注意：服务端核验发现 ${flaggedMarginIds.length} 条明细触发毛利红线预警，已在表中标红）` : "";
      const message = xlsx
        ? `已发起下载：Excel 包含客户版报价、型号规格与预警备注。${marginTip}`
        : reviewed.persisted
          ? `已确认并保存人工审校结果，可以导出标准报价。${marginTip}`
          : `本会话审校已确认（未写入数据库或 SKU 别名库），现在可以导出标准报价。${marginTip}`;
      setNotice(reviewed.aliasesLearned ? `${message} 已沉淀至 SKU 别名库（${reviewed.aliasesLearned} 条）。` : message);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "未能完成审校。"); }
    finally { setBusy(null); }
  }

  const tableMeta: BomTableMeta = { catalog, products, findings, locked, updateLine, setError };
  const table = useReactTable({ data: lines, columns: bomColumns, meta: tableMeta, getCoreRowModel: getCoreRowModel(), getRowId: (line) => line.id });

  return <div className="mx-auto max-w-425 px-4 py-6 sm:px-7 lg:px-7 lg:py-8">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div><p className="eyebrow mb-2">工作区 / 01</p><h1 className="text-3xl font-semibold tracking-tight">非标询价工作台</h1><p className="mt-2 text-sm leading-6 text-zinc-600">从杂乱询价原文，到可追溯、可人工复核的标准报价。</p></div>
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!!busy} onClick={handleNewQuote}><Plus />新建询价</Button>
        <Button variant="outline" disabled={!!busy} onClick={handleFillDemo}><FileText />填充典型样本</Button>
        <Button disabled={!canSubmit} onClick={() => submit("export")}><Download />{busy === "export" ? "正在生成…" : "导出标准报价 Excel"}</Button></div>
    </header>
    <div className="mb-5 flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-xs text-zinc-600">
      <FileText size={14} aria-hidden /><span>录入原文</span><ArrowRight size={12} aria-hidden /><ScanText size={14} aria-hidden /><span>提取与核验</span><ArrowRight size={12} aria-hidden /><ShieldCheck size={14} aria-hidden /><span className="font-medium text-zinc-900">人工确认后导出</span>
      <Badge className="ml-auto">{result?.mode ?? mode}</Badge>
    </div>
    {error && <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <span>{error}</span>
      <button type="button" aria-label="关闭错误提示" className="shrink-0 rounded p-0.5 text-red-700 hover:bg-red-100" onClick={() => setError("")}><X size={15} /></button>
    </div>}
    {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
    {!catalog.length && <p role="alert" className="mb-4 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm">标准库未就绪。启动 PostgreSQL 后执行 <code>pnpm db:push</code> 和 <code>pnpm db:seed</code>，再刷新页面。</p>}
    <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section className="panel min-w-0 overflow-hidden" aria-labelledby="input-heading">
        <div className="flex items-start gap-3 border-b border-zinc-200 px-4 py-4 sm:px-5"><span className="grid size-9 shrink-0 place-items-center rounded-lg border border-zinc-200 bg-zinc-50"><FileText size={17} aria-hidden /></span><div><h2 id="input-heading" className="text-base font-semibold">原始非标询价</h2><p className="mt-1 text-xs leading-5 text-zinc-600">粘贴来自微信、PDF 或 Excel 的文本。</p></div></div>
        <div className="space-y-4 p-4 sm:p-5">
          <label className="block"><span className="mb-1.5 block text-xs font-medium">询价标题</span><input className="field w-full" value={title} maxLength={100} disabled={!!busy} onChange={(event) => { setTitle(event.target.value); setError(""); }} /></label>
          <div className="space-y-2 rounded-lg border border-zinc-200 p-3">
            <label className="block text-xs font-medium" htmlFor="quote-file">上传询价文件</label>
            <input id="quote-file" ref={fileInput} type="file" disabled={!!busy} accept={allowedKinds.map((option) => `.${option}`).join(",")}
              className="field w-full file:mr-2" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(""); }} />
            <p className="text-xs leading-5 text-zinc-600">{visionEnabled ? "支持 Excel（.xlsx / .xls）、文本型 PDF、PNG / JPEG / WebP，单文件 3 MiB。" : "支持 Excel（.xlsx / .xls）、文本型 PDF，单文件 3 MiB。"}</p>
            <label className="block text-xs">外部模型口令（可选） <input className="field mt-1 w-full" type="password" autoComplete="off" maxLength={256} placeholder="由管理员提供，留空即用本地规则"
              value={passcode} disabled={!!busy} onChange={(event) => { setPasscode(event.target.value); setError(""); }} /></label>
            <p className="text-xs leading-5 text-zinc-600">口令请向管理员获取；演示体验可留空，直接使用本地规则。启用外部模型时会外发询价原文，请勿提交保密内容。{visionEnabled && isImage && "截图识别需要有效口令且会外发整张图片；也可直接粘贴截图文字。"}</p>
            <Button variant="outline" disabled={!file || !!busy} onClick={upload}><Upload />{busy === "upload" ? "正在转换…" : "转换为询价原文"}</Button>
          </div>
          <label className="block"><span className="mb-1.5 block text-xs font-medium">询价原文</span><textarea className="field min-h-52 w-full resize-y py-3 font-mono text-xs leading-6" maxLength={maxQuoteText} value={text} disabled={!!busy}
            onChange={(event) => {
              setText(event.target.value);
              setError("");
              if (sources.length) {
                setSources([]);
                setNotice("原文已编辑，待解析的文件来源定位已清除（当前明细仍保留上次解析结果，重新解析后将更新）。");
              }
            }} placeholder="粘贴原文，上传文件，或填充典型样本。" /></label>
          {!!sources.length && <p className="text-xs text-zinc-600">已保留 {sources.length} 个来源位置；修改原文会清除定位。</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={`font-mono text-xs ${lineCount > maxQuoteLines ? "font-medium text-red-700" : "text-zinc-500"}`}>
              {text.length.toLocaleString()} / 16,000 字 · {lineCount} 行（最多 {maxQuoteLines} 条明细）
            </span>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={localOnly} disabled={!!busy} onChange={(event) => { setLocalOnly(event.target.checked); setError(""); }} />仅用本地规则</label>
            <Button disabled={!!busy || !text.trim() || !catalog.length} onClick={parse}><ScanText />{busy === "parse" ? "正在解析与核验…" : "AI 解析与防呆核验"}</Button></div>
          <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3"><h3 className="text-xs font-medium">规格高亮预览</h3>
            {text ? <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-xs leading-6 text-zinc-700">{text.split(highlighted).map((part, index) => index % 2 ? <mark key={index} className="rounded bg-zinc-200 px-0.5 text-zinc-950">{part}</mark> : part)}</pre>
              : <p className="mt-2 text-xs leading-5 text-zinc-500">原文中的电压、电流、防护和常见认证将在此标出。</p>}</div>
          <p className="text-xs leading-5 text-zinc-500">实际解析模式以结果为准；本地规则仅识别有限写法，请逐行核对原文。</p>
        </div>
      </section>
      <div className="min-w-0 space-y-4">
        <section className="panel min-w-0" aria-labelledby="bom-heading">
          <div className="flex flex-wrap items-start justify-between gap-2 px-4 py-4 sm:px-5"><div className="flex items-start gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg border border-zinc-200 bg-zinc-50"><ListChecks size={17} aria-hidden /></span>
            <div><h2 id="bom-heading" className="text-base font-semibold">BOM 报价明细</h2><p className="mt-1 text-xs leading-5 text-zinc-600">切换 SKU 或点击单价即可编辑（Enter 保存、Esc 取消），实时更新核验结果。</p></div></div>
            <div className="flex items-center gap-2">
              {(step === "reviewed" || step === "exported") && <Button variant="outline" className="min-h-8 px-2.5 text-xs" disabled={!!busy} onClick={unlockEditing}><Unlock size={13} />重新编辑（解锁）</Button>}
              <Badge>{busy === "parse" ? "正在解析" : step === "exported" ? "已生成导出" : step === "reviewed" ? "已审校" : result ? `${lines.length} 条待审` : "待解析"}</Badge>
            </div></div>
          {textDirty && <p role="status" className="mx-4 mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-950 sm:mx-5">
            询价原文已修改，当前明细仍为上次解析结果；如需按新原文更新，请点击「AI 解析与防呆核验」。
          </p>}
          {totalMarginWarnings > 0 && <p role="alert" className="mx-4 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs leading-5 text-red-900 sm:mx-5">
            {serverMarginCount > 0 && localZeroPriceCount > 0
              ? `毛利核验预警：服务端红线 ${serverMarginCount} 条、本地零价预检 ${localZeroPriceCount} 条（均已在防呆状态列标红），请核对后再发给客户。`
              : serverMarginCount > 0
                ? `服务端毛利核验预警：有 ${serverMarginCount} 条明细低于 15% 毛利红线或单价为零（已在防呆状态列标红），请核对后再发给客户。`
                : `本地零价预警：有 ${localZeroPriceCount} 条明细单价为 ¥0.00，提交审校时服务端还将核验 15% 毛利红线。`}
          </p>}
          {busy === "parse" && streamRows.length > 0 ? <div className="overflow-x-auto" role="region" aria-label="流式报价预览">
            <table className="grid-table min-w-100"><thead><tr><th scope="col">原始描述</th><th scope="col">提取规格</th><th scope="col">状态</th></tr></thead>
              <tbody>{streamRows.map((row) => row.status === "streaming" ? <tr key={row.index}><td><div className="h-3 w-24 rounded bg-zinc-200" aria-hidden /></td><td>—</td><td><Badge>抽取中</Badge></td></tr>
                : <tr key={row.index}><td className="whitespace-pre-wrap break-words">{row.spec.raw}</td><td>{[row.spec.category, row.spec.voltage === null ? null : `${row.spec.voltage} V`, row.spec.current === null ? null : `${row.spec.current} A`, row.spec.protection, ...(row.spec.certifications ?? [])].filter(Boolean).join(" · ") || "—"}</td><td><Badge>{row.spec.needsConfirmation?.length ? "有字段待人工确认" : "已取证 · 待匹配"}</Badge></td></tr>)}</tbody></table>
          </div> : busy !== "parse" && lines.length ? <>
            <p className="px-4 pb-2 text-[11px] text-zinc-500 lg:hidden">← 左右滑动查看数量、单价与防呆状态 →</p>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="可滚动的 BOM 报价表"><table className="grid-table min-w-140"><thead>{table.getHeaderGroups().map((group) => <tr key={group.id}>{group.headers.map((header, index) => <th key={header.id} scope="col" className={index === 0 ? "sticky left-0 z-10 bg-zinc-50 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : undefined}>{flexRender(header.column.columnDef.header, header.getContext())}</th>)}</tr>)}</thead>
              <tbody>{table.getRowModel().rows.map((row) => <tr key={row.id} className="hover:bg-zinc-50">{row.getVisibleCells().map((cell, index) => <td key={cell.id} className={index === 0 ? "sticky left-0 z-10 bg-white shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : undefined}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}</tr>)}</tbody></table></div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-4 py-3 text-xs sm:px-5"><span className="text-zinc-600">{lines.length} 条明细 · {warnings} 条有预警</span><span className="flex items-center gap-2">报价合计 <strong className="font-mono text-sm">{money(total)}</strong></span></div>
            <div className="space-y-3 px-4 py-4 text-xs sm:px-5">
              {!complete && <p className="leading-5 text-red-800">须补齐数量和单价，并选择同品类 SKU；品类无法识别时请补充原文后重新解析。</p>}
              <label className="flex items-start gap-2 leading-5"><input type="checkbox" className="mt-0.5 size-4 accent-zinc-900" checked={confirmed} disabled={locked} onChange={(event) => setConfirmed(event.target.checked)} />我已逐行核对规格、数量及报价，确认这不是自动定价。</label>
              <label className="flex items-start gap-2 leading-5 text-red-900"><input type="checkbox" className="mt-0.5 size-4 accent-zinc-900" checked={ack} disabled={locked} onChange={(event) => setAck(event.target.checked)} />我已核对已显示的预警，知悉服务端还会核验毛利；此确认不等同于合规认证。</label>
              <div className="flex flex-wrap items-center gap-2">
                {step === "draft" && <Button variant="outline" disabled={!canSubmit} onClick={() => submit("review")}><ShieldCheck />{busy === "review" ? "正在核验…" : canPersistSession ? "确认并保存审校" : "确认审校（仅本次会话）"}</Button>}
                {(step === "reviewed" || step === "exported") && <Button variant="outline" disabled={!!busy} onClick={unlockEditing}><Unlock size={14} />重新编辑（解锁）</Button>}
              </div>
              {!canPersistSession && <p className="text-[11px] leading-5 text-zinc-500">
                {passcode.trim() ? "当前口令未通过校验或未启用持久化，本次审校仅在当前会话有效，不会写入数据库。" : "演示模式：审校仅在当前会话有效（草稿保存在本机浏览器），不会写入数据库；如需落库请向管理员获取口令。"}
              </p>}
            </div>
          </> : <div className="mx-4 mb-4 grid min-h-65 place-items-center rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-5 text-center sm:mx-5"><div><ListChecks size={24} className="mx-auto mb-3 text-zinc-500" aria-hidden /><p className="text-sm font-medium">{busy === "parse" ? "正在抽取和校验规格" : "还没有报价明细"}</p><p className="mt-2 text-xs leading-5 text-zinc-600">填充典型样本或粘贴询价原文，解析结果会出现在这里。</p></div></div>}
        </section>
        <details className="panel group" open={historyOpen} onToggle={(event) => setHistoryOpen(event.currentTarget.open)} hidden={busy === "parse"}>
          <summary aria-expanded={historyOpen} className="flex list-none items-center gap-3 px-4 py-4 sm:px-5"><History size={17} aria-hidden /><span className="flex-1 text-sm font-semibold">历史相似报价参考</span><Badge>{result?.history.length ?? 0} 份</Badge><ChevronDown size={16} className="text-zinc-500 group-open:rotate-180" aria-hidden /></summary>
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
