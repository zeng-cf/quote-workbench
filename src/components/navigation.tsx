"use client";

import { Activity, Boxes, ClipboardList, Layers3, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/ui";

const links = [
  { href: "/workbench", label: "询价工作台", icon: ClipboardList },
  { href: "/catalog", label: "标准产品库", icon: Boxes },
  { href: "/eval", label: "解析评测", icon: Activity },
];

export function Navigation() {
  const path = usePathname();
  return <aside className="flex shrink-0 flex-col border-b border-zinc-200 bg-white lg:sticky lg:top-0 lg:h-dvh lg:w-55 lg:border-r lg:border-b-0">
    <Link href="/workbench" className="flex items-center gap-3 px-5 pt-5 pb-4 lg:pt-7 lg:pb-7">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-zinc-900 text-white"><Layers3 size={19} aria-hidden /></span>
      <span><span className="block text-sm font-semibold tracking-tight">QuoteWorkbench</span><span className="mt-0.5 block text-xs text-zinc-500">电气制造 · 询价审校</span></span>
    </Link>
    <nav aria-label="工作区" className="flex flex-wrap gap-1 px-3 pb-3 lg:block lg:space-y-1">
      <div className="hidden px-3 pt-1 pb-2 text-xs font-medium text-zinc-500 lg:block">工作区</div>
      {links.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined}
        className={cn("flex items-center gap-2.5 rounded-md px-3 py-2.5 text-sm hover:bg-zinc-100", path === href ? "bg-zinc-100 font-semibold text-zinc-950" : "text-zinc-600")}>
        <Icon size={16} aria-hidden />{label}
      </Link>)}
    </nav>
    <div className="mt-auto hidden border-t border-zinc-200 px-5 py-5 lg:block">
      <div className="flex items-center gap-2 text-xs font-medium text-zinc-800"><ShieldCheck size={15} aria-hidden />人工审校模式</div>
      <p className="mt-1.5 text-xs leading-5 text-zinc-500">建议仅供参考，最终报价由人员确认。</p>
    </div>
  </aside>;
}
