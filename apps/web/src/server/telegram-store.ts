import { formatTokenAmount } from "@settlark/core";
import { SHOP_SLUG, SHOP_SLUG_MAX, shopPath } from "../lib/merchant-store";
import { safeEqual } from "./crypto";
import { HttpError, json, readJson } from "./http";
import { publicMerchantStore, telegramUsername } from "./merchant-store";
import { publicOrigin } from "./origin";
import { databaseReady } from "./ready";
import { rateLimit } from "./rateLimit";

function reply(chatId: number, text: string, url?: string) {
  return json({
    method: "sendMessage",
    chat_id: chatId,
    text,
    ...(url ? { reply_markup: { inline_keyboard: [[{ text: "Open store", url }]] } } : {}),
  });
}

export async function handleTelegramStore(request: Request): Promise<Response> {
  const username = telegramUsername();
  if (!username) return json({ error: "Telegram storefronts are unavailable" }, 404);
  const secret = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (secret.length > 256 || !safeEqual(secret, process.env.TELEGRAM_WEBHOOK_SECRET!)) return json({ error: "Unauthorized" }, 401);

  try {
    const update = await readJson(request, { limit: 64 * 1024, allowEmpty: false });
    const message = update.message as { chat?: { type?: unknown; id?: unknown }; text?: unknown } | undefined;
    const chatId = message?.chat?.id;
    if (message?.chat?.type !== "private" || typeof chatId !== "number" || !Number.isSafeInteger(chatId) || chatId <= 0 || typeof message.text !== "string") {
      return json({ ok: true });
    }
    const [verb, slug, extra] = message.text.trim().split(/\s+/, 3);
    const [command, addressedTo] = verb?.toLowerCase().split("@", 2) ?? [];
    if ((command !== "/start" && command !== "/shop") || (addressedTo && addressedTo !== username.toLowerCase())) return json({ ok: true });
    if (!slug || extra || slug.length > SHOP_SLUG_MAX || !SHOP_SLUG.test(slug)) {
      return reply(chatId, "Open a merchant’s Telegram shop link or send /shop followed by its shop name.");
    }

    const origin = new URL(publicOrigin());
    if (origin.protocol !== "https:") return json({ error: "Public HTTPS origin is required" }, 503);
    await databaseReady();
    await rateLimit(request, "public.read", `telegram-shop:${chatId}`);
    const catalog = await publicMerchantStore(slug, true);
    if (!catalog?.store) return reply(chatId, "This Telegram shop is unavailable.");
    const lines = catalog.products.slice(0, 8).map((listing) => `• ${listing.name} · ${formatTokenAmount(BigInt(listing.price))} tUSD8`);
    return reply(chatId, [
      catalog.store.name,
      catalog.store.description,
      lines.length ? lines.join("\n") : "No physical products are listed yet.",
      "Aevum testnet",
    ].filter(Boolean).join("\n\n"), new URL(shopPath(slug, true), origin).href);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: "Telegram request could not be handled" }, error.status);
    return json({ error: "Telegram storefront temporarily unavailable" }, 503);
  }
}
