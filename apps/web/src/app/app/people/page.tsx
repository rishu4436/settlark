import type { Metadata } from "next";
import { PeoplePage } from "@/components/app-pages";

export const metadata: Metadata = { title: "People" };

export default function Page() {
  return <PeoplePage />;
}
