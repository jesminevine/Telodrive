# TeloDrive

Open-source, unlimited cloud storage powered by your own **Telegram** account — with a Google Drive–style interface across **Web / PWA**, **Windows**, and **Android**.

<p>
  <a href="https://www.producthunt.com/products/telodrive/reviews/new?utm_source=badge-product_review&utm_medium=badge&utm_source=badge-telodrive" target="_blank"><img src="https://api.producthunt.com/widgets/embed-image/v1/product_review.svg?product_id=1449091&theme=light" alt="TeloDrive - Store&#0032;and&#0032;share&#0032;files&#0032;online | Product Hunt" style="width: 250px; height: 54px;" width="250" height="54" /></a>
</p>

- **Live Web App:** https://telodrive.vercel.app
- **Downloads (Windows `.exe` & Android `.apk`):** [GitHub Releases (Latest)](https://github.com/jesminevine/Telodrive/releases/latest)
- **Source Code:** https://github.com/jesminevine/Telodrive

---

## Features

- **Unlimited Cloud Storage:** Uses a private Telegram channel inside your own account as your storage vault.
- **Direct High-Speed Uploads:** Uploads straight from your browser, Windows PC, or Android device to Telegram over multi-socket parallel connections (8 parallel sockets) — bypassing slow server relays and bandwidth caps.
- **Configurable Large-File Chunking:** Choose **50 MB**, **128 MB (default)**, **250 MB**, or **330 MB** chunk sizes for large videos and archives.
- **Inline Media Viewers:** Built-in video streaming, audio player, and a Google Drive–style photo viewer with zoom, print, fullscreen, and prev/next navigation.
- **File Sharing:** Share links with either **Anyone with the link** or **Restricted** access for invited Telegram accounts.
- **Auto Channel Identity & Recovery:** Stores a `telodrive-manifest.json` file in your private channel so your drive is recognized and reused cleanly across logins and devices.
- **Cross-Platform Apps:**
  - **Web / PWA** with offline IndexedDB caching
  - **Windows Desktop App (`.exe`)** with File Explorer virtual drive mounting (custom drive letter via `rclone` + WinFsp or WebDAV), silent system-tray auto-start, and in-app updates
  - **Android App (`.apk`)** with full mobile UI, PIN lock, and in-app updates

## Security & Privacy

- **Your files stay in your own Telegram account.** Every account signs in with real Telegram QR code or phone verification (with full 2FA cloud password support).
- **Direct device login:** Telegram login runs directly from your browser/device over WSS, so Telegram displays **your real location** and the right device label (`TeloDrive Web`, `TeloDrive Android`, or `TeloDrive Windows`) instead of a remote server.
- **Auto-terminate on logout:** Logging out automatically terminates that session in Telegram (`Settings → Devices`).
- **Hardened credentials:** Passwords are protected with salted `scrypt` hashes — never stored in plain text.
- **Full account reset:** Wipe your account, sessions, and local cache anytime from **Settings → Security**.
- **100% Open Source:** Anyone can inspect the code, audit session handling, contribute, or self-host.

---

## Run Locally / Self-Host

### Prerequisites
- Node.js 18+
- Telegram API credentials (`TELEGRAM_API_ID` & `TELEGRAM_API_HASH`) from https://my.telegram.org

### Setup
```bash
npm install --legacy-peer-deps
```

Create a `.env` file (see `.env.example`):
```env
TELEGRAM_API_ID=your_api_id
TELEGRAM_API_HASH=your_api_hash
```

### Development
```bash
npm run dev
```
This builds the browser GramJS uploader (`public/gramjs-uploader.js`) and starts the local Express + Vite server at `http://localhost:3000`.

### Production Build
```bash
npm run build        # Builds public/gramjs-uploader.js and dist/
npm run lint         # TypeScript check (tsc --noEmit)
```

### Desktop & Mobile Builds
- **Windows Installer (`.exe`):**
  ```bash
  npm run build:win
  ```
- **Android APK (`.apk`):**
  ```bash
  npm run build
  npx cap sync android
  cd android && ./gradlew assembleDebug
  ```

---

## Contributing

Issues, bug reports, and pull requests are welcome at https://github.com/jesminevine/Telodrive.
