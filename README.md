# Haven — private, offline budgeting

Haven is a personal finance app that runs entirely in your browser and installs
like a real app on both iPhone and Android. There's no account, no server, no
subscription, and no company reading your transactions — everything is
encrypted and stored only on your device.

## Deploy it (free, ~5 minutes)

Haven needs to be served over `https://` for the "install as app" and offline
features to work on a phone, so a plain double-clicked file won't cut it.
GitHub Pages is a free way to get a real https link.

1. Go to [github.com](https://github.com) and sign in (or create a free account).
2. Click the **+** in the top right → **New repository**. Name it `haven`
   (or anything you like), keep it **Public**, and click **Create repository**.
3. On the new repo's page, click **Add file → Upload files**, then drag in
   every file and folder from this `haven` folder (`index.html`, `style.css`,
   `manifest.json`, `sw.js`, the `js` folder, and the `icons` folder — keep the
   folder structure intact). Click **Commit changes**.
4. Go to the repo's **Settings** tab → **Pages** (left sidebar) → under
   **Build and deployment**, set **Source** to **Deploy from a branch**,
   branch **main**, folder **/ (root)** → **Save**.
5. Wait about a minute, then refresh that Pages settings page — it will show
   your live URL, something like `https://yourname.github.io/haven/`.

## Install it on your phone

**iPhone / iPad:** open the link above in **Safari** → tap the Share icon →
**Add to Home Screen** → **Add**. Haven now opens full-screen like any other
app and works with the phone in airplane mode.

**Android:** open the link above in **Chrome** → tap the **⋮** menu →
**Install app** (or **Add to Home screen**) → confirm.

Do this on both phones you use — each install is independent, so see
"Moving data between devices" below to keep them in sync.

## Your first few minutes in the app

1. Create a passphrase. This encrypts everything — there is no "forgot
   passphrase" recovery, so pick something you'll remember or write it down
   somewhere safe.
2. Add your accounts (checking, savings, credit cards, loans, and anything
   else you want reflected in your net worth — even a house or car).
3. Add transactions by hand, or tap **Import CSV / bank export** on the
   Activity tab and paste in a CSV exported from your bank's website.
4. Set monthly budgets per category from the Budgets tab.
5. Check the Reports tab for spending breakdowns, income vs. expenses, and
   your net worth trend over time — and a Subscriptions section that
   automatically spots recurring charges once you have a couple months of data.

## Moving data between devices / backing up

**Sync via QR code (fastest):** Settings → **Show sync code** on the device
that already has your data, then Settings → **Scan sync code** on the other
device and point its camera at the screen. Haven cycles through one or more
QR codes carrying your data — still fully encrypted, still nothing sent to
any server — and the receiving device reassembles them and clones the vault
over, passphrase included. This is a one-time "pair this device" action, not
a background sync: run it again any time you want to push a fresh copy to
another device. It works great for a typical vault; if you have a long
transaction history, it may take a couple of minutes (Haven will tell you if
your vault is large) — the backup file below is faster for those.

**Backup file:** Settings → **Export encrypted backup** downloads a `.json`
file that is already encrypted with your passphrase — it's safe to AirDrop,
email to yourself, or drop in iCloud Drive/Google Drive. On the other device,
open Haven and use Settings → **Restore from backup** (from the lock screen's
"forgot passphrase" flow, or directly once unlocked) to load it in.

Either way, there's no *automatic* background cloud sync by design — that's
the trade-off for nothing ever touching a server. Both methods are things you
choose to do, not something running in the background.

## Why this is different from Monarch, YNAB, etc.

- **Nothing leaves your device.** No bank-linking service, no cloud database,
  no company that could be breached or that could raise prices on you.
- **Works with zero signal.** It's a real offline-first app, not a cloud app
  with a cache — the whole thing keeps working in airplane mode.
- **Free, forever.** No subscription.
- **Nearly zero third-party code.** The entire app is hand-written vanilla
  JavaScript, with exactly two narrow exceptions: `js/vendor/qrcode-generator.js`
  and `js/vendor/jsQR.js`, small unmodified libraries (MIT and Apache-2.0
  licensed respectively) used only for the optional QR device-sync feature —
  browsers have no built-in way to draw or read a QR code. Both are vendored
  as plain, readable files checked into this folder; there's no npm install,
  no CDN, and no build step for them or anything else in the app. That still
  means almost no dependency surface to track and patch — you can read the
  hand-written 95%+ of the app top to bottom in an afternoon, and the two
  vendored files are exactly what they say they are.
- **Your data is encrypted at rest**, not just "password protected" — AES-256
  with a key derived from your passphrase via PBKDF2 (600,000 rounds). Even
  someone with your phone's raw storage can't read your transactions without
  your passphrase.

The trade-off: no automatic bank sync. You enter transactions yourself or
import a CSV. That's the deliberate cost of the privacy and offline guarantees
above — see the AGENTS_SECURITY.md-style note in `js/crypto.js` if you ever
want to wire up a bank aggregator instead.

## Updating Haven later

If you (or the monthly automated security review, see below) change any file,
just re-upload the changed files to the same GitHub repo — GitHub Pages
redeploys automatically within a minute or two. Every device with Haven
installed will pick up the update the next time it's opened online (the
service worker checks for changes in the background).
