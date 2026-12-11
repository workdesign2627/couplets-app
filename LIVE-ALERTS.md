# Live Play lock-screen alerts

New pending invitations trigger one generic notification on each enrolled device in the room except the sender. Later story turns, results and declines do not trigger pushes. Existing polling handles foreground play. A tap opens the app and checks the latest invitation. Delivery is best effort and expires after 30 minutes.

## Supabase setup

Use the existing free project abfqqrxcxmyzianhvrfc. Keep credentials out of source control, support messages, screenshots and CI logs. No billing upgrade is required for this design. Free quotas and project suspension can interrupt delivery.

1. Run `node tools/live-alert-keys.mjs` once in a private local terminal. Keep the output in a password manager. Replacing the signing key requires reenrollment.
2. In Supabase Vault add two entries. Store the public value as `live_vapid_public` and the LIVE_HOOK value as `live_hook`. Use only the values after the equals signs.
3. In Edge Function Secrets add `LIVE_HOOK` with the same value, `LIVE_VAPID_JWK` with the complete one-line private JSON, and `LIVE_CONTACT` with a real mailto address such as `mailto:you@example.org`. Keep the JWK on the server.
4. With the Supabase CLI authenticated, run `supabase functions deploy live-alert --project-ref abfqqrxcxmyzianhvrfc --no-verify-jwt` from the repository root. The function checks its own private hook header. Never put this header in a client.
5. Run `supabase/migrations/202612110001_live_alerts.sql` once in the project's SQL editor. It requires Vault, pg_net and the existing live_challenges table. Keep the private and net schemas out of the exposed Data API schemas. No dashboard webhook is needed.
6. Publish the updated www folder through the existing Pages workflow. Open the installed Home Screen app on iOS 16.4+ or Chrome on Android. Link the room under Settings → Partner → Link phones (Live Play), then tap Turn on alerts. Allow notifications and lock-screen display. Each installation has its own player ID. Use one installation per phone for play and alerts.

## Optional signed Android APK

The Chrome app works without Firebase project setup. For native delivery, use a Firebase Spark project and register Android package `com.example.thelastword`. Enable the Firebase Cloud Messaging HTTP v1 API. Do not enable billing.

1. Download the Android client google-services.json. Store its base64 encoding as GitHub Actions repository secret `GOOGLE_SERVICES_JSON_BASE64`. In PowerShell, use `[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\Downloads\google-services.json")) | Set-Clipboard`, paste into the secret field and clear the clipboard. Local builds can use android/app/google-services.json. This is client configuration only.
2. Give a dedicated service account permission to send FCM messages (cloudmessaging.messages.create). Store its complete JSON key as the Edge Function secret `LIVE_FIREBASE` using compact JSON with escaped newlines. Never put the service account key in the APK or GitHub. Keep local credentials outside the repository.
3. Build and install the signed APK as usual. Without the client configuration the APK still builds and offers Chrome as a fallback. Open it and enable alerts in the linked room. Google Play services must be available. Android force-stop blocks delivery until reopening.

## Verification and limits

Run `node tests/live-alerts.mjs` locally. It uses disposable keys and mock network responses. To test real delivery, close the receiving app normally, lock its phone and send a quiz from the other phone. Check that only the receiver sees the generic alert. Tap it and accept. Reverse roles and send a story. Verify no story text appears. Disable alerts, repeat and verify that foreground invitations still work. Test declining permission and switching rooms. A new room requires fresh opt-in.

The server stores the room hash, device ID, hashed enrollment capability, delivery endpoint or FCM token, and refresh time. Push providers receive delivery metadata. Game payloads stay encrypted. The six-device limit and 90-day inactivity cutoff bound per-room registrations. Reopen the app to refresh tokens. Old rows are pruned on registration. Turn off alerts before clearing app data. A lost capability may require an administrator to remove a stale registration. Treat the room code as private. The existing anonymous room model does not authenticate individuals or provide global abuse prevention.

Check Edge Function logs for delivery statuses. Zero indicates a transport or configuration failure. HTTP 404 or 410 may indicate an expired subscription. Turn alerts off and back on. If the function receives no requests, verify both hook values, the trigger, and pg_net responses. No retry queue is implemented. To pause delivery without changing gameplay, disable the live_alert_insert trigger on public.live_challenges.
