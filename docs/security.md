# Security model and preview limitations

TOTPly is a local-first encrypted authenticator, not a claim of formal certification. The 0.3.0 preview has local Chrome end-to-end and Firefox smoke test passes recorded in [testing.md](testing.md), but it has not had an independent security audit, store signing, or full cross-browser/mobile parity testing.

## Protection goals

- Persistent account data is encrypted with AES-256-GCM and authenticated metadata under a key derived from the master password or trusted PIN with PBKDF2-HMAC-SHA-256. New vaults use 600,000 iterations and a random 256-bit salt. Updates use new 96-bit nonces. The ciphertext lives in extension IndexedDB.
- The passcode, original PIN and plaintext accounts are not written to persistent extension storage. A derived key is kept in background memory and browser session storage while unlocked. Background workers can suspend; this session retains the key until lock or browser restart. UI pages request codes from the background; the vault key does not enter the website content script.
- Backups are always AES-256-GCM encrypted with a separate password-derived key, fresh salt and nonce, and authenticated metadata. Restoring verifies authentication before changing the vault. Export and import do not write a plaintext intermediate file.
- The runtime bundles have no telemetry, external UI assets or upload endpoint. Browser session tools and backups stay on the device. The browser itself may contact its vendor for updates or profile sync.
- Untrusted issuer names are rendered as component text or escaped text in a closed shadow root. Custom icons are locally decoded and re-encoded, not stored as active markup; only raster image signatures are accepted. Website QR decoding is fully local: jsQR runs inside the isolated content script, and the native BarcodeDetector iframe path was removed.

## Boundaries

- Offline guessing remains possible against a stolen encrypted vault. A six-digit PIN is low entropy; it is only appropriate when the operating-system account and browser profile are already protected. A long unique master password is stronger. TOTPly cannot erase copies from backups, swap, RAM or browser crash recovery.
- Compromised browser profiles, malicious extensions with sufficient privilege, host malware or a compromised OS are outside the protection boundary. JavaScript cannot guarantee immediate zeroization or perfect memory isolation. Locking removes active key references and clears live session material; it does not revoke a previously stolen key.
- Domains use a public suffix list and equality of canonical registrable domains. Look-alike suffixes are not substrings or boundary matches. Loopback development sites include their port so separate local apps remain isolated. Account username is a disambiguator, not an authenticator of the website’s identity. Phishing sites that genuinely control a domain can present misleading branding.
- Detection is heuristic and limited to top-level HTTPS pages and explicitly eligible loopback HTTP origins. Shadow-DOM login widgets, unspecified custom inputs, cross-origin embedded login frames, native apps, passkeys and push approvals are outside the implemented scope. A wrong or missed heuristic must not be mistaken for security verification. Review setup identity and code type before saving or filling.
- Pages control their own DOM. A malicious page could imitate a verification field or read a code TOTPly fills into it. Only fill on sites you trust and only when you initiated the sign-in. Automatic trusted-site filling has this inherent risk; it is opt-in per root domain and requires an unlocked vault and one matching account.
- TOTPly never automatically submits a form. A page’s own reactive framework may react to input/change events and continue its flow; this has not been exhaustively tested across all sites. Do not treat non-submission as proof against a hostile page.
- Alarm-driven idle locking can be delayed by browser suspension or system sleep. Short lock windows are not guaranteed to the millisecond. Closing the popup or navigating away is inactivity; closing it is not automatically a manual lock. Use the lock button/shortcut before leaving a shared computer.
- TOTP alone is not phishing-resistant. TOTPly does not encrypt network traffic, protect the website, recover forgotten master passcodes, fix a weak site, or replace a second authenticator for critical accounts.

## Data handling and extension permissions

Required installation permissions: `storage` for local encrypted state and settings; `alarms` for lock checks; `scripting` for user-enabled runtime detection. `https://*/*` and `http://*/*` are optional host permissions, requested only in the settings gesture. Enabling registers a non-persistent top-level content script for those patterns. Disabling attempts to unregister it and relinquishes the optional origin grant. Revoking permissions should disable detection and autofill. Browser-internal pages are not scripted. TOTPly does not create operating-system notifications; detection appears as a small in-page pill and an interactive prompt inside the page.

The background authenticates messages by extension ID and extension-origin sender. Capabilities are unguessable random identifiers, held only by the background, scoped to tab/document/origin/port/route/account and with bounded lifetime. Content scripts never receive the vault material. Current generated codes are short lived and may be refreshed only for an approved bound offer. Account deletion changes the ciphertext, not physical flash cells or previously exported backups.

## Reporting and release gates

Do not include real setup secrets, generated codes, exported backups or your master passcode in an issue. Report suspected security defects privately through the repository’s security advisory channel when it is enabled. Before production distribution: complete the browser tests, fix any findings, review permissions and privacy disclosures, sign packages through the official publisher accounts, and obtain independent review.
