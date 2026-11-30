# Lockhart

Improve Xbox Cloud Gaming (xCloud) experience on [xbox.com/play](https://www.xbox.com/play). It also allows you to use Remote Play on the xCloud website.

Lockhart is an Android app and a userscript. The Android app wraps xbox.com/play in a WebView and injects the Lockhart script, with custom touch controls, stream settings, and game-bar tools. The app is a plain fullscreen WebView — the script's own UI is the only UI; Lockhart's own chrome comes back last, after the overlay controls work.

**Supported platforms:**
- Android, Android TV (including Meta Quest VR headsets): the Lockhart Android app in `android/` in this repo
- Windows, macOS, Linux, SteamOS (including Steam Deck): the userscript in `dist/`
- iOS, iPadOS: the userscript

## How to install

### Android app

Download the latest APK from [Releases](https://github.com/DocBobert6/Lockhart/releases) and install it. Requires Android 8.0 or later. Sign in with your Microsoft account and play — games stream from Microsoft's servers, so you need Game Pass, an owned game, or cloud playtime as applicable.

### Userscript (browser)

Install a userscript manager (for example Tampermonkey or Violentmonkey), then install `dist/lockhart.user.js` from [Releases](https://github.com/DocBobert6/Lockhart/releases).

## The plan

Build 3 is the combined overlay + haptics build: the script is now injected at true document-start (the wrapper intercepts the main document and inlines the script after `<head>`, so its patches land before the Xbox app boots — the Test 1 redo showed late injection never comes alive), the green-L icon is fixed for the adaptive safe zone, the touch controls get the Lockhart full-pad layout with a per-game editor in the pause menu, and the full haptics plan (on by default, strength slider). Build 2.1 was the Test 1 fix: the hybrid shell chrome from Build 2 is reverted (plain fullscreen WebView, the script's own UI only), and the script-timing bug is fixed — the wrapper presets the script's Safari workaround off before injecting, so its "Failed to run Lockhart" overlay never fires. Build 2 was the hybrid shell chrome plus the injection fix, so the script now actually runs on the localized /play URLs (Build 1's URL check never matched them). Build 1 was the playable baseline.

### UI vision (deferred to last)

Series X|S base, Xbox 360 Guide, Original Xbox green — applied to Lockhart's chrome only. The library inside the WebView stays Microsoft's as-is.

### Touch controls (Build 3)

Full-pad default, using the script's touch controls restyled and editable. All controls movable and resizable, with a default layout plus per-game overrides in the pause menu.

### Haptics (Build 4)

On by default, with a touch-tuned haptics plan and a strength slider.

### Script updates (Build 5)

Hybrid: the script is bundled in the APK, plus an in-app update from this fork.

## Status

Build 3 is the combined overlay + haptics build (document-start injection, icon safe-zone fix, Lockhart full-pad layout + per-game editor, full haptics plan). Next is the script updater and polish — with the custom UI shell coming last. Device testing of Build 3 (Test 2) happens before the updater work.

## ⚠️ UPDATE Nov 06

Lockhart currently only works on the `xbox.com/play` website. If it redirects you to `play.xbox.com`, you can opt-out by:

1. Log in to the `play.xbox.com` website
2. Press on the profile image at top-right, select `Exit preview`
3. Fill the dialog or press `Cancel` if you want
4. You will be redirected to `xbox.com/play`
5. If you're using the Lockhart Android app, make sure to force close it and open again (clear app cache if needed)

Work on the newer version for the new website is in progress.

## Building the script

Requires [Bun](https://bun.sh):

```sh
bun install
bun build.ts --version 0.1.0-build2.1 --variant full --pretty --meta
```

The built script lands in `dist/lockhart.user.js`.

## Building the Android app

See `android/README.md`. Requires JDK 21 and Gradle 8.13 (CI uses `gradle/actions/setup-gradle`); the debug APK is built by the Android CI workflow.

## Issues

Report bugs in [Issues](https://github.com/DocBobert6/Lockhart/issues).

## Credits

Lockhart is based on redphx/better-xcloud (MIT). Thank you to redphx and contributors. Upstream: https://github.com/redphx/better-xcloud

## Disclaimers

Lockhart is unofficial and is NOT affiliated with, endorsed by, or connected to Microsoft, Xbox, Xbox Cloud Gaming, redphx, or Better xCloud, or anyone else. Xbox, Xbox Cloud Gaming, Game Pass and related marks are trademarks of Microsoft / their owners. Use at your own risk.

## License

MIT — see [LICENSE](LICENSE).
