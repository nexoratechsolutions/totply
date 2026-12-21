# Development, architecture and release notes

This document is for contributors and anyone building or auditing TOTPly from source. End-user instructions live in the [README](../README.md) and [install guide](install.md).

## Build and checks

Prerequisites: [Bun](https://bun.sh/) and Node-compatible browser automation dependencies installed by `bun install --frozen-lockfile`.

```sh
bun install --frozen-lockfile
bun run build          # bundles src → dist/chrome + dist/firefox
bun run test           # RFC and core security/format unit suite
bun run lint:firefox   # Firefox web-ext validation
bun run test:chrome    # Playwright Chromium integration scenario
bun run test:firefox   # Selenium Firefox smoke scenario
```

`bun run build` uses Bun’s native bundler to emit minified JS, CSS and local static fonts. `node_modules`, build outputs, temporary profiles, failed-test artifacts, keys and environment files are ignored by Git.

## Architecture

```text
                         ┌────────────────────────────────────────────┐
 Toolbar popup ─────────▶│ Background service worker / scripts        │──────▶ IndexedDB sealed vault
 Options page  ─────────▶│ · origin/page authentication              │        (AES-256-GCM ciphertext only)
                         │ · code generation & session ownership       │
                         │ · explicit save/autofill policy             │──────▶ Ephemeral session storage
                         └───────────────┬────────────────────────────┘        (unlocked key; browser-managed)
                                         │ public metadata / current code only
                                         ▼
 Allowed top-level pages ─▶ Isolated content script ─▶ closed shadow-root approval UI
                             · DOM/QR detection          · no vault key
                             · native input/change       · no submit / click / Enter
```

| Path | Responsibility |
| --- | --- |
| [src/core](../src/core) | RFC 4648 Base32, RFC 6238 OTP, otpauth parser/builder, public-suffix domain normalization, validation and normalization |
| [src/crypto](../src/crypto) | Web Crypto PBKDF2, AES-GCM vault sealing/unlocking, encrypted backup envelopes |
| [src/storage](../src/storage) | IndexedDB ciphertext store only |
| [src/background](../src/background) | Serialized vault state machine, operation allowlists, permissions, policy, fill offers, alarms and notifications |
| [src/content](../src/content) | Heuristic field/setup detection, QR decoding, isolated approval overlay and native-setter autofill |
| [src/popup](../src/popup), [src/options](../src/options), [src/ui](../src/ui) | React interface, onboarding, account manager, settings, storage/import/export UX |
| [src/shared](../src/shared) | Browser API selection and command/event names |
| [scripts](../scripts) | Bun build, icons, packaging and loopback-only testing fixtures |
| [assets/branding](../assets/branding) | Source icon master used to regenerate the extension and public-site icons |
| [tests/unit](../tests/unit) | RFC vectors, storage-format crypto and validation tests |
| [tests/browser](../tests/browser) | Chromium Playwright suite and Firefox Selenium smoke suite |
| [site](../site) | Static GitHub Pages homepage and privacy policy, deployed by `.github/workflows/pages.yml` |
| [docs](.) | Privacy source of truth, security model, testing notes, installation and development notes |

## Security decisions that matter

- **Least privilege at install:** only `storage`, `alarms`, `notifications`, and `scripting` are required. Broad host patterns are optional; enabling detection requests them and disabling it removes them. Dynamic script registration is session-scoped and top-level only.
- **Secrets never go to content scripts.** Pages supply untrusted candidate strings; the authenticated background parses, encrypts and stores them. Code generation stays in the extension background. A page receives only the short-lived code for its own matching account, and offers are bound to one tab, document, origin, site and route.
- **No automated form submission or password scraping.** Hidden/disabled/read-only fields, search, email, username, password and generic fields are excluded. The extension doesn’t read arbitrary text into a vault and uses a closed shadow root to isolate its prompts.
- **Session semantics:** unlocked key material is retained in memory and a browser-managed, non-persistent session store so operations survive Chromium service-worker suspension. It is not written into IndexedDB or local storage and isn’t accessible to ordinary pages. Browsers may suspend idle-lock alarms during sleep, so inactivity locking is not a defense against a compromised host.
- **Offline is not an absolute claim about browser traffic.** TOTPly’s runtime bundles have no analytics, external requests, update pings or network code for secrets. The browser itself may make its own extension-update or sync requests for permissions and browser services. Account data stays outside browser sync.

Read the [threat model and limitations](security.md) before using high-value credentials. This preview has **not** undergone a third-party security audit. Do not describe it as “audited,” “unhackable,” or formally “certified.” MIT licensing doesn’t certify store compliance; Chrome Web Store and Firefox Add-ons review are separate publisher processes.

## Release gates before production

- Complete the native optional-permission prompt flow through a real user gesture in Chrome and Firefox.
- Expand Firefox coverage toward Chrome parity, including trusted autofill, multi-account selection, expiry refresh, custom icons and appearance settings.
- Test a signed Firefox build (including Firefox for Android), mobile input modes, locales/keyboards and install lifecycle.
- Capture and review real screenshots for public documentation.
- Complete an independent security review, extension-store policy review, signed Chrome/Firefox packages, reproducible builds and source archive submission where required.
- Fix or explicitly document any unsupported DOM patterns and browser/API differences found by those tests.

See [testing.md](testing.md) for verified checks and recorded gaps and [CHANGELOG.md](../CHANGELOG.md) for release scope.
