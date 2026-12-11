# sv

Everything you need to build a Svelte project, powered by [`sv`](https://github.com/sveltejs/cli).

## Creating a project

If you're seeing this, you've probably already done this step. Congrats!

```sh
# create a new project
npx sv create my-app
```

To recreate this project with the same configuration:

```sh
# recreate this project
npx sv@1.9.0 create --template minimal --types ts --add sveltekit-adapter="adapter:static" --no-install apps/web
```

## Adding features

Add features to your project with `sv add`:

```sh
npx sv add
```

For example, to add Tailwind CSS:

```sh
npx sv add tailwindcss
```

## Developing

Once you've created a project and installed dependencies with `npm install` (or `pnpm install` or `yarn`), start a development server:

```sh
npm run dev

# or start the server and open the app in a new browser tab
npm run dev -- --open
```

## Building

To create a production version of your app:

```sh
npm run build
```

## Android local sync drill (debug build only)

Production sync is HTTPS-only: the client accepts plain HTTP only for
loopback hosts, and the release Android build permits no cleartext
traffic. For a local emulator drill, use a debug build instead:

1. Start the server on port 3100 (see `apps/server/README.md`).
2. Build and install the debug APK (`bunx cap sync android`, then
   Gradle `assembleDebug`).
3. Run `adb reverse tcp:3100 tcp:3100` so the emulator's localhost
   reaches the host server.
4. In the app, open More, then Server, and set the server address to
   `http://localhost:3100`. Sign in or create an account, then sync.

The allowance lives only in `android/app/src/debug/` (manifest overlay
plus a loopback-scoped network security config) and in
`BuildConfig.DEBUG`-gated mixed-content and cookie settings in
`MainActivity` (the WebView otherwise refuses the cross-origin
session cookie from the loopback server).
The release manifest and Capacitor config stay HTTPS-only.


You can preview the production build with `npm run preview`.

