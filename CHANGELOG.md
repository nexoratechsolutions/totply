# Changelog

All notable changes to TOTPly are documented here. The project follows [Semantic Versioning](https://semver.org/). This is the first public preview; production-store signing and a full cross-browser test matrix are still release gates.

## [0.1.0] — 2026-12-21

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
- Settings for automatic locking, passcode changes, detection, autofill behavior, trusted sites, notifications, theme and fill timing. Optional host access is relinquished when monitoring is switched off.
- Local offline fonts and original TOTPly icons, responsive light/dark styling, onboarding, persistent in-popup prompts and accessible labels/focus handling.
- Bun build, checksum/package scripts, RFC unit tests, SQLite-free real-browser fixture and Firefox extension validation tooling.
- MIT license, third-party notices, privacy policy and GitHub Pages site.

### Known limitations

- This preview is not a browser-store release. Store signing and the full cross-browser and security sign-off must be completed before representing it as production-ready. See the test notes for the actual validation status.
- Offline vault encryption protects against disclosure of persistent extension storage. It cannot protect against malicious code executing in the same browser profile while the vault is unlocked or against a weak PIN under a targeted offline guess.
- Detection and autofill use conservative heuristics and cover common patterns, not every custom or shadow-DOM login widget.
- QR camera scanning is intentionally deferred; local QR screenshot upload, on-page QR images and manual keys are available in this preview.
- Lost passcodes cannot be recovered. Backups require their separate password. Deleting local extension data does not erase old exported files or browser backups.
