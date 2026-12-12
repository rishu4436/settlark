export const SHOP_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SHOP_SLUG_MAX = 48;
export const TELEGRAM_USERNAME = /^[a-zA-Z][a-zA-Z0-9_]{4,31}$/;

export type StoreDetails = {
  slug: string;
  name: string;
  description: string;
  telegramEnabled: boolean;
};

export type StoreProduct = {
  id: string;
  name: string;
  description: string;
  price: string;
  kind: "physical" | "digital";
  active: boolean;
  payPath: string | null;
};

export type StoreCatalog = {
  store: StoreDetails | null;
  products: StoreProduct[];
  telegramUrl: string | null;
};

export function shopPath(slug: string, telegram = false): string {
  return `/shops/${encodeURIComponent(slug)}${telegram ? "?channel=telegram" : ""}`;
}
