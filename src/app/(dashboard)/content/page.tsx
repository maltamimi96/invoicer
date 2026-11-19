import { listContentBrands } from "@/lib/actions/content";
import { listCustomers } from "@/lib/actions/customers";
import { ContentBrandsView } from "@/components/content/content-brands-view";

/**
 * Content Studio home — the brand list.
 *
 * Route-gated by the plugin resolver in (dashboard)/layout.tsx: hiding the nav
 * item alone would leave /content reachable by direct link.
 */
export default async function ContentPage() {
  const [brands, customers] = await Promise.all([
    listContentBrands(),
    listCustomers(),
  ]);

  return (
    <ContentBrandsView
      brands={brands}
      customers={customers.map(({ id, name }) => ({ id, name }))}
    />
  );
}
