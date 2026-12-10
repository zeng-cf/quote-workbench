import { Workbench } from "@/components/workbench";
import { extractionMode } from "@/lib/ai";
import { listPublicProducts } from "@/lib/quote-service";

export const dynamic = "force-dynamic";

export default async function WorkbenchPage() {
  const products = await listPublicProducts();
  return <Workbench catalog={products} mode={extractionMode()} />;
}
