"use client";

import { useEffect } from "react";
import { api } from "@/lib/http";

export function ReferralCapture({ code }: { code: string }) {
  useEffect(() => {
    void api("/api/v1/referrals/attribute", {
      method: "POST",
      body: JSON.stringify({ code }),
    }).catch(() => undefined);
  }, [code]);
  return null;
}
