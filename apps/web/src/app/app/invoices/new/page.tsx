import type { Metadata } from "next";
import { Loader } from "@/components/settlark-mark";
import { Suspense } from "react";
import { CreateInvoice } from "@/components/create-invoice";

export const metadata: Metadata = { title: "New invoice" };

export default function Page() {
  return (
    <Suspense fallback={<Loader variant="page" label="Loading" />}>
      <CreateInvoice />
    </Suspense>
  );
}
