import type { Metadata } from "next";
import { LinksPage } from "@/components/app-pages";

export const metadata: Metadata = { title: "Pay links" };

export default function Page() {
  return <LinksPage />;
}
