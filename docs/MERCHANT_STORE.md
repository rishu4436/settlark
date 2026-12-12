# Merchant stores

Open **Studio → Merchant store** to name a shop and reserve its address at `/shops/<slug>`. Each workspace can run one shop. Add a product with a name, description, tUSD8 price, and product type. Products start hidden. Publish each product when it is ready. To hide a listing, use **Hide**.

## Attach a checkout

1. Open **Set up checkout** on a product. Connect the verified wallet that should receive the payment.
2. Select **Prepare checkout**, then register it in your wallet. Studio uses the product price and links the checkout after the registration confirms.
3. To attach a checkout you already registered, choose **Use an existing link** and paste its `/pay/…` path.

SETTLARK checks that the checkout belongs to the same workspace and matches the registered amount, payee and terms. Buyers open the existing wallet checkout. A linked checkout is visible until its application or on-chain expiry, whichever comes first. After payment confirms, the catalogue uses the next eligible link if one is available.

The underlying contract accepts one payment per checkout. Register more links for additional purchases. Hiding a product removes it from the shop and bot. A previously shared, registered checkout remains payable under its on-chain terms until paid, cancelled, or expired. Delivery, inventory and shipping are handled by the merchant. The store uses Aevum testnet tUSD8.

## Telegram setup

The platform runs one shared bot. Enable Telegram in your shop settings and copy the generated `t.me` link after the platform operator has registered the bot. In its private chat, customers can use `/shop <slug>` or open the deep link. The bot lists published physical products and opens the physical catalogue on the web. Telegram requires Stars for digital goods and services sold inside its apps. Digital products are available in the ordinary web shop. [Telegram’s payment rules](https://core.telegram.org/bots/payments-stars)

### Operator setup

1. Create a dedicated bot with [BotFather](https://t.me/BotFather). Set `TELEGRAM_BOT_USERNAME` without the leading `@` and a generated `TELEGRAM_WEBHOOK_SECRET` in the web app environment. Use at least 32 URL-safe characters and set `APP_ORIGIN` to the public HTTPS origin.
2. Deploy the app with migration `0011_merchant_store`. Inject the BotFather token as `TELEGRAM_BOT_TOKEN`, along with the same secret and origin, into the local process that runs `node examples/register-telegram-store.mjs`. Use a dedicated bot because Telegram allows only one webhook per bot. [Telegram Bot API](https://core.telegram.org/bots/api#setwebhook)
3. Enable Telegram for a shop and open its generated link from a Telegram account. Compare the physical catalog with the shop’s public web page.

The webhook authenticates Telegram’s secret header. It replies with the public catalogue and the web shop URL. Telegram does not receive wallet credentials or checkout details from the webhook.
