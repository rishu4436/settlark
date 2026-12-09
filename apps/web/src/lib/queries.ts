"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./http";
import type { AppConfig, Me } from "./types";

export function useApiQuery<T>(key: readonly unknown[], path: string, enabled = true) {
  return useQuery({
    queryKey: key,
    queryFn: () => api<T>(path),
    enabled,
    retry: false,
  });
}

export function useMe() {
  return useApiQuery<Me>(["me"], "/api/v1/auth/me");
}

export function useAppConfig() {
  return useApiQuery<AppConfig>(["config"], "/api/v1/config");
}
