import type { Metadata } from "next";
import { AgentPayDesk } from "./vault-desk";

export const metadata: Metadata = { title: "Agent Pay" };

export default function AgentPayPage() {
  return <AgentPayDesk />;
}
