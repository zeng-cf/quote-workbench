import { Workbench } from "@/components/workbench";
import { extractionMode } from "@/lib/ai";
import { listProducts } from "@/lib/quote-service";

export const dynamic = "force-dynamic";

export default async function WorkbenchPage() {
  const products = await listProducts().catch(() => []);
  return <Workbench catalog={products} mode={extractionMode()} />;
}
