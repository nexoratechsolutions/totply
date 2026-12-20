<div align="center">

<img src="src/icons/512.png" width="112" alt="TOTPly emblem: an emerald geometric vault and gold key">

# TOTPly

**Your smart TOTP authenticator.**

Encrypted keys. Current codes. Automatic detection and thoughtful autofill — without the cloud.

[![Version](https://img.shields.io/badge/version-0.1.0_preview-245546)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-d3a363.svg)](LICENSE)
[![Chrome](https://img.shields.io/badge/Chrome-Manifest_V3-245546)](dist/chrome/manifest.json)
[![Firefox](https://img.shields.io/badge/Firefox-140%2B_%7C_Android-245546)](dist/firefox/manifest.json)
[![Privacy](https://img.shields.io/badge/privacy-local_by_design-245546)](docs/privacy.html)
[![Runtime](https://img.shields.io/badge/runtime-Bun-f2e7d5)](https://bun.sh)

[Install locally](docs/install.md) · [Security](docs/security.md) · [Development](#development) · [Privacy](docs/privacy.html) · [Changelog](CHANGELOG.md)

</div>

> **0.1.0 public preview — review before using with critical accounts.** The vault, local code generation, browser packages, encryption tests and Firefox extension lint are implemented. Store signing and complete end-to-end sign-off are **not** complete. No browser-store release is claimed. See [Release validation](docs/testing.md).

TOTPly is a shared-codebase authenticator for Google Chrome, Mozilla Firefox Desktop and Firefox for Android. It can keep your TOTP accounts in the browser, recognize enrollment QR codes and verification fields on sites you allow it to access, ask before saving or filling, and refresh a code when its time window ends. **It never submits your login form.**

## What it does

| Discover | Approve | Authenticate |
| --- | --- | --- |
| Detects setup QR images, revealable setup-key fields and verification forms on eligible sites. | Shows the service and account username. Nothing is saved or filled until you approve it. | Generates the current code locally and fills the matching field; never sends it to TOTPly or another server. |

### A vault that stays with you

- **AES-256-GCM** authenticated encryption for the full account payload, including notes, custom icons, website associations and setup drafts.
- **PBKDF2-HMAC-SHA-256**, 600,000 iterations and a random 256-bit salt for new vaults; fresh random nonces for every sealed update.
- Master password or numeric PIN; honest trusted-PIN warning; passcode change re-encrypts with a new key.
- Automatic inactivity locking from **30 seconds through seven days**, plus manual locking and session locking on browser restart.
- **AES-256-GCM encrypted backups** with a separate password, fresh salt and nonce for every export. Restorable in Chrome or Firefox after the backup is installed on the target browser. No plaintext export path.
- No remote API, analytics, telemetry, CDN assets, remote fonts or third-party page scripts are bundled into the UI. Fonts and application icons are packaged locally.

### Accounts built for everyday use

- Add accounts manually with Base32 setup keys, upload a QR screenshot, or review a detected enrollment.
- SHA-1, SHA-256 and SHA-512; six or eight digits; configurable period from 5 to 300 seconds; RFC 6238 time steps.
- Search, filters, favorites, A-Z/recent sorting, pagination, editable issuer/username/website/notes and custom local icon encoding.
- **Six/eight-digit codes** with copy buttons and a countdown that follows the actual code expiry, including sub-second refresh.
- Light, dark and system styles, responsive layouts and locally rendered offline fonts.

### Autofill on your terms

1. Save an account and associate it with its website domain, such as `example.com`.
2. Unlock TOTPly, then enable **Detection & autofill** in settings. The browser shows the optional website-access permission only at this point. No host permission is declared as mandatory at installation.
3. Choose **Ask me every time**, **Automatic on trusted sites**, or **Do not fill**.
4. Open the verification step. TOTPly matches accounts by canonical registrable domain, shows the username or label, and asks you to choose when there are multiple possibilities.
5. Fill one field or six one-character boxes. TOTPly dispatches normal input/change events using native setters, never synthetic Enter or a submit click.
6. At expiry, it can replace **the exact code it previously wrote**, only on the same route and while that account is still approved. A human edit stops replacement.

> **Trusted means narrow.** Automatic filling requires enabled detection, an unlocked vault, the “trusted sites” mode, the website listed explicitly, and exactly one linked account. HTTPS and loopback HTTP are eligible for page activation. HTTP sites on the network are not filled. Third-party frames on a website are not filled; a cross-origin login iframe is unsupported. TOTPly cannot guarantee compatibility with every custom verification widget.

## Preview

Screenshot capture is a release-documentation task; no live-extension screenshots have been accepted into this commit yet. Do not treat design source or mockups as test evidence. The interface is implemented in [`src/popup/Popup.jsx`](src/popup/Popup.jsx), [`src/options/OptionsApp.jsx`](src/options/OptionsApp.jsx), [`src/content/ui.js`](src/content/ui.js), and their CSS.

The visual language uses warm paper white, evergreen actions, muted gold timers and a custom geometric TOTPly mark. The popup is sized for the toolbar; settings are responsive for desktop and mobile-width views.

## Install the preview

These are unsigned developer packages, not store downloads. The build outputs under `dist/` are generated locally and excluded from Git; run the build first (or use the release archives when attached to a tagged release).

### Chrome / Chromium

1. Run `bun install` and `bun run build`.
2. Visit `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the absolute path to `dist/chrome`.
3. Open TOTPly from the toolbar, create a vault, add an account.
4. Open **Settings → Detection & autofill**, enable detection, then approve the browser's optional all-site access prompt. Detection stays off if you do not approve it.

Requires Chrome/Chromium 116+. Unsupported Chromium forks and enterprise-managed environments may differ.

### Firefox Desktop

1. Build, then open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on** and select `dist/firefox/manifest.json`.
3. Temporary add-ons do not survive browser restarts. For a normal install use an official build signed by Mozilla Add-ons, not a forced unsigned install. The fixed add-on ID is `totply@nexoratech.solutions`.
4. In Firefox for Android, install the signed build and use the extensions menu from the browser. The manifest claims Android 142+; mobile UX and actual device behavior require dedicated testing.

### First use

Create a master password (12–256 characters, not only spaces) or choose **Set up a PIN**. A PIN is 6–12 digits; initial setup creates a password-protected vault first, then rotates to the PIN. The PIN is shown once inside the local popup and is never persisted as plaintext. Store it in your password manager.

Keep a separate recovery path for critical accounts. TOTPly cannot reset a forgotten passcode. Encrypted TOTPly backups still need their own password; importing them in a fresh installation requires a destination vault, and the preview does not provide a web-based emergency recovery portal.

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
| [src/core](src/core) | RFC 4648 Base32, RFC 6238 OTP, otpauth parser/builder, public-suffix domain normalization, validation and normalization |
| [src/crypto](src/crypto) | Web Crypto PBKDF2, AES-GCM vault sealing/unlocking, encrypted backup envelopes |
| [src/storage](src/storage) | IndexedDB ciphertext store only |
| [src/background](src/background) | Serialized vault state machine, operation allowlists, permissions, policy, fill offers, alarms and notifications |
| [src/content](src/content) | Heuristic field/setup detection, qr decoding, isolated approval overlay and native-setter autofill |
| [src/popup](src/popup), [src/options](src/options), [src/ui](src/ui) | React interface, onboarding, account manager, settings, storage/import/export UX |
| [src/shared](src/shared) | Browser API selection and typed-by-convention command/event names |
| [scripts](scripts) | Bun build, icons, browser packaging and loopback-only testing fixtures |
| [tests/unit](tests/unit) | RFC vectors, storage-format crypto and validation tests |
| [docs](docs) | Security model, testing notes, installation and GitHub Pages privacy policy |

### Security decisions that matter

- **Least privilege at install:** only `storage`, `alarms`, `notifications`, and `scripting` are required. The broad host patterns are optional; enabling detection requests them and disabling it removes them. Dynamic script registration is session-scoped, with a top-level-only configuration.
- **Secrets never go to content scripts.** Pages supply untrusted candidate strings; the authenticated background parses, encrypts and stores them. Code generation stays in the extension background. A page receives only the short-lived code for its own matching account and offers are bound to one tab, document, origin, site and route.
- **No automated form submission, no password scraping.** Hidden/disabled/read-only fields, search, email, username, password and generic fields are excluded. The extension doesn't read arbitrary text into a vault and uses a closed shadow root to isolate its prompts.
- **Session semantics:** unlocked key material is retained in memory and a browser-managed, non-persistent session store so operations can survive Chromium service-worker suspension. It is not written into IndexedDB or local storage and isn't accessible to ordinary pages. Session expiry is checked by background operations and alarms; browsers may suspend alarms during sleep, so inactivity locking is not a defense against a compromised host.
- **Offline is not an absolute claim about browser traffic.** TOTPly's runtime bundles have no analytics, external requests, update pings or network code for secrets. The browser itself may make its own extension-update or sync requests for permissions/browser services. Account data stays outside browser sync.

Read the [threat model and limitations](docs/security.md) before using high-value credentials. This preview has **not** undergone a third-party security audit. Do not describe it as “audited,” “unhackable,” or formally “certified.” MIT licensing doesn't certify store compliance; Chrome Web Store and Firefox Add-ons review are separate publisher processes.

## Development with Bun

Prerequisites: [Bun](https://bun.sh/) and Node-compatible browser automation dependencies installed by Bun. Chrome integration tooling uses Playwright; supported browsers may be supplied with environment variables.

```sh
bun install --frozen-lockfile
bun run build          # bundles src → dist/chrome + dist/firefox
bun run test           # RFC and core security/format unit suite
bun run lint:firefox   # Firefox web-ext validation
bun run package        # archives built extensions (when packaging script is available in the release revision)
bun run test:chrome    # real-browser fixture; see testing notes
bun run test:firefox   # Firefox fixture; see testing notes
```

Build with Bun's native bundler; `.jsx` UI, minified JS, CSS and local static fonts are emitted. `node_modules`, build outputs, local runtime binaries, temporary profiles, failed-test artifacts, keys and environment files are ignored.

### Release gates before production

- Finish and file real-browser automation reports for both Chrome and Firefox, including setup, approval, multi-account choice, split inputs, expired-code replacement, lock/unlock and restore into a new vault.
- Resolve UI screenshot capture and include reviewed real screenshots; test Firefox for Android and different locales/keyboards.
- Verify actual optional-permission prompts from a user gesture in the local options page; automated grants cannot substitute for this.
- Independent security review, extension-store policy review, signed Chrome/Firefox packages, reproducible builds and source archive submission where required.
- Fix or explicitly document any unsupported DOM patterns and browser/API differences found by those tests. Do not treat the preview as production-ready merely because the domain lints or unit tests pass.

See [docs/testing.md](docs/testing.md) for verified checks and recorded gaps; [CHANGELOG.md](CHANGELOG.md) for the release scope and [LICENSE](LICENSE) for the MIT terms. Third-party licenses are provided in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

---

<div align="center"><sub>Built with care by <strong>NexoraTech Solutions</strong>. Add-on ID: <code>totply@nexoratech.solutions</code>.<br>No cloud vault. No telemetry. Just the next code, when you ask for it.</sub></div>
