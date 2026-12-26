import type { Metadata } from "next";
import { Catalog } from "@/components/catalog";
import { listPublicProducts } from "@/lib/quote-service";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "标准产品库" };

export default async function CatalogPage() {
  return <Catalog products={await listPublicProducts()} />;
}
