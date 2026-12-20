# Testing and release validation

## Verified locally for 0.1.0

- `bun test tests/unit/core.test.js`: **26 passing tests, 335 assertions**. Covers Base32 RFC vectors and invalid input, RFC 6238 SHA-1/SHA-256/SHA-512 eight-digit vectors across six timestamps, RFC 4226 HOTP vectors, six/eight digits and non-default periods, otpauth validation, canonical domain equality and decoys, PBKDF2 standard vector, AES-GCM round trips and wrong-key/tamper cases, KDF bounds, encrypted backup integrity and restore normalization/deduplication.
- `bun scripts/build.mjs`: successfully generates both `dist/chrome` and `dist/firefox` bundles and manifests. Bundle sizes are printed at build time.
- `web-ext lint --source-dir dist/firefox`: completed with **0 errors, 0 notices and 5 unsafe-innerHTML warnings**. Warnings include React's internal DOM assignments and the overlay's escaped construction. They are not proof of absence of injection issues; review them before store submission.
- The operator's default `node_modules` were initially installed via npm, then project scripts were moved to Bun with a Bun lockfile. Remove leftover npm lockfile if present. Bun's offline/native end-to-end tooling and shell artifacts are ignored.

## Real-browser harness — incomplete sign-off

`tests/browser/run.mjs` provides a substantial Playwright-driven Chrome scenario using a loopback-only fixture (`scripts/serve-test-site.mjs`). It covers UI onboarding, add/search/favorite/edit/delete, generated code checks, lock/unlock, PIN change, optional permission grant, setup QR/manual offer, review, duplicate detection, verification approval, multi-account selection, trusted autofill, six-box entry, expiry refresh, safe input exclusions, encrypted backup, custom icon and dark mode. **That harness has not produced a passing complete run in this checkout.** The initial Wrangler-era diagnostic failed to discover a running extension service worker; the fixture also still calls Bun-specific spawn APIs when launched by `bun run test:chrome`, so convert those calls to Node-compatible spawning before treating the script as a supported test. Do not cite this harness as evidence that those scenarios passed. A failed artifact is not a passing test. The `test:firefox` script is a placeholder Selenium attempt, not a working Firefox integration suite. Firefox for Android is untested.

To run core tests without a browser:

```sh
bun test tests/unit/core.test.js
bun scripts/build.mjs
bun node_modules/web-ext/bin/web-ext.js lint --source-dir dist/firefox
```

Before release: fix the real-browser harness dependency on Bun-only APIs; make it run under Bun or Node consistently; configure browser paths; exercise the optional permission through a real user gesture and click a test fixture's own Verify button only after confirming the extension never invokes it. Confirm refreshed codes across a full expiry period and check log out/lock/session restart behavior. Run Firefox equivalent scenarios with a temporary signed or developer build, then test mobile input modes and install lifecycle. Record versions, outcomes and latency from the actual final build. No stored password, secret, OTP code, browsing log or exported backup should be attached to public test reports.
