# Testing and release validation

## Verified locally for 0.2.0

- `bun test tests/unit/core.test.js`: **26 passing tests, 343 assertions**. Covers Base32 RFC vectors and invalid input, RFC 6238 SHA-1/SHA-256/SHA-512 eight-digit vectors across six timestamps, RFC 4226 HOTP vectors, six/eight digits and non-default periods, otpauth validation, canonical domain equality and decoys, PBKDF2 standard vector, AES-GCM round trips and wrong-key/tamper cases, KDF bounds, encrypted backup integrity and restore normalization/deduplication.
- `bun scripts/build.mjs`: successfully generates both `dist/chrome` and `dist/firefox` bundles and manifests. Bundle sizes are printed at build time.
- `web-ext lint --source-dir dist/firefox`: completed with **0 errors, 0 notices and 5 unsafe-innerHTML warnings**. Warnings include React's internal DOM assignments and the overlay's escaped construction. They are not proof of absence of injection issues; review them before store submission.
- Dependencies are pinned by `bun.lock`; build output, temporary profiles and test artifacts are ignored by Git.

## Real-browser harnesses - Chrome and Firefox passing

`tests/browser/run.mjs` provides a Playwright-driven Chrome scenario using a loopback-only fixture (`scripts/serve-test-site.mjs`) and runs under Node via `node tests/browser/run.mjs --browser=chrome` (`npm run test:chrome` / `bun run test:chrome`). The fixture no longer depends on Bun-only spawn APIs. It covers UI onboarding, add/search/favorite/edit/delete, generated code checks, lock/unlock, PIN change, setup QR/manual offer, review, duplicate detection, verification approval, multi-account selection, trusted autofill, six-box entry, expiry refresh, safe input exclusions, encrypted backup, custom icon and dark mode.

- Last local run: **18/18 passing** on Linux with Chrome 160.0.8195.19 via Playwright's Chromium 1259 (about 40 seconds).

`tests/browser/firefox.mjs` is a Selenium + geckodriver Firefox smoke suite (`npm run test:firefox` / `bun run test:firefox`). It installs the unpacked Firefox build temporarily, drives the popup and options pages, verifies encrypted onboarding storage, manual 8-digit SHA-256 account codes, lock/unlock and PIN change, setup QR detection with review-tab save and duplicate detection, verification approval with no form submission, safe-field exclusions, split-box fill protection, and encrypted backup export/preview/wrong-password rejection.

- Last local run: **7/7 passing** on Linux with Firefox 162.0.1 (about 8 seconds).
- Automation limits, by design: both suites copy the extension to a temporary directory, pre-grant the optional host permissions (native optional-permission prompts cannot be accepted by headless automation) and open the content-script shadow root so the approval UI can be driven by the test tools. The product build in `dist/` keeps optional permissions and its closed shadow root unchanged. The Chrome expiry-refresh test temporarily uses a 5-second account period to cover a real window boundary quickly.
- Still not covered here: the native optional-permission prompt through a genuine user gesture, Firefox for Android, mobile input modes and install lifecycle. The full Chrome scenario matrix has not been duplicated one-for-one in Selenium for Firefox; the Firefox suite is a smoke-level subset.

## Manual demo site

Run a realistic local website with request and verification logging to try the extension by hand:

```sh
bun run demo:site                 # http://localhost:4173
node scripts/serve-demo-site.mjs --port 4200
```

Routes: `/` home, `/signup` account + authenticator enrollment (QR and manual key), `/login` password step, `/verify` single code field, `/verify/split` six code boxes, `/trusted` trusted-autofill check, `/safety` fields TOTPly must not fill, `/help` step-by-step guide. The server logs each request, the verification code it received (accepted/rejected) and any fields posted from the safety page, with setup secrets redacted in request URLs. Demo account: `alex@example.test`, TOTP secret shown on `/signup` and `/help`.

To run core tests without a browser:

```sh
bun test tests/unit/core.test.js
bun scripts/build.mjs
bun node_modules/web-ext/bin/web-ext.js lint --source-dir dist/firefox
```

Before release: exercise the native optional permission through a real user gesture and click the fixture's own Verify button only after confirming the extension never invokes it. Confirm refreshed codes across a full 30-second account period and check lock/session restart behavior. Expand Firefox coverage or test a signed/developer build manually, then test mobile input modes and install lifecycle. Record versions, outcomes and latency from the actual final build. No stored password, secret, OTP code, browsing log or exported backup should be attached to public test reports.
