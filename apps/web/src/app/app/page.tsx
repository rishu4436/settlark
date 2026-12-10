import type { Metadata } from "next";
import { HomePage } from "@/components/app-pages";

export const metadata: Metadata = { title: "Home" };

export default function Page() {
  return <HomePage />;
}
