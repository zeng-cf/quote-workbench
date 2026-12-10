import { Catalog } from "@/components/catalog";
import { listPublicProducts } from "@/lib/quote-service";

export const dynamic = "force-dynamic";

export default async function CatalogPage() {
  return <Catalog products={await listPublicProducts()} />;
}
