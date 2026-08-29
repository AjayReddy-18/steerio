# Tab Audio Router

**Status:** browser-only Manifest V3 proof-of-concept (not a product).

**Goal:** Prove whether Chrome on macOS can independently route audio from different tabs to different physical output devices **without** changing the system default output.

```
YouTube tab  → AirPods / TWS #1
Instagram    → Wired earphones
Netflix      → MacBook speakers
```

This extension does **not** use BlackHole, a native macOS app, a backend, or Safari.

---

## Answer up front

### Can this prototype actually route YouTube and Instagram simultaneously to two different physical audio output devices on macOS?

**Architecturally: yes — that is exactly what this PoC implements and is designed to test.**

Pipeline (per tab, independent):

```
Tab A → chrome.tabCapture.getMediaStreamId
      → offscreen getUserMedia (chromeMediaSource: "tab")
      → MediaStream A
      → AudioContext A
      → AudioContext.setSinkId(deviceA)
      → physical output A

Tab B → (same, separate MediaStream + AudioContext + sinkId)
      → physical output B
```

**Empirically: you must verify on your Mac.** This repo ships the real Chrome APIs (`tabCapture` + offscreen + `AudioContext.setSinkId`). It does **not** claim success merely because the code builds.

Known conditions that must hold for a “yes”:

1. Chrome **110+** (`AudioContext.setSinkId`), preferably **116+** (MV3 `tabCapture.getMediaStreamId` → offscreen).
2. Output device labels / non-default sinks unlocked (Permission Helper).
3. Site allows tab audio capture (DRM sites often fail — see site matrix).
4. You hear each tab on the selected hardware while the **macOS system output stays unchanged**.

If Phase 2 (tone → device) fails, multi-tab routing cannot work. If Phase 2 works but tab capture fails on a site, that site is incompatible — not a setSinkId failure.

---

## Setup

### Requirements

- Google Chrome 116+ on macOS (Chromium-based browsers with the same APIs may work; Safari will not).
- At least two audio output devices connected (e.g. MacBook speakers + AirPods + wired headset).

### Build

```bash
cd /Users/ajayreddy/Workspace/projects/steerio
npm install
npm run build
```

Load the **`dist/`** folder (not the repo root).

### Permissions (exact)

Declared in `manifest.json`:

| Permission | Why |
|---|---|
| `tabCapture` | Capture tab audio via `chrome.tabCapture.getMediaStreamId` |
| `offscreen` | MV3 DOM context for `getUserMedia` + `AudioContext` (service workers cannot hold media) |
| `storage` | Persist domain → deviceId preferences (Phase 8) |
| `tabs` | List tabs, lifecycle (close / navigate / reload) |
| `activeTab` | User-gesture capture affordance |
| `host_permissions: <all_urls>` | Allow targeting tabs across origins for capture |

**Additional runtime (web) permission:** microphone access to the **extension origin** (`chrome-extension://<id>/`). Used only to unlock `enumerateDevices()` labels and associated output sinks — tracks are stopped immediately. Not used for recording.

### Load in Chrome

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select `…/steerio/dist`
5. Pin **Tab Audio Router**

After code changes: `npm run build`, then click **Reload** on the extension card.

---

## Architecture

```
src/
  background/     service worker — orchestration, getMediaStreamId, tab lifecycle
  offscreen/      single offscreen document — ALL live MediaStreams + AudioContexts
  capture/        tabCapture helpers + SessionManager (per-tab pipelines)
  audio/          setSinkId / AudioContext helpers
  devices/        enumerateDevices (audiooutput)
  tabs/           tab listing + lifecycle + session view store
  storage/        domain → deviceId preferences
  popup/          minimal control UI
  permission/     unlock device labels (full extension page)
  test/           Phase 2 AudioContext.setSinkId tone test
  types/          AudioDevice, TabAudioSession, RoutingRule
  shared/         logger + message types
```

### Why one offscreen document?

Chrome allows **one** offscreen document per extension. All tab sessions therefore share that document, but each session still has its **own** `MediaStream` + `AudioContext` (never mixed into one context).

### Critical Chrome behavior

When a tab is captured, Chrome **mutes the tab’s normal playback**. Audio is only heard again if the capture stream is connected to an `AudioContext.destination` (optionally after `setSinkId`). This PoC always connects the source node to the destination.

---

## How to use

The popup controls **only the currently active tab**. Other tabs’ routes keep running in the background.

1. First run: open the popup → **Grant Permission** (unlocks output device labels).
2. Go to YouTube (playing) → open the popup → under **Send audio to**, pick AirPods.  
   Capture starts automatically from that selection (no Capture button).
3. Switch to Instagram (playing) → open the popup → pick Wired Earphones.
4. Confirm both play on different devices; leave macOS Sound output unchanged.
5. Return to YouTube → popup shows AirPods selected → change to MacBook Speakers (sink only; no recapture).

Optional developer checks (not in the popup): open `sink-test.html` / `permission.html` via `chrome-extension://<id>/…`.

Domain preferences are saved **after** a successful route (`chrome.storage.local`), keyed by hostname (not tab ID). Preferences are suggestions only — selecting a device starts capture. Stale device IDs show as **Device unavailable**.

---

## Manual test plan

Record pass/fail + exact errors from DevTools consoles (popup shows only short user-facing errors):

- Popup: right-click extension icon → Inspect popup  
- Service worker: `chrome://extensions` → Service worker “Inspect”  
- Structured logs use the `[TAB-AUDIO]` prefix  


### Core routing tests

| # | Test | Pass criteria |
|---|---|---|
| 1 | YouTube → AirPods | YouTube audible on AirPods only; system default unchanged |
| 2 | Instagram → Wired | Instagram audible on wired only |
| 3 | YouTube + Instagram simultaneous | Both play at once on different devices |
| 4 | + Netflix (if capturable) | Three independent routes |
| 5 | Change output while playing | Audio moves to new device without restarting the site player (re-`setSinkId`) |
| 6 | Reload a captured tab | Session ends or track ends cleanly; no leak; re-Capture works |
| 7 | Navigate a captured tab | Metadata updates; if capture drops, UI shows error/stopped |
| 8 | Close a captured tab | Stream stopped, AudioContext closed, session removed |
| 9 | Disconnect output device | Status `device_unavailable`; no crash; can select another device |
| 10 | Reconnect device | Device reappears on Refresh; route restore attempted if ID matches |

### Site compatibility matrix (fill in on your machine)

Do **not** assume universal compatibility. DRM / EME / protected playback often blocks or silences `tabCapture`.

| Site | Capture? | setSinkId route? | Notes |
|---|---|---|---|
| YouTube | | | |
| Spotify Web Player | | | |
| Instagram | | | |
| Twitch | | | |
| Netflix | | | Often fails / protected |
| Prime Video | | | Often fails / protected |
| Google Meet | | | |
| Discord Web | | | |

---

## Chrome APIs used

| API | Role |
|---|---|
| `chrome.tabCapture.getMediaStreamId` | Obtain one-shot stream ID after user gesture |
| `chrome.tabCapture.onStatusChanged` | Observe capture stop/error |
| `chrome.offscreen.createDocument` | Host media graph in MV3 |
| `navigator.mediaDevices.getUserMedia` + `chromeMediaSource: "tab"` | Redeem stream ID → `MediaStream` |
| `AudioContext` / `createMediaStreamSource` | Per-tab playback graph |
| `AudioContext.setSinkId` / `AudioContext({ sinkId })` | Route to chosen `audiooutput` |
| `navigator.mediaDevices.enumerateDevices` | List outputs |
| `navigator.mediaDevices.selectAudioOutput` (optional) | Alternate permission path for outputs |
| `mediaDevices.ondevicechange` | Detect disconnect/reconnect |
| `chrome.storage.local` | Domain routing prefs |
| `chrome.tabs` / `tabs.onRemoved` / `tabs.onUpdated` | Lifecycle |
| `chrome.runtime` messaging | Popup ↔ SW ↔ offscreen |

## APIs investigated but not used / not suitable

| API / approach | Why not |
|---|---|
| `chrome.tabCapture.capture()` in the service worker | Returns a `MediaStream`; **unavailable in MV3 service workers** |
| Holding `AudioContext` in the service worker | No DOM / no Web Audio in SW |
| Multiple offscreen documents (one per tab) | Chrome allows **only one** offscreen document |
| BlackHole / CoreAudio / multi-output aggregate devices | Out of scope (native); this PoC is browser-only |
| Safari `tabCapture` / `setSinkId` | Not a Chromium extension target |
| Backend / auth | Out of scope |
| Automatically forcing domain routes before manual success | Explicitly deferred until manual routing works (prefs save after success only; no auto-recapture on navigation) |

---

## Known limitations (document, don’t paper over)

1. **Device labels empty until permission** — Chrome privacy model. Use Permission Helper.
2. **Non-default `setSinkId` may require prior media permission** on the extension origin.
3. **Tab capture mutes original tab output** — expected; we play through our `AudioContext`.
4. **User gesture required** for `getMediaStreamId` — Capture must come from a popup click (or equivalent invocation).
5. **DRM / protected media** — Netflix, Prime, and similar may fail capture or yield silence. That is a Chrome/site limitation.
6. **One offscreen document** — all sessions colocated; still separate audio graphs.
7. **Extension reload** — live `MediaStream`s/`AudioContext`s die with the offscreen document; re-Capture after reload.
8. **Stored deviceIds are not stable forever** — macOS/Chrome may change IDs; UI marks unavailable.
9. **Success is auditory** — compile/typecheck ≠ routing works.

---

## Debugging

All significant events use structured logs:

```
[TAB-AUDIO] Capturing tab 123
[TAB-AUDIO] Capture successful
[TAB-AUDIO] Output device: AirPods
[TAB-AUDIO] AudioContext state: running
[TAB-AUDIO] setSinkId successful
[TAB-AUDIO][ERROR] tabCapture failed: …
[TAB-AUDIO][ERROR] setSinkId failed: …
```

Errors are shown verbatim in the popup banner — never as a generic “Something went wrong”.

---

## Project scripts

```bash
npm run build       # emit dist/
npm run typecheck   # tsc --noEmit
npm run watch       # rebuild JS on change
```

---

## Results template (fill after testing)

```
Date:
Chrome version:
macOS version:
Devices:

Phase 2 tone → non-default device: PASS / FAIL — notes:
YouTube → device A: PASS / FAIL
Instagram → device B: PASS / FAIL
Simultaneous A+B: PASS / FAIL
System default unchanged: YES / NO

Final answer on this machine:
Can route YouTube + Instagram to two different physical outputs simultaneously?
YES / NO / PARTIAL — evidence:
```
