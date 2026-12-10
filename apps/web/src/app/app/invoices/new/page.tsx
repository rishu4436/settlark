import type { Metadata } from "next";
import { Suspense } from "react";
import { CreateInvoice } from "@/components/create-invoice";

export const metadata: Metadata = { title: "New invoice" };

export default function Page() {
  return (
    <Suspense fallback={<div className="skeleton h-96" role="status" aria-label="Loading" />}>
      <CreateInvoice />
    </Suspense>
  );
}
