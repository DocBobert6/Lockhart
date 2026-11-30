# Lockhart

Improve Xbox Cloud Gaming (xCloud) experience on [xbox.com/play](https://www.xbox.com/play). It also allows you to use Remote Play on the xCloud website.

Lockhart is an Android app and a userscript. The Android app wraps xbox.com/play in a WebView and injects the Lockhart script, with custom touch controls, stream settings, and game-bar tools.

> [!WARNING]
> Lockhart is unofficial and is not affiliated with Xbox or Microsoft in any way. All Xbox logos, icons and trademarks are copyright of their respective owners. Use it at your own risk.

**Supported platforms:**
- Android, Android TV (including Meta Quest VR headsets): the Lockhart Android app in `android/` in this repo
- Windows, macOS, Linux, SteamOS (including Steam Deck): the userscript in `dist/`
- iOS, iPadOS: the userscript

## How to install

### Android app

Download the latest APK from [Releases](https://github.com/DocBobert6/Lockhart/releases) and install it. Requires Android 8.0 or later. Sign in with your Microsoft account and play — games stream from Microsoft's servers, so you need Game Pass, an owned game, or cloud playtime as applicable.

### Userscript (browser)

Install a userscript manager (for example Tampermonkey or Violentmonkey), then install `dist/lockhart.user.js` from [Releases](https://github.com/DocBobert6/Lockhart/releases).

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
bun build.ts --version 0.1.0-build1 --variant full --pretty --meta
```

The built script lands in `dist/lockhart.user.js`.

## Building the Android app

See `android/README.md`. Requires JDK 21 and Gradle 8.13 (CI uses `gradle/actions/setup-gradle`); the debug APK is built by the Android CI workflow.

## Issues

Report bugs in [Issues](https://github.com/DocBobert6/Lockhart/issues).

## License

MIT — see [LICENSE](LICENSE).
