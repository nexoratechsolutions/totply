# Install TOTPly 0.2.0 (preview)

TOTPly 0.2.0 is a public preview distributed as **unsigned developer builds**. It is not yet available in the Chrome Web Store or Firefox Add-ons. You can download the latest release zips from [GitHub Releases](https://github.com/nexoratechsolutions/totply/releases) or build from source below. The public page is at https://nexoratechsolutions.github.io/totply/.

## Build from source

You need [Bun](https://bun.sh/) and [Git](https://git-scm.com/).

```sh
git clone https://github.com/nexoratechsolutions/totply.git
cd totply
bun install --frozen-lockfile
bun run build
```

This creates `dist/chrome` and `dist/firefox`. Build output is local and not stored in Git.

## Chrome / Chromium 116+

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked**.
4. Select the absolute path to the generated `dist/chrome` folder.
5. Open TOTPly from the toolbar.

## Firefox Desktop

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on**.
3. Select `dist/firefox/manifest.json`.
4. Temporary add-ons disappear when Firefox closes. A permanent Firefox install needs a build signed by Mozilla Add-ons. The fixed add-on ID is `totply@nexoratech.solutions`.

Firefox for Android is claimed in the manifest for future signed builds, but mobile behavior has not been verified in this preview.

## First run

1. Open TOTPly and create your vault with a long, unique master password - or choose **Set up a PIN** if you prefer a numeric PIN. Read the PIN warning first: a long passphrase is stronger.
2. Store your passcode in a password manager. TOTPly cannot recover a forgotten passcode.
3. Add your first account with **Add authenticator**: enter a Base32 setup key, upload a QR screenshot, or enable setup detection and open an enrollment page.

## Turn on setup detection and autofill

1. Open **Settings → Detection & autofill**.
2. Switch on **Detect authenticator setups and verification fields**.
3. Approve the browser’s optional website-access prompt. Detection stays off if you do not approve it.
4. Choose how filling works:
   - **Ask me every time** - recommended.
   - **Automatic on trusted sites** - only domains you explicitly add, with exactly one matching account.
   - **Do not fill** - keep setup detection but never fill codes.
5. Open a supported login verification page and approve **Fill** when you are ready. TOTPly never submits the form for you.

## Back up your accounts

Open **Settings → Encrypted backup**, choose a separate backup password, and save the downloaded encrypted file somewhere safe. Restoring requires an unlocked destination vault. There is no web recovery portal.

## Update or remove

- Update by pulling the latest source, rebuilding with `bun run build`, and reloading the extension in your browser.
- Remove the extension from your browser’s extension page to delete its local data. This cannot erase old exported backup files, screenshots or independently stored accounts.
