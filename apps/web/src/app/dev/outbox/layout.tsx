import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Dev outbox",
  robots: { index: false, follow: false },
};

export default function OutboxLayout({ children }: { children: React.ReactNode }) {
  return children;
}
