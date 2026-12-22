# Monnify setup

GetBuy checkout supports Monnify sandbox and production. It defaults to sandbox; setting the Edge Function secret `MONNIFY_ENVIRONMENT` to `production` switches checkout and verification to Monnify's live API. Production payments can charge real money, so validate the full flow in sandbox before switching. Keep all Monnify credentials in Supabase Edge Function secrets; never add them to the app, `.env.local`, or source control.

1. Apply the database migrations, including `20261107010000_monnify_test_payments.sql`, `20261119120000_monnify_store_split_payments.sql`, `20261129100000_manual_monnify_seller_payouts.sql`, `20261202100000_restore_monnify_vendor_subaccounts.sql`, `20261202120000_distance_based_rider_payouts.sql`, `20261202130000_remove_google_route_delivery_pricing.sql`, `20261202173000_blending_preparation_notes.sql`, `20261202192300_fix_order_progress_notification_status_cast.sql`, and `20261204133000_monnify_seller_settlement_reconciliation.sql`.
2. Set these secrets for the linked Supabase project using credentials and a contract code from the same Monnify environment:

   ```text
   MONNIFY_ENVIRONMENT=sandbox
   MONNIFY_API_KEY
   MONNIFY_SECRET_KEY
   MONNIFY_CONTRACT_CODE
   MONNIFY_SOURCE_ACCOUNT_NUMBER
   ```

   For live checkout, change `MONNIFY_ENVIRONMENT` to `production` and use the live API key, secret key, and contract code. Use the Supabase Dashboard's Edge Function secrets settings or `supabase secrets set` in a private terminal. Do not send the values in chat.
3. Configure the fixed-IP rider payout gateway before enabling automatic rider transfers:
   - The current gateway uses the DNS-only `A` record `payout.getbuy.com.ng → 159.65.214.251`. Install a valid TLS certificate and reverse proxy to the gateway on `127.0.0.1:8080`. The gateway service listens only on localhost; expose it through HTTPS, not directly on port 8080.
   - Set `MONNIFY_PAYOUT_GATEWAY_URL` to that HTTPS origin and `MONNIFY_PAYOUT_GATEWAY_SECRET` to a randomly generated secret of at least 32 bytes in Supabase Edge Function secrets. Set the same shared secret as `PAYOUT_GATEWAY_SHARED_SECRET` in the gateway's root-owned environment file. Never put the secret in source control or send it in chat.
   - The gateway accepts only signed requests for rider bank lookup, account validation, transfer initiation, and status checks. Requests are timestamped, nonce-protected, and constrained to rider payout references. Monnify credentials are passed only in signed HTTPS requests and are not written to gateway logs or disk.
   - Configure the Droplet's default route through its Reserved IP anchor gateway and verify its outbound IP. The current verified outbound address is `159.65.214.251`; add it to the matching Monnify environment's disbursement IP allowlist.
   - Monnify must enable disbursements and the source wallet must be authorized and funded before a real transfer can succeed.
4. Deploy the gateway service and the updated `monnify-rider-payout` Edge Function. Also deploy the updated `monnify-payment`, `payment-simulator` (when enabled), and `monnify-webhook` Edge Functions when those functions have changed. `monnify-rider-payout` requires a valid signed-in GetBuy session.
   The checkout callback adapts to Expo Go's current development URL and to the `getbuy` scheme in installed builds. Redeploy both functions whenever these callback handlers change.
5. In the matching Monnify environment, configure this webhook URL:

   ```text
   https://<project-ref>.supabase.co/functions/v1/monnify-webhook
   ```

Checkout and payment verification use the configured Monnify environment. Before enabling seller checkout, a super administrator must link each selling store to an existing Monnify subaccount code in **Admin panel → Stores → Monnify vendor subaccounts**. The subaccount must belong to the same Monnify environment as the configured API key and contract code. Orders with a seller that has no linked subaccount cannot start checkout. At payment initialization, GetBuy splits each store's product amount to its linked subaccount, less any seller-funded promo discount; delivery and service fees are excluded from seller splits.

Keep the updated `monnify-webhook` and `notify-order-event` Edge Functions deployed together. After the webhook independently verifies a Monnify payment, it dispatches the pending seller new-order alerts server-side, even if the buyer has left the app. Each seller must have signed in on their device, granted notification permission, and registered a push token for phone alerts to arrive. Realtime in-app updates and phone push delivery are separate.

Delivery fees use the existing fixed area policy: ₦1,000 per pickup for delivery addresses containing “Kubwa” and ₦2,000 per pickup otherwise. The total is calculated and shown before payment. No Google Maps API or Google Cloud billing is required.

Automatic rider disbursement requires Monnify to enable disbursements on the merchant account and a funded Monnify wallet. Set `MONNIFY_SOURCE_ACCOUNT_NUMBER` to the authorized source wallet account number. Riders must select their bank from Monnify's bank list and save the bank account that matches their verified account name. GetBuy initiates the rider transfer only after the rider marks delivery complete, the buyer confirms receipt, and Monnify confirms the incoming payment. Transfers are verified against Monnify before GetBuy records them as paid. Keep disbursement notifications enabled for the `monnify-webhook` URL so pending transfers can be reconciled. Cash-on-delivery payouts and failed transfers remain subject to finance review.

Webhook payloads are only treated as prompts to independently verify payment or transfer status with Monnify.

## In-app payment simulator

For local development only, the buyer checkout also offers a **Test payment simulation** option. It creates a sandbox test order and lets the buyer mark the payment successful or unsuccessful from the order details. This does not contact Monnify or move money. Successful simulated orders can enter the seller workflow, but never generate seller or rider payouts; unsuccessful simulations cancel the order and release its stock.

To enable it:

1. Apply `20261107020000_payment_simulator.sql` to the Supabase project.
2. Deploy the `payment-simulator` Edge Function.
3. Set the Edge Function secret `PAYMENT_SIMULATOR_ENABLED` to `true`. Keep `MONNIFY_ENVIRONMENT` unset or set it to `sandbox`; the simulator refuses to run in production.
4. Restart the local Expo development server. The simulator option is hidden from production builds.

The server-side flag is required even in development. Do not enable the simulator for a production project.

## Delivery photo proof

Apply `20261107040000_delivery_photo_proof.sql` to create the private `delivery-proofs` bucket and the rider-only completion RPC. Assigned riders take a photo while an order is in transit; they must upload it before marking delivery complete. Buyers can view the signed photo on the order page before confirming receipt. The photo bucket is private and access is limited to the buyer, assigned rider, and admins.

Sellers receive their product sales net of any seller-funded promo discount through their linked Monnify subaccount. Buyers pay the fixed delivery and service fees to GetBuy. Rider payouts use the fixed delivery fee assigned to each pickup location. Orders remain hidden from sellers and riders until payment is verified. The order payout ledger excludes amounts already routed through Monnify splits, avoiding a second manual payout. Cash orders still require an administrator-confirmed rider remittance.

Buyer payment verification is not proof that Monnify has settled a seller's split to their account. The seller dashboard shows Monnify splits as awaiting confirmation until a finance administrator checks the settlement in Monnify and records its settlement or statement reference under **Admin panel → Payouts → Monnify seller settlements**. This confirmation records a reconciliation check only; it does not initiate a transfer. Revenue reports include a Monnify seller split as paid only after that confirmation.

## Buyer marketplace features

Apply `20261107050000_buyer_marketplace_features.sql` and `20261107060000_saved_product_visibility.sql` to enable:

- Account-backed saved products, including products that are temporarily out of stock, with the local saved list retained for guest browsing.
- Same-store, same-price substitutions. The seller reserves available replacement stock, and an order cannot be marked ready while a buyer decision is pending. Declining releases the reserved replacement stock; accepting swaps the order item without changing its price.
- Store ratings and optional written reviews after the buyer confirms receipt. Sellers can view recent reviews for their store.
- Order issue reports for missing or damaged items, late delivery, payment problems, or other concerns. Buyers can see the support status and response on the order page; admins can manage reports in **Admin panel → Support & refunds**.
- Reorder from order history, which checks current product availability and stock before adding anything to the cart.
- For products where the seller offers blending, buyers can add an optional preparation note of up to 240 characters in the cart. The seller sees the note with the blending request.

Apply `20261107070000_public_store_reviews.sql` to show published buyer ratings and comments on the public store page. Reviews are limited to verified completed purchases, buyer identities are not disclosed, and the page also lists currently available products from that store.

## Order chat, delivery windows, seller promos, and alerts

Apply `20261107200000_chat_slots_promos_alerts_calls.sql` to enable the latest marketplace features. Deploy the updated `monnify-payment` and `payment-simulator` Edge Functions after applying the migration so all checkout methods use the same delivery-window and promo validation.

- Buyers select a morning, afternoon, or evening delivery window at checkout. The selected window appears in buyer, seller, and rider order details.
- Buyers and the seller for each store in the order can exchange messages in a private, order-scoped chat. Live message updates use Supabase Realtime; the chat can still be reopened to load messages if realtime is unavailable.
- A seller can create one active 10%-off promo code for their store. A buyer can apply it to eligible items in their cart; delivery and service fees are excluded. The code can be redeemed once per buyer, and the seller's payout is reduced by the discount. Cancelling an order releases the redemption.
- Buyers can subscribe to back-in-stock alerts on unavailable saved products. The app shows restock alerts in Notifications. Sellers see low-stock listings and alerts when available inventory drops to five units or fewer.
- Riders can optionally save a phone number and enable buyer calls in their profile. The buyer can call only the assigned, opted-in rider while the order is actively out for delivery; phone numbers are never exposed through general profile views.

Delivery windows are named periods rather than guaranteed clock-time appointments. The low-stock alert threshold is five available units.

## Scheduling, cancellations, rewards, and support

Apply `20261107210000_growth_delivery_and_support.sql` after the previous marketplace migrations, then deploy the updated `monnify-payment`, `payment-simulator`, and `notify-order-event` Edge Functions. Do not apply this migration to production until the schema and feature flows have been reviewed and deployment is approved.

- Buyers can schedule delivery for today through 14 days ahead in 8am–12pm, 12pm–4pm, or 4pm–8pm windows. Past same-day windows are rejected by the database.
- Orders can be cancelled automatically before seller acceptance. Later buyer cancellation requests require admin review. Approved cancellations restore reserved stock once, reverse redeemed points, and create a manual refund record for eligible real Monnify payments.
- Admins review cancellation requests and record manual refund processing in **Admin panel → Support & refunds**. GetBuy does not initiate a refund transfer; admins must complete it through the payment provider and enter the transfer reference.
- Buyers earn 1 point per ₦100 of eligible product spend after confirming receipt of a real paid order. Every 100 points equal ₦100 off eligible products; redemption is capped at 10% of the product subtotal. Loyalty discounts are marketplace-funded and do not reduce seller payouts.
- Referral codes award 500 points each to the referrer and new buyer after the new buyer’s first real paid, buyer-confirmed order. Simulated payments are excluded.
- Sellers can review 30-day sales totals and update multiple stock counts from the inventory panel. Riders can view delivery history, delivery windows, remittance status, and recorded payout amounts.
- New chat messages, stock alerts, loyalty/referral rewards, cancellation updates, and refund status updates are stored in-app and can be dispatched to a user’s registered Expo push token.

The rewards rules are fixed in the migration. Refunds remain manual; no payment-provider refund API is called.

## Product sizes and selectable cart

Apply `20261108150000_product_variants_and_custom_cart.sql` after the marketplace migrations above, then deploy the updated `monnify-payment` and `payment-simulator` Edge Functions. Sellers can keep base-unit pricing and add separately priced, separately stocked size/pack options. Buyers can enter a custom base-unit amount or choose a seller-defined option; checkout revalidates the selected stock and price atomically. Cancellation and failed-payment flows return reserved quantities to the matching inventory.

The buyer cart supports category groups, item selection, removal, quantity changes, and promo previews against selected items. Existing product reviews remain verified store reviews; the product page does not invent product-specific ratings.

## Admin staff roles

The admin portal supports separate staff accounts for customer service, account management, and finance. Existing accounts with `profiles.role = 'admin'` are preserved as super administrators.

To enable role-scoped access:

1. Review and apply `20261126170000_admin_role_scoping.sql` to the Supabase project.
2. Deploy the `admin-manage-staff` Edge Function and include its `verify_jwt = true` setting from `supabase/config.toml`.
3. Build and deploy the admin web app.
4. Sign in as a super administrator and use **Staff access** to invite team members or assign roles to existing GetBuy accounts. New staff receive a password setup email; existing accounts keep their current sign-in details.

Customer service can handle issue reports and cancellation requests; account managers handle store, rider, and product operations; finance staff handle refunds, reports, and payouts. Super administrators retain all sections and manage staff. Do not share passwords between staff members.
