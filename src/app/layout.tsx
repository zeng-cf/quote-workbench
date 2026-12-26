import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/noto-sans-sc/400.css";
import "./globals.css";
import type { Metadata } from "next";
import { Navigation } from "@/components/navigation";

export const metadata: Metadata = {
  title: { default: "QuoteWorkbench · 非标询价审校", template: "%s · QuoteWorkbench" },
  description: "面向电气制造的非标询价清洗、SKU 匹配与人工审校工作台。",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>
    <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:bg-white focus:p-3">跳到主内容</a>
    <div className="min-h-dvh lg:flex"><Navigation /><main id="main" className="min-w-0 flex-1">{children}</main></div>
  </body></html>;
}
