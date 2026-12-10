import type { Metadata } from "next";
import { Loader } from "@/components/settlark-mark";
import { Suspense } from "react";
import { InvoicesPage } from "@/components/app-pages";

export const metadata: Metadata = { title: "Invoices" };

export default function Page() {
  return (
    <Suspense fallback={<Loader variant="page" label="Loading" />}>
      <InvoicesPage />
    </Suspense>
  );
}
