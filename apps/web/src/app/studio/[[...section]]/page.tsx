import type { Metadata } from "next";
import "@/components/workspace/studio.css";
import { notFound } from "next/navigation";
import { Workspace } from "@/components/workspace/shell";
import { isSection, sectionLabel } from "@/lib/nav";

export async function generateMetadata({ params }: { params: Promise<{ section?: string[] }> }): Promise<Metadata> {
  const { section } = await params;
  const key = section?.[0] ?? "overview";
  return { title: sectionLabel(key), robots: { index: false, follow: false } };
}

export default async function WorkspacePage({ params }: { params: Promise<{ section?: string[] }> }) {
  const { section } = await params;
  if (section && section.length > 1) notFound();
  const key = section?.[0] ?? "overview";
  if (!isSection(key)) notFound();
  return <Workspace section={key} />;
}
