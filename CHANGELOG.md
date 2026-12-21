# Changelog

All notable changes to TOTPly are documented here. The project follows [Semantic Versioning](https://semver.org/). Production-store signing and full cross-browser test parity are still release gates.

## Unreleased

### Fixed

- Firefox toolbar popups report `sender.frameId` as null; the extension-page sender check now accepts null/0 and rejects web pages, iframes and other extensions. This fixes "TOTPly could not complete that request" during first-time vault creation.
- Theme defaults to `system` and follows the browser/OS color scheme live.
- PIN first-run setup no longer requires a hidden confirmation field.
- Content messages shared with UI message names are routed to the content handler again.

### Changed

- Removed operating-system notifications and the `notifications` permission. Detection now shows a small in-page TOTPly pill; clicking it opens the local prompt. Trusted automatic fill still runs without a prompt.
- The Add account dialog prefills the Website field from the active tab URL.
- Errors are written silently to a local `logs.txt`-style record (stack trace, context, browser/extension version) only when an error occurs, truncated oldest-first, with URL query strings stripped. Options offers Download logs.txt only when errors exist.
- Removed the unused extension iframe QR decoder; jsQR in the isolated content script handles local QR decoding.
- Added `docs/COMPLIANCE.md` covering Chrome MV3, Firefox AMO, RFC 6238/4226/4648 and security review notes.

## [0.2.0] - 2026-12-21

### Fixed

- Extension UI pages opened in tabs (options and the review popup) now pass sender validation; background code generation messages from UI pages are routed correctly.
- New vaults initialize `pendingDrafts`; review/draft lookup and saving new accounts now persist the account secret correctly.
- Content scripts check website permission through the background (the permissions API is unavailable in content scripts) and stay active while the vault is locked so the in-page unlock gate appears.
- In-page unlock requests route through the background and respect the shared failed-attempt guard.
- Overlay callbacks (`onReview`, `onOpen`, `onFill`, `onTouch`) are wired, render scope errors are fixed, account selection re-renders after clearing its busy state, and expiry refresh reads the response payload correctly instead of writing `"undefined"`.
- Loopback sites bind to `localhost:port` so separate local apps stay isolated; duplicate setup detection matches secret and issuer; account PIN fields are excluded from autofill heuristics.
- Popup unlock defaults to the vault's lock type, error messages are preserved during locked refreshes, and the change-passcode panel no longer opens unexpectedly after onboarding.
- Password and search fields expose clean accessible labels; review dialog state is initialized.

### Added

- Working Node-compatible Chromium browser suite using a runtime fixture, including onboarding, account CRUD, lock/PIN flows, detection, review, duplicate detection, multi-account selection, trusted autofill, split-entry safety, expiry refresh, backup and icon handling. Local run: 18/18 passing.
- Working Firefox Selenium + geckodriver smoke suite covering encrypted onboarding, manual account codes, lock/PIN change, setup detection/review, verification approval without submission, safe-field exclusions, split fill protection and encrypted backup checks. Local run: 7/7 passing on Firefox 162.0.1.
- Additional unit assertions for loopback host/port binding and initial vault pending drafts.

### Changed

- Real-browser test tooling now runs on Node without Bun-only spawn APIs, resolves browsers cross-platform, and documents its test-only permission/shadow-root adaptations.

### Documentation and website
- Updated the extension and public-site icons to a clearer shield-and-key mark, rendered from a single vector master at `assets/branding/icon.svg`.

- Rewrote the README for end users with clearer install, usage, privacy, safety and limitation guidance.
- Refreshed the install, security, testing and development documentation for the 0.2.0 preview.
- Added a public GitHub Pages site under `site/` (`index.html`, `privacy.html`, shared `style.css` and local icon assets) with downloadable Chrome/Firefox release zips and copyable install commands, hosted at `https://nexoratechsolutions.github.io/totply/`.
- Added `.github/workflows/pages.yml` to publish the `site/` subtree to the `gh-pages` branch.
- Added `.github/workflows/release.yml` to build, verify, package and publish Chrome/Firefox release zips with changelog notes, checksums and GitHub Releases.
- Added `scripts/package.mjs` and `docs/PRIVACY.md` as the repository privacy source of truth.
- Updated in-extension privacy links to the NexoraTech Solutions hosted policy.

## [0.1.0] - 2026-12-21

### Added

- Shared React interface and WebExtensions architecture with independent Chrome Manifest V3 and Firefox Manifest V3 builds. The Firefox add-on ID is `totply@nexoratech.solutions`.
- Local encrypted vault using AES-256-GCM with authenticated metadata and PBKDF2-HMAC-SHA-256 (600,000 iterations for new vaults). Accounts, notes, website links, pending setup secrets and custom icons are encrypted together in IndexedDB.
- Master password or numeric PIN setup, trusted-PIN warning, re-encryption on passcode changes, automatic inactivity locking from 30 seconds to seven days, manual lock, and passcode changes.
- RFC 6238 TOTP generation with SHA-1, SHA-256 and SHA-512, six/eight digits, configurable periods, live countdowns and copy-to-clipboard.
- Account management: manual Base32 entry, service and username labels, search, filters, favorites, sorting, pagination, website association, notes, custom local icon encoding, edit and deletion.
- Optional page detection using runtime-registered content scripts after explicit user approval. Matches authenticator setup QR images, revealable setup-key fields and common single or split verification fields without adding static host permissions.
- Explicit setup review flow: inspect the detected service, username and setup details; edit before saving; dismiss without saving; detect duplicates; discard expired drafts.
- Exportable enrollment QR for detected accounts from their review dialog, round-trip verified before download, and manual setup-key display.
- Verification matching by registrable domain and linked account. Prompts show the username or label; multiple matching accounts require selection on sites without trusted auto-fill.
- User-controlled autofill: ask, automatic for explicitly trusted sites, or off. One-click popup fill, a keyboard fill command, single-field and six-box code entry using native setters plus input/change events. Never invokes form submission or confirmation controls.
- Expiry-aware refresh only for the exact code TOTPly wrote to the current field; human edits and route changes stop replacement. Capabilities are background-owned, session-only, bound to the current document and site, and expire after five minutes.
- Password-protected encrypted JSON backups with fresh salts and nonces. Backup preview/confirmation, merge by default, duplicate skipping, tamper/wrong-password rejection and empty-vault restore. No plaintext export.
- Settings for automatic locking, passcode changes, detection, autofill behavior, trusted sites, theme and fill timing. Optional host access is relinquished when monitoring is switched off.
- Local offline fonts and original TOTPly icons, responsive light/dark styling, onboarding, persistent in-popup prompts and accessible labels/focus handling.
- Bun build, checksum/package scripts, RFC unit tests, SQLite-free real-browser fixture and Firefox extension validation tooling.
- MIT license, third-party notices, privacy policy and GitHub Pages site.

### Known limitations

- This preview is not a browser-store release. Store signing and the full cross-browser and security sign-off must be completed before representing it as production-ready. See the test notes for the actual validation status.
- Offline vault encryption protects against disclosure of persistent extension storage. It cannot protect against malicious code executing in the same browser profile while the vault is unlocked or against a weak PIN under a targeted offline guess.
- Detection and autofill use conservative heuristics and cover common patterns, not every custom or shadow-DOM login widget.
- QR camera scanning is intentionally deferred; local QR screenshot upload, on-page QR images and manual keys are available in this preview.
- Lost passcodes cannot be recovered. Backups require their separate password. Deleting local extension data does not erase old exported files or browser backups.
