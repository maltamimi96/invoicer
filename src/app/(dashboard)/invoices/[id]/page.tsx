import { notFound } from "next/navigation";
import { canCorrectPayments, getInvoice, getChildInvoices } from "@/lib/actions/invoices";
import { listOperationalAccounts } from "@/lib/actions/customers";
import { getProducts } from "@/lib/actions/products";
import { getMaterials } from "@/lib/actions/materials";
import { getBusiness } from "@/lib/actions/business";
import { InvoiceDetailClient } from "@/components/invoices/invoice-detail-client";
import type { Invoice } from "@/types/database";

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const [invoice, customers, products, materials, business, allowPaymentCorrections] = await Promise.all([
      getInvoice(id), listOperationalAccounts(), getProducts(), getMaterials().catch(() => []), getBusiness(), canCorrectPayments(),
    ]);

    // Surface linked progress invoices on both sides — viewing the parent
    // shows children, viewing a child shows the parent + siblings.
    let progressInvoices: Invoice[] = [];
    let parentInvoice: Invoice | null = null;
    if (invoice.parent_invoice_id) {
      const [parent, siblings] = await Promise.all([
        getInvoice(invoice.parent_invoice_id).catch(() => null),
        getChildInvoices(invoice.parent_invoice_id).catch(() => []),
      ]);
      parentInvoice    = parent as Invoice | null;
      progressInvoices = siblings;
    } else {
      progressInvoices = await getChildInvoices(id).catch(() => []);
    }

    return (
      <InvoiceDetailClient
        invoice={invoice}
        customers={customers}
        products={products}
        materials={materials}
        business={business}
        progressInvoices={progressInvoices}
        parentInvoice={parentInvoice}
        allowPaymentCorrections={allowPaymentCorrections}
      />
    );
  } catch {
    notFound();
  }
}
