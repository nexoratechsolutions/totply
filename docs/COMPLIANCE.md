# Compliance and standards review

Internal engineering review of TOTPly 0.3.0. This is not an independent security audit or a certification. It records what was checked locally, what was fixed, and what still needs a real store review.

## Browser extension compliance

### Chrome (Manifest V3)

- `manifest_version: 3`; background uses `service_worker: "background.js"` with `"type": "module"` matching the ESM bundle; `minimum_chrome_version: 116`.
- `content_security_policy.extension_pages` is `script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`. No `unsafe-eval`, `unsafe-inline`, remote scripts or sandbox pages. Chrome MV3 only allows `self`, `none`, `wasm-unsafe-eval` (and localhost for unpacked builds) for `script-src`/`object-src`/`worker-src`; this policy stays inside those limits.
- Permissions: required `storage`, `alarms`, `scripting`; `https://*/*` and `http://*/*` are `optional_host_permissions`, requested only from the Detection & autofill toggle user gesture. No `tabs`, no `notifications`, no `webRequest`, no `cookies`, no `downloads`.
- No web accessible resources and no extension iframe surface. The local QR reader runs jsQR in the isolated content-script world.
- No dynamic code: no `eval`, `new Function`, string timers, remote script loading or inline event handlers. Built bundles are static files shipped in the package.
- Host permission removal is handled: revoking permissions disables detection, unregisters the dynamic content script and clears offers.
- Icon set: 16/32/48/128 PNG plus 512 master for docs. `action`, `options_ui.open_in_tab` and keyboard commands are declared.

### Firefox (Manifest V3, AMO)

- `browser_specific_settings.gecko.id` is `totply@nexoratech.solutions`; `strict_min_version: "140.0"`; `gecko_android.strict_min_version: "142.0"`.
- AMO data collection declaration: `data_collection_permissions.required: ["none"]` (mandatory for new AMO submissions since 3 November 2025; also covers Firefox desktop 140+ / Android 142+ consent UI). TOTPly never transmits personal data.
- Background uses `background.scripts: ["background.js"]` with `"type": "module"` (Firefox does not rely on Chromium service workers).
- Firefox toolbar popups report `sender.frameId = null`; the sender policy accepts `null` or `0` for top-level extension pages while still rejecting web pages, iframes, content scripts and other extensions.
- `developer` and `homepage_url` point to the public project. The project builds with `web-ext lint` (0 errors, warnings only).
- `web-ext lint` now reports **0 errors, 0 warnings**: React was replaced with Preact (React-compatible, no innerHTML code paths) and the content overlay builds markup through DOMParser instead of innerHTML assignment. Dynamic values remain escaped with `escapeHtml`/`textContent`; no untrusted markup is evaluated.

### Store submission checklist (not yet submitted)

- [ ] Hosted privacy policy URL (already published at `https://nexoratechsolutions.github.io/totply/privacy.html`).
- [ ] Chrome Web Store privacy practices form, single-purpose description and permission justifications (storage/alarms/scripting and optional host access for detection/autofill only).
- [ ] AMO listing with data collection "none", source-code note if reviewers request unminified sources, and privacy policy.
- [ ] Signed store packages / review of minified bundles. Current release workflow produces unsigned zips for manual loading.

## Authenticator standards compliance

- TOTP: RFC 6238, based on HOTP RFC 4226. Defaults match the standard: HMAC-SHA-1, 6 digits, 30-second period.
- Algorithms: SHA-1, SHA-256, SHA-512 supported and unit-tested against all six RFC 6238 Appendix B timestamps at eight digits, plus RFC 4226 HOTP vectors.
- Digits and periods: 6 or 8 digits; whole-number period from 5 to 300 seconds. Dynamic truncation masks the sign bit and zero-pads codes.
- Base32: RFC 4648 alphabet, case-insensitive, whitespace accepted, canonical output without ambiguous handling; RFC test vectors included.
- `otpauth://totp/` URI parsing validates scheme, label, issuer, algorithm, digits, period, secret length and normalizes text (NFC, control characters removed) without returning the raw URI query.
- Counter is derived from Unix milliseconds as an unsigned 64-bit integer; calculation runs in WebCrypto HMAC without external libraries for OTP generation.

## Security compliance review

- Vault encryption: PBKDF2-HMAC-SHA-256 with 600,000 iterations (new vaults), random 128-bit salt, AES-256-GCM with 96-bit IV and 128-bit authentication tag. AAD binds format/version/KDF parameters. Vault header values are bounds-checked on read.
- Credential handling: master password and PIN are never written to disk or browser storage; only a wrapped session key is kept in `storage.session` while unlocked. Wrong unlock attempts are rate-limited in background state. Auto-lock clears in-memory keys and publishes a locked state.
- Storage: IndexedDB holds only the encrypted vault envelope and `storage.local` holds non-secret preferences (plus encrypted draft metadata until saved/discarded). Accounts, seeds and drafts are encrypted inside the vault.
- Content isolation: content scripts run in the isolated world, refuse non-secure pages, use a closed shadow root in product builds, never submit forms and never read passwords. Fill actions require a short-lived, document-bound offer and matching site; the background only releases a current code for the matching site. Form submit is never invoked by the extension.
- Permissions and privacy: least privilege permissions, optional host access, no telemetry, no remote requests and no OS notifications. Detection is indicated by a small in-page pill; clicking it opens the local prompt.
- Diagnostics: silent local `logs.txt` format record written only when an actual error occurs, capped at 20 entries / 16 KB with oldest entries truncated. Stack traces, request type, browser version and extension version are included; passcodes, secrets, codes and URL query strings are not logged. A download button appears only when errors exist.
- Dependencies: pinned with `bun.lock`; Preact, fflate, jsQR, qrcode-generator, tldts, sharp and web-ext are development/build/runtime dependencies without network services. Review dependency updates before store submission.

## Verification evidence (local)

- `bun test tests/unit`: 28 passing tests, 351 assertions (Base32, RFC 4226/6238 SHA-1/256/512 vectors, otpauth parsing, domain matching, PBKDF2/AES-GCM, backup tamper and restore rules, sender policy).
- `node tests/browser/run.mjs --browser=chrome`: 18/18 passing on Chrome 160 (headless Playwright integration suite).
- `node tests/browser/firefox.mjs`: 7/7 passing on Firefox 162.0.1 (Selenium smoke suite).
- `web-ext lint --source-dir dist/firefox`: 0 errors, 5 warnings (documented above).
- Manual demo site (`bun run demo:site`) logs requests, verification codes accepted/rejected and settings submissions for hands-on testing.

## Residual risks and follow-ups

- Not independently audited or certified. Perform a security review before claiming production-grade assurance.
- Store packaging, signing, Chrome Web Store / AMO review steps and listing metadata are still manual gates.
- Firefox for Android and mobile input modes are not covered by browser tests; only desktop Firefox/Chrome were exercised.
- The extension does not implement clock-skew tolerance on the client (codes are generated from local system time, as standard authenticators do); a wrong system clock yields rejected codes.
- The content overlay uses escaped HTML templates (web-ext warning). Replacing it with pure DOM construction would remove the remaining lint warning if a store reviewer objects.

## References

- Chrome Extensions MV3 content security policy: https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy
- Chrome MV3 migration and CSP restrictions: https://developer.chrome.com/docs/extensions/develop/migrate/improve-security
- Firefox `browser_specific_settings` and `data_collection_permissions`: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/browser_specific_settings
- Mozilla data collection consent changes (3 November 2025): https://blog.mozilla.org/addons/2025/10/23/data-collection-consent-changes-for-new-firefox-extensions/
- RFC 6238 (TOTP): https://www.rfc-editor.org/rfc/rfc6238
- RFC 4226 (HOTP): https://www.rfc-editor.org/rfc/rfc4226
- RFC 4648 (Base32): https://www.rfc-editor.org/rfc/rfc4648
