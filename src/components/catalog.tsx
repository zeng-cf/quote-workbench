"use client";

import { Boxes, RotateCcw, Search, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { categories, type PublicProduct } from "@/lib/contracts";
import { marginFloor, money } from "@/lib/rules";

function normalizeSearchText(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d+(?:\.\d+)?)\s+(k?v|[km]?a)\b/gi, "$1$2")
    .replace(/\bip\s+([0-6x][0-9x])\b/gi, "ip$1");
}

function matchesProduct(product: PublicProduct, rawQuery: string) {
  const normalizedQuery = normalizeSearchText(rawQuery).trim();
  if (!normalizedQuery) return true;
  const haystack = normalizeSearchText(
    `${product.skuCode} ${product.name} ${product.category} ${product.ratedVoltage}V ${product.ratedCurrent}A ${product.protectionLevel} ${product.certifications.join(" ")}`,
  );
  const compactHaystack = haystack.replace(/\s+/g, "");
  const compactQuery = normalizedQuery.replace(/\s+/g, "");
  if (compactHaystack.includes(compactQuery)) return true;
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  return tokens.every((token) => haystack.includes(token));
}

export function Catalog({ products }: { products: PublicProduct[] }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [cert, setCert] = useState("");
  const [urlReady, setUrlReady] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialQuery = params.get("q") ?? "";
    const initialCategory = params.get("category") ?? "";
    const initialCert = params.get("cert") ?? "";
    if (initialQuery) setQuery(initialQuery);
    if (initialCategory) setCategory(initialCategory);
    if (initialCert) setCert(initialCert);
    setUrlReady(true);
  }, []);

  useEffect(() => {
    if (!urlReady) return;
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (category) params.set("category", category);
    if (cert) params.set("cert", cert);
    const search = params.toString();
    const nextUrl = `${window.location.pathname}${search ? `?${search}` : ""}`;
    if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, [urlReady, query, category, cert]);

  const hasFilter = Boolean(query.trim() || category || cert);
  const clearFilters = () => { setQuery(""); setCategory(""); setCert(""); };
  const filtered = products.filter((product) => (!category || category === product.category) &&
    (!cert || product.certifications.includes(cert)) &&
    matchesProduct(product, query));
  return <div className="mx-auto max-w-425 px-4 py-6 sm:px-7 lg:py-8">
    <header className="mb-6"><p className="eyebrow mb-2">工作区 / 02</p><h1 className="text-3xl font-semibold tracking-tight">标准产品库</h1><p className="mt-2 text-sm leading-6 text-zinc-600">审查候选标准品的额定参数、认证和演示计价规则。</p></header>
    <section className="panel mb-5 flex flex-wrap items-start gap-3 p-4" aria-label="规则说明"><ShieldCheck size={19} aria-hidden />
      <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-semibold">审校规则 · 只读配置</h2><Badge>毛利红线 {marginFloor / 100}%</Badge></div>
      <p className="mt-2 text-xs leading-5 text-zinc-600">毛利率 =（单价 − 成本）÷ 单价。电压、电流要求精确匹配；认证必须覆盖全部明确要求；防护等级按保守规则检查。全部价格与资质为合成演示数据。</p></div></section>
    <section className="panel min-w-0 overflow-hidden" aria-labelledby="catalog-heading">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5"><div className="flex items-center gap-2"><Boxes size={18} aria-hidden /><h2 id="catalog-heading" className="text-base font-semibold">标准件目录</h2><Badge>{filtered.length} / {products.length}</Badge></div>
        <div className="flex flex-wrap items-center gap-2"><label className="relative"><Search size={15} className="pointer-events-none absolute top-2.5 left-2.5 text-zinc-500" aria-hidden /><input className="field min-w-56 pl-8" aria-label="搜索产品" placeholder="搜 SKU / 品名 / 规格（如 32A）" value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} /></label>
          <select className="field" aria-label="按品类筛选" value={category} onChange={(event) => setCategory(event.target.value)}><option value="">全部品类</option>{categories.map((name) => <option key={name}>{name}</option>)}</select>
          <select className="field" aria-label="按认证筛选" value={cert} onChange={(event) => setCert(event.target.value)}><option value="">全部认证</option>{[...new Set(products.flatMap((product) => product.certifications))].sort().map((name) => <option key={name}>{name}</option>)}</select>
          {hasFilter && filtered.length > 0 && <Button variant="outline" type="button" onClick={clearFilters}><RotateCcw size={14} />清除筛选</Button>}</div></div>
      {filtered.length ? <>
        <p className="px-4 pb-2 text-[11px] text-zinc-500 lg:hidden">← 左右滑动查看完整规格与价格 →</p>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="可滚动的标准件目录"><table className="grid-table min-w-180"><thead><tr>{["标准 SKU", "品名 / 品类", "额定电压", "额定电流", "防护等级", "资质", "标准价"].map((heading, index) => <th key={heading} scope="col" className={index === 0 ? "sticky left-0 z-10 bg-zinc-50 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : undefined}>{heading}</th>)}</tr></thead>
          <tbody>{filtered.map((product) => <tr key={product.id} className="hover:bg-zinc-50"><td className="sticky left-0 z-10 bg-white font-mono font-medium shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]">{product.skuCode}</td><td><span className="block font-medium">{product.name}</span><span className="mt-1 block text-zinc-500">{product.category}</span></td><td className="font-mono">{product.ratedVoltage} V</td><td className="font-mono">{product.ratedCurrent} A</td><td className="font-mono">{product.protectionLevel}</td>
            <td><div className="flex gap-1">{product.certifications.map((name) => <Badge key={name}>{name}</Badge>)}</div></td><td className="font-mono">{money(product.standardPrice)}</td></tr>)}</tbody></table></div>
      </>
        : <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 p-6 text-sm text-zinc-600">
          <p>{products.length ? "没有符合条件的标准件。" : "标准品未就绪。请检查数据库并导入种子。"}</p>
          {products.length > 0 && hasFilter && <Button variant="outline" type="button" onClick={clearFilters}><RotateCcw size={14} />清除筛选</Button>}
        </div>}
    </section>
  </div>;
}
