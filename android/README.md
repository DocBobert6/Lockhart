# Lockhart — Android app (Build 2.1)

Plain fullscreen WebView wrapper over https://www.xbox.com/play that injects
the bundled Lockhart userscript (`app/src/main/assets/lockhart.user.js`).
No shell chrome: Build 2's hybrid shell (left rail, top bar, 360 Guide
overlay) was reverted in 2.1 on Robert's word after Test 1 — the script's
own UI (header, settings button, stream menu) is the only UI, and the
custom shell comes back last, after the overlay controls work.

## What Build 2.1 does

- **Timing fix (Test 1 failure):** in Build 2 the script ran but showed
  its own "Failed to run Lockhart" overlay. The script must run at
  document-start: its guard fires when the full version loads with the
  Safari workaround on and the document is no longer loading. A WebView
  can never inject at document-start, so the wrapper presets
  `window.BX_FLAGS` with `SafariWorkaround: false` inside the injected
  payload (inserted right after the script's leading `"use strict"`,
  before the script's own flag merge) so the guard never fires. The
  script itself is untouched.
- **Injection fix (Build 1 bug), kept:** Build 1's URL check required the
  path after `https://www.xbox.com/` to start with `play`, but the
  real URL is localized (`/en-US/play`), so the script never ran.
  The check now matches the script's own `@match`
  (`https://www.xbox.com/*/play*`, `.../auth/msa?*loggedIn*`),
  including the bare `/play` URL before the redirect. Injection
  happens at `onPageCommitVisible` (earliest hook that runs in the
  new document) with `onPageFinished` as a safety net.
  `onPageStarted` is deliberately not used — it fires while the old
  document is still current.
- **Icon (new in 2.1):** the green glass L on black, Robert's artwork.
  Adaptive foreground (`drawable/ic_launcher_foreground.png`, 432x432)
  on a solid black background, plus legacy mipmaps (48–192) and a
  circular round icon.
- Everything Build 1 did: loads xbox.com/play, injects the Lockhart
  script on xbox.com/play and sign-in pages, opts the account out of
  the play.xbox.com preview redirect, back button walks WebView
  history then exits, fullscreen stream video, third-party cookies on
  so Microsoft sign-in works.

## What Build 2.1 does NOT do

- No overlay restyle (script touch controls restyled + editable,
  per-game overrides) — next, after Robert re-tests 2.1.
- No haptics — after the overlay work.
- No in-app script updater. The script's `AppInterface` bridge
  (in-app update / app settings) is not exposed yet — the script
  falls back to its browser behaviour.
- No custom shell chrome — deferred to last, after the overlay
  controls work.

## The bundled script asset

`app/src/main/assets/lockhart.user.js` is a committed copy of
`dist/lockhart.user.js`. Rebuild the script first (`bun install`, then
`bun build.ts --version <ver> --variant full --meta` and the `--pretty`
variant), copy the minified output into the asset, and keep the two
identical — CI enforces this with `cmp`. Build 5 automates the copy
with the in-app updater.

## Building

Requires JDK 21 and Gradle 8.13 (CI uses `gradle/actions/setup-gradle`;
there is no wrapper jar in this project):

```sh
cd android
gradle assembleDebug
gradle testDebugUnitTest
```

The debug APK lands at `app/build/outputs/apk/debug/app-debug.apk`.

Package: `app.lockhart`. Minimum Android 8.0 (API 26).
