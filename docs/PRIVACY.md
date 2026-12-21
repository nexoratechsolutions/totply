# TOTPly Privacy Policy

Last updated: 21 December 2026. Public page: <https://nexoratechsolutions.github.io/totply/privacy.html> (rendered from `site/privacy.html`; keep both in sync).

TOTPly is a local-first browser extension for Chrome and Firefox from NexoraTech Solutions. This policy describes what the extension does and the limited data it handles. TOTPly has no accounts, no server backend for vault contents and no analytics.

## What TOTPly accesses

- **Local vault data you enter:** encrypted TOTP secrets, service names, usernames, notes, website links, custom icons and pending setup drafts.
- **Setup and verification pages - only when you enable Detection & autofill:** visible page structure, labels, setup QR images and verification field metadata on eligible HTTPS pages and loopback HTTP development apps. Page content is processed locally for matching and is not sent to NexoraTech.
- **Optional all-sites access:** requested only when you turn on detection in Settings. It lets the extension recognize setup and verification fields on sites you choose to use with TOTPly. Disabling detection relinquishes the permission.

## What TOTPly stores

- **Encrypted vault in IndexedDB:** AES-256-GCM ciphertext with salt, nonce and KDF metadata. The master password or PIN is never stored as plaintext in persistent storage.
- **Ephemeral session storage:** while unlocked, a derived key and session metadata live in browser-managed session storage so the vault can survive background suspension. This is not written to IndexedDB or local storage and clears on lock/browser restart.
- **Local settings:** auto-lock duration, detection/autofill preferences, trusted domains, notification preference and theme.

## What TOTPly never does

- No cloud vault, user accounts or email collection.
- No analytics, telemetry, crash-report SDKs, advertising or fingerprinting.
- No transmission of setup secrets, TOTP codes, notes, browsing history, vault data or exported backups to NexoraTech or third parties.
- No remote fonts, CDNs, remote page scripts or remote code in the extension bundles.
- No automatic form submission or synthetic clicks on a website’s Verify/Submit controls.

## Permissions (least privilege)

| Permission | Required? | Why |
| --- | --- | --- |
| `storage` | yes | Encrypted vault, settings and ephemeral session state. |
| `alarms` | yes | Checks inactivity lock deadlines. |
| `notifications` | yes | Local notices such as locked, unlocked, setup detected or code filled. |
| `scripting` | yes | Registers and runs the user-enabled content script for detection and autofill. |
| `https://*/*`, `http://*/*` | **optional** | Requested only when you enable Detection & autofill in Settings. Needed to recognize setup/verification pages. Only HTTPS and loopback HTTP pages are activated. |

## Encrypted backups and clipboard

Backup export is started explicitly by you and uses a separate password. The encrypted file is generated locally and downloaded to your device; NexoraTech never receives it. Restoring verifies the backup password before changing your current vault. Copying a code uses your browser clipboard; other applications you allow may be able to read the clipboard.

## Website and third parties

The public TOTPly site is static GitHub Pages content hosted by GitHub. Visiting GitHub or other linked sites is subject to their own terms and privacy policies. TOTPly does not embed analytics or third-party tracking on this site. The browser itself may make its own extension-update or sync requests for browser services, outside TOTPly’s control.

## Data retention and deletion

Encrypted accounts and settings remain on your device until you delete them or remove the extension’s data. Pending setup drafts expire from detection after ten minutes. Unlocked session state expires at your configured idle timeout or browser restart. Deleting extension data cannot erase old exported backup files, screenshots or copies stored elsewhere.

## Security and your responsibilities

TOTPly encrypts persistent vault data with AES-256-GCM using a password-derived key and PBKDF2-HMAC-SHA-256. No security is absolute: anyone with control of your unlocked browser profile may access displayed codes, and losing your passcode can permanently prevent access. This 0.2.0 preview has not completed an independent security audit or store signing. See [security.md](security.md).

## Contact

Privacy questions: use the [TOTPly issue tracker](https://github.com/nexoratechsolutions/totply/issues). Never post real setup secrets, generated codes, exported backups or your master passcode. For suspected vulnerabilities, use a private repository security advisory when available. There is no server to contact your data to: by design.
