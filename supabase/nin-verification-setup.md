# Seller and rider NIN verification

Seller and delivery-partner NIN verification is optional. Only users who choose to verify give consent and submit their NIN to Dojah's Nigeria NIN lookup endpoint. The `verify-nin` Edge Function compares the returned first, middle, and last names with the account name, then discards the provider response. GetBuy stores the verification outcome, requested role, consent, and timestamps; it does not store the NIN or identity record. Seller and rider accounts remain usable when verification is skipped or fails.

Verification attempts are limited to one per account per minute. A changed profile name resets the verification status but does not change the active account role. New seller/rider accounts receive their selected role without NIN verification.

## Configure Dojah

1. Create and activate a Dojah account and enable Nigeria NIN lookup. See the [Dojah NIN lookup guide](https://docs.dojah.io/api-reference/individual-verification/nigeria/lookup-nin.md).
2. In Supabase Edge Function secrets, set:
   - `DOJAH_APP_ID` to the App ID for the selected Dojah environment.
   - `DOJAH_SECRET_KEY` to that environment's server-side secret key.
   - `DOJAH_ENVIRONMENT` to exactly `sandbox` or `production`.
3. Use only Dojah's documented sandbox test NINs with `DOJAH_ENVIRONMENT=sandbox`. Never test a real person's NIN against sandbox data. Production uses `https://api.dojah.io` and bills successful calls from the Dojah wallet; sandbox uses `https://sandbox.dojah.io`.
4. Deploy the `verify-nin` Edge Function after setting the secrets. Do not put Dojah secrets in the app or Vercel variables.
5. After switching providers, remove the old `PREMBLY_API_KEY` Supabase secret if no other service uses it.

The function calls `GET /api/v1/kyc/nin?nin=...` over HTTPS with the `Authorization` and `AppId` headers. A provider 404 is treated as “record not found”; other provider or configuration errors leave the account unverified and return a retryable error. The raw provider response, NIN, and identity fields are never logged or sent to the app.
