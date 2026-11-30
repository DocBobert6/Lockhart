# Lockhart — Android app (Build 2)

Hybrid-shell WebView wrapper over https://www.xbox.com/play that injects
the bundled Lockhart userscript (`app/src/main/assets/lockhart.user.js`).

## What Build 2 does

- Hybrid shell chrome around the WebView: narrow left rail (Home /
  Library / Friends), top bar with search, Original Xbox green accent,
  and a 360 Guide overlay (Home / Friends / Achievements / Settings).
  The library inside the WebView stays Microsoft's as-is — the shell
  drives the site's own navigation, it never rebuilds the library.
- **Injection fix (Build 1 bug):** Build 1's URL check required the
  path after `https://www.xbox.com/` to start with `play`, but the
  real URL is localized (`/en-US/play`), so the script never ran.
  The check now matches the script's own `@match`
  (`https://www.xbox.com/*/play*`, `.../auth/msa?*loggedIn*`),
  including the bare `/play` URL before the redirect. Injection
  also moved earlier: `onPageCommitVisible` (earliest hook that runs
  in the new document) with `onPageFinished` as a safety net.
  `onPageStarted` is deliberately not used — it fires while the old
  document is still current.
- 360-style toast when a stream goes fullscreen ("Now playing" +
  the page title); the shell hides while streaming.
- Everything Build 1 did: loads xbox.com/play, injects the Lockhart
  script on xbox.com/play and sign-in pages, opts the account out of
  the play.xbox.com preview redirect, back button walks WebView
  history then exits, fullscreen stream video, third-party cookies on
  so Microsoft sign-in works.

## What Build 2 does NOT do (Builds 3–5)

- No overlay restyle (script touch controls restyled + editable,
  per-game overrides) — Build 3.
- No haptics — Build 4.
- No in-app script updater. The script's `AppInterface` bridge
  (in-app update / app settings) is not exposed yet — the script
  falls back to its browser behaviour. Build 5.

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
