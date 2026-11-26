"use client";

import { useState } from "react";
import { UserPlus } from "@/components/ui/icons";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { QuickAddClientModal } from "./quick-add-client-modal";
import type { Customer } from "@/types/database";

interface ClientSelectProps {
  customers: Customer[];
  labelId?: string;
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  allowNone?: boolean;
  onCustomerCreated?: (customer: Customer) => void;
  className?: string;
}

export function ClientSelect({
  customers,
  labelId,
  value,
  onValueChange,
  placeholder = "Select account...",
  allowNone = true,
  onCustomerCreated,
  className,
}: ClientSelectProps) {
  const [modalOpen, setModalOpen] = useState(false);

  const items = customers.map((c) => ({
    value: c.id,
    label: c.lifecycle_stage === "client" ? c.name : `${c.name} — Lead account`,
    sublabel: c.company || c.email || undefined,
    keywords: [c.email, c.phone, c.company, c.address, c.city].filter(Boolean).join(" "),
  }));

  const handleCreated = (customer: Customer) => {
    onCustomerCreated?.(customer);
    onValueChange(customer.id);
  };

  return (
    <>
      <SearchableSelect
        items={items}
        labelId={labelId}
        value={value}
        onValueChange={onValueChange}
        className={className}
        placeholder={placeholder}
        searchPlaceholder="Search accounts by name, email, phone..."
        emptyText="No accounts found."
        allowNone={allowNone}
        noneLabel="No account"
        footer={{
          label: (
            <span className="flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5" />
              Add lead account...
            </span>
          ),
          onSelect: () => setModalOpen(true),
        }}
      />

      <QuickAddClientModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        onCreated={handleCreated}
      />
    </>
  );
}
