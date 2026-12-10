import type { Metadata } from "next";
import { Suspense } from "react";
import { InvoicesPage } from "@/components/app-pages";

export const metadata: Metadata = { title: "Invoices" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <InvoicesPage />
    </Suspense>
  );
}
