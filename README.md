# steerio

**steerio** routes each Chrome tab’s audio to its own output device on macOS — without changing your Mac’s system sound output.

```
YouTube   → AirPods
Instagram → wired earphones
Netflix   → MacBook speakers
```

All of those can play at the same time, each on a different device.

---

## Requirements

- Google Chrome **116+** on macOS  
- At least one extra audio output (AirPods, headset, USB DAC, etc.)

---

## Install from GitHub Releases

1. Download the latest `steerio-v*.zip` from [GitHub Releases](https://github.com/AjayReddy-18/steerio/releases/latest).
2. Extract the ZIP. It contains the extension files directly, including `manifest.json`.
3. Open `chrome://extensions` in Chrome.
4. Enable **Developer mode**, click **Load unpacked**, and select the extracted folder.
5. Pin **steerio**.

Chrome does not install an extension ZIP by uploading it on the extensions page; extract it first, then load the folder. The extension stays installed from that folder, so keep it in place.

## Install from source (developers)

```bash
npm install
npm run icons
npm run build
```

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select the `dist/` folder
5. Pin **steerio**

After code changes: `npm run build`, then **Reload** the extension.

## Publish a release

The GitHub Actions workflow creates a ZIP and attaches it to a GitHub Release whenever a `v*` tag is pushed. Before publishing, update the version in `manifest.json` and commit the change. Then create and push a matching version tag, for example:

```bash
git tag v1.0.1
git push origin v1.0.1
```

Once the workflow finishes, the ZIP will be available from the repository’s **Releases** page. Make the GitHub repository public if the downloads should be available to everyone.

---

## How to use

1. Open the tab you want to control (e.g. YouTube).
2. Click the **steerio** icon.
3. First time only: click **Allow** and approve Chrome’s device-access prompt.
4. Under **Send audio to**, pick a device.  
   steerio starts routing that tab immediately — no separate Capture step.
5. Switch to another tab, open steerio again, pick a different device.  
   Previous tabs keep their routes.

Changing the dropdown on a tab that’s already routed only switches the output (no recapture).

---

## How it works

```
Active tab
  → chrome.tabCapture
  → MediaStream (per tab)
  → AudioContext (per tab)
  → AudioContext.setSinkId(device)
  → physical output
```

Each tab has its **own** pipeline. Sessions never share one AudioContext.

When Chrome captures a tab, it mutes normal playback for that tab. steerio plays the captured audio through the selected device so you still hear it.

---

## Permissions

| Permission | Why |
|---|---|
| `tabCapture` | Capture the active tab’s audio |
| `offscreen` | Run Web Audio in Manifest V3 (service workers can’t) |
| `storage` | Remember your preferred device per website |
| `tabs` / `activeTab` | Know which tab is active; clean up when tabs close |
| Host access | Capture audio from normal https pages |

**Microphone access (one-time):** Chrome uses this to unlock labeled output devices for the extension. steerio does **not** record your microphone — the track is stopped immediately. See [PRIVACY.md](./PRIVACY.md).

---

## Project layout

```
src/
  background/   service worker (orchestration)
  offscreen/    live audio graphs (all tab sessions)
  capture/      tabCapture + session manager
  audio/        setSinkId helpers
  devices/      enumeration + device-access unlock
  tabs/         tab lifecycle
  storage/      domain prefs + setup flag
  popup/        user UI (current tab only)
  permission/   one-time allow helper (auto, no second button)
  test/         optional sink-test page (developers)
```

Load **`dist/`** only — never the repo root.

---

## Scripts

| Command | Purpose |
|---|---|
| `npm run build` | Compile extension → `dist/` |
| `npm run typecheck` | TypeScript check |
| `npm run watch` | Rebuild JS on change |
| `npm run icons` | Generate PNG icons from `icons/icon.svg` |

---

## Compatibility notes

- Works best with sites that allow tab audio capture (YouTube, Twitch, many players).
- **DRM / protected playback** (Netflix, Prime Video, etc.) may fail or stay silent — that’s a Chrome/site limit, not a steerio setting.
- Device IDs can change after reconnects; if a device shows as unavailable, pick another.

---

## Debugging

Structured logs use the `[STEERIO]` prefix in DevTools:

- Popup: right-click the icon → **Inspect**
- Service worker: `chrome://extensions` → steerio → **Service worker**

---

## License

Private / all rights reserved unless otherwise noted.
