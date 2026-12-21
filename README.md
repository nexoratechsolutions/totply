<div align="center">

<img src="src/icons/512.png" width="112" alt="TOTPly icon: an emerald shield with a gold key">

# TOTPly

**Your smart TOTP authenticator.**

Keep your two-factor codes encrypted on your own device. Let TOTPly recognize account setups and fill verification codes only when you approve - no cloud, no account, no telemetry.

[![Version](https://img.shields.io/badge/version-0.3.0_preview-245546)](CHANGELOG.md)
[![Website](https://img.shields.io/badge/website-live-245546)](https://nexoratechsolutions.github.io/totply/)
[![Privacy](https://img.shields.io/badge/privacy-local_by_design-d3a363)](https://nexoratechsolutions.github.io/totply/privacy.html)
[![Chrome](https://img.shields.io/badge/Chrome-116%2B-245546)](docs/install.md)
[![Firefox](https://img.shields.io/badge/Firefox-Desktop-245546)](docs/install.md)
[![License](https://img.shields.io/badge/license-MIT-245546)](LICENSE)

[Website](https://nexoratechsolutions.github.io/totply/) · [Privacy policy](https://nexoratechsolutions.github.io/totply/privacy.html) · [Install guide](docs/install.md) · [Security](docs/security.md) · [Changelog](CHANGELOG.md)

</div>

> **0.3.0 public preview - use with care.** TOTPly is not yet listed in the Chrome Web Store or Firefox Add-ons, and its packages are unsigned local developer builds. Keep a second recovery path for critical accounts. See [Release validation](docs/testing.md) for what has been tested.

TOTPly is a local-first two-factor authenticator for **Chrome/Chromium** and **Firefox Desktop**. It stores your TOTP accounts in an encrypted browser vault, generates codes on your device, detects authenticator enrollment pages and verification forms when you enable site access, and asks for your approval before saving or filling anything. **TOTPly never presses Verify, Enter or submits your login form.**

## Why TOTPly?

- **Private by design.** Your setup keys, labels, usernames, notes and website links are encrypted with AES-256-GCM before they reach browser storage. There is no cloud vault, no account sign-up, no analytics and no upload endpoint.
- **Approval-first autofill.** See which service and username matched the site, choose an account when several match, and press Fill yourself. TOTPly writes the code into the page field without submitting the form.
- **Setup detection that asks first.** When you open an authenticator setup page, TOTPly can recognize its QR image or setup key, show you the service and account, and open a review view. Nothing is saved until you approve it.
- **Codes stay current safely.** Expired codes refresh only when the field still contains the exact code TOTPly wrote. If you edit the field, TOTPly stops touching it.
- **Encrypted backups.** Export your accounts in a password-protected encrypted file and restore them later into a fresh vault.
- **Cross-browser, local assets.** The same extension works in Chrome/Chromium 116+ and Firefox Desktop. Fonts, icons and styles are packaged locally - no remote CDNs or scripts.

## How it works

1. **Add an account.** Type a Base32 setup key, upload a QR screenshot, or detect a setup page you open.
2. **Review before saving.** Check the service, username and website. Nothing is saved until you choose to save it.
3. **Approve a fill.** On a verification page, TOTPly shows the matching account. Press **Fill** when you are ready, then finish signing in yourself.

## Privacy and permissions

- **Local vault.** Passcodes and plaintext accounts are never written to persistent extension storage. Your unlocked key lives only in browser memory/session storage until TOTPly locks or the browser restarts.
- **Optional website access.** Installation asks only for local storage, lock alarms and scripting. Broad website access is optional and requested only when you turn on **Detection & autofill** in settings. Disabling it removes the permission.
- **No telemetry.** The extension contains no analytics, advertising SDKs, remote fonts, update pings or upload code.
- **Read the full policy:** [TOTPly Privacy Policy](https://nexoratechsolutions.github.io/totply/privacy.html) - also available as [docs/PRIVACY.md](docs/PRIVACY.md) and rendered from [site/privacy.html](site/privacy.html).

## Install TOTPly 0.3.0 (preview)

The preview is built from source and loaded as a developer extension. You will need [Bun](https://bun.sh/) and [Git](https://git-scm.com/).

```sh
git clone https://github.com/nexoratechsolutions/totply.git
cd totply
bun install --frozen-lockfile
bun run build
```

### Chrome / Chromium 116+

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select the generated `dist/chrome` folder.
4. Open TOTPly from the toolbar, create your vault, and add your first account.

### Firefox Desktop

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on** and select `dist/firefox/manifest.json`.
3. Temporary add-ons disappear when Firefox closes. A normal permanent install requires a build signed by Mozilla Add-ons; the extension ID is `totply@nexoratech.solutions`.

More detailed steps and first-run tips are in the [install guide](docs/install.md). The public project page is at **https://nexoratechsolutions.github.io/totply/**.

## Using TOTPly

- **Create a vault.** Choose a long unique master password (recommended), or set up a numeric PIN. A forgotten passcode cannot be recovered by anyone - store it safely.
- **Add accounts.** Use the popup’s **Add authenticator** button for a manual setup key or a QR screenshot upload, or enable **Settings → Detection & autofill** and open an enrollment page.
- **Choose an account on login pages.** If multiple saved accounts match the website, pick the right username in the TOTPly prompt before filling.
- **Autofill modes.** Choose **Ask me every time**, **Automatic on trusted sites** (only for domains you explicitly list, with exactly one matching account), or **Do not fill**.
- **Back up safely.** In **Settings → Encrypted backup**, choose a separate backup password and store the downloaded file somewhere safe. You need an unlocked vault to restore.
- **Lock when you leave.** Use the popup lock button or `Alt+Shift+L`. Auto-lock can be set from 30 seconds up to seven days.

## Screenshots

<p align="center">
  <img src="docs/screenshots/popup-codes.png" alt="TOTPly popup with a live 6-digit code, copy button and countdown" width="280">
  <img src="docs/screenshots/add-account.png" alt="Add authenticator dialog with service, username, setup secret and website fields" width="280">
  <img src="docs/screenshots/review-save.png" alt="Review dialog for a detected authenticator setup before saving" width="440">
</p>
<p align="center">
  <img src="docs/screenshots/options-overview.png" alt="Settings overview with saved authenticators, auto-lock and site detection status" width="420">
  <img src="docs/screenshots/options-detection.png" alt="Detection and autofill settings" width="420">
</p>
<p align="center"><sub>UI shown with demo data. The on-page pill and prompts appear inside websites; nothing is submitted for you.</sub></p>

## Good to know

- **Lost passcodes cannot be reset.** TOTPly is local-only and has no recovery server. Keep encrypted backups and a second authenticator for critical accounts.
- **A PIN is weaker than a passphrase.** A 6–12 digit PIN is convenient against casual access but has low entropy. Use a long unique master password if you can.
- **Detection is helpful, not universal.** TOTPly handles common setup QR images, manual setup keys and verification fields. Custom widgets, shadow-DOM login forms, cross-origin login iframes, passkeys and push approvals are outside its scope.
- **Never submits for you.** TOTPly does not click Verify or press Enter. Some websites may react to the filled value in their own way; always review the page before continuing.
- **Preview status.** Version 0.3.0 has not been independently security audited, is not store-signed, and has not completed Firefox for Android or full cross-browser parity testing. See [Security model](docs/security.md) and [Testing and release validation](docs/testing.md).

## Project links

- **Website:** https://nexoratechsolutions.github.io/totply/ (source in [site/](site/))
- **Privacy policy:** https://nexoratechsolutions.github.io/totply/privacy.html
- **Install guide:** [docs/install.md](docs/install.md)
- **Security model and limitations:** [docs/security.md](docs/security.md)
- **Compliance review (Chrome MV3, Firefox AMO, TOTP RFCs):** [docs/COMPLIANCE.md](docs/COMPLIANCE.md)
- **Testing and release validation:** [docs/testing.md](docs/testing.md)
- **Development, architecture and build notes:** [docs/development.md](docs/development.md)
- **Changelog:** [CHANGELOG.md](CHANGELOG.md)
- **License:** [MIT](LICENSE) · third-party notices in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)
- **Issues / private security reports:** https://github.com/nexoratechsolutions/totply/issues

Please never post real setup secrets, generated codes, exported backups or your master passcode in an issue.

---

<div align="center"><sub>Built locally with care by <strong>NexoraTech Solutions</strong>. Add-on ID: <code>totply@nexoratech.solutions</code>.<br>No cloud vault. No telemetry. Just the next code, when you ask for it.</sub></div>
