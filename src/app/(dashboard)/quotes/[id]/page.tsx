import { notFound } from "next/navigation";
import { getQuote } from "@/lib/actions/quotes";
import { listOperationalAccounts } from "@/lib/actions/customers";
import { getProducts } from "@/lib/actions/products";
import { getMaterials } from "@/lib/actions/materials";
import { getBusiness } from "@/lib/actions/business";
import { QuoteDetailClient } from "@/components/quotes/quote-detail-client";
import { getMyRole } from "@/lib/actions/my-role";
import { canEdit } from "@/lib/permissions";

export default async function QuoteDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const [quote, customers, products, materials, business, role] = await Promise.all([
      getQuote(id), listOperationalAccounts(), getProducts(), getMaterials().catch(() => []), getBusiness(), getMyRole(),
    ]);
    return <QuoteDetailClient quote={quote} customers={customers} products={products} materials={materials} business={business} canCreateWorkOrder={canEdit(role)} />;
  } catch {
    notFound();
  }
}
