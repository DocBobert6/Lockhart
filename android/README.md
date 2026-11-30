# Lockhart — Android app (Build 1)

Fullscreen WebView wrapper over https://www.xbox.com/play that injects
the bundled Lockhart userscript (`app/src/main/assets/lockhart.user.js`).

## What Build 1 does

- Loads xbox.com/play fullscreen (immersive, sticky)
- Injects the Lockhart script on xbox.com/play and sign-in pages
- Opts the account out of the play.xbox.com preview redirect (the
  migration-clear URL, same flow as `scripts/opt-out-play-xbox-com.user.js`)
- Back button walks WebView history, then exits
- Fullscreen stream video via `WebChromeClient` custom view
- Third-party cookies on, so Microsoft sign-in works

## What Build 1 does NOT do (Builds 2–5)

- No hybrid-shell chrome, no overlay restyle, no haptics, no updater.
- The script's `AppInterface` bridge (in-app update / app settings)
  is not exposed yet — the script falls back to its browser behaviour.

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
