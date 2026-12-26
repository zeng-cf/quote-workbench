import type { Metadata } from "next";
import { Workbench } from "@/components/workbench";
import { extractionMode } from "@/lib/ai";
import { listPublicProducts } from "@/lib/quote-service";
import { visionConfigured } from "@/lib/upload-vision";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "非标询价工作台" };

export default async function WorkbenchPage() {
  const products = await listPublicProducts();
  return <Workbench catalog={products} mode={extractionMode()} visionEnabled={visionConfigured()} />;
}
