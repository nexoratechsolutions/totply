# Install TOTPly 0.1.0 (preview)

These are developer builds, not a published Chrome Web Store or AMO listing. Use synthetic accounts during evaluation.

1. Install Bun and run `bun install --frozen-lockfile`, followed by `bun run build`, in the project directory.
2. **Chrome/Chromium 116+:** open `chrome://extensions`, enable Developer mode, choose Load unpacked, and select the generated `dist/chrome` folder. **Firefox Desktop:** open `about:debugging#/runtime/this-firefox`, select Load Temporary Add-on, and choose `dist/firefox/manifest.json`. Temporary Firefox add-ons disappear when the browser closes. Regular Firefox installation requires Mozilla signing; the extension ID is `totply@nexoratech.solutions`.
3. Open TOTPly, create a vault with a long unique passcode (or use the guided numeric PIN option), and store the passcode separately.
4. Add an account from a setup key. Or open Settings → Detection & autofill, enable detection and allow the optional website access in the browser prompt. Then open a supported enrollment or login test page.
5. Review a detected setup before pressing Save. On verification, choose the correct saved username and approve Fill. Nothing is submitted by TOTPly.
6. For an encrypted backup, choose a separate backup password and store the downloaded file safely. Restore requires an unlocked destination vault. This preview has no emergency web recovery portal.

The generated `dist` folders, tools and test artifacts are intentionally ignored by Git. To remove extension data, delete the account/vault data in the browser's extension storage and remove the extension; this cannot erase old backups or independently recover accounts. A full “erase everything” UI flow is not verified in this preview.
