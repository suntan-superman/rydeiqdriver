# AnyRyde Expo driver

Ride discovery, driver offers, trip tracking and earnings. Use the package Yarn lockfile for dependency installation. Configure client Firebase settings using the names read by the local Firebase initialization module. Mobile builds need their public settings supplied through the EAS build environment. Never put service-account or payment-provider secrets in a client bundle.

## Verified Mac mini installation

Workside Software LLC built and launched the iOS app on a physical iPhone with bundle identifier `com.worksidesoftware.anyryde.driver`. From the repository root, use the verified Volta toolchain and the checked-in Yarn lockfile.

```sh
volta pin node@22.22.3
volta pin yarn@1.22.22
yarn install --frozen-lockfile
```

For driver dependency recovery, the Mac mini used this command.

```sh
volta run --yarn 1.22.22 yarn install --frozen-lockfile
```

To prepare the native iOS project and install its pods from the repository root, the Mac mini used these commands.

```sh
npx expo prebuild --platform ios
cd ios
pod install
cd ..
```

## EAS production iOS builds

The `production` profile creates an App Store distribution build and uses the EAS
`production` environment. Local `.env` files are excluded from cloud uploads.
Before building, set the public client variables listed in `.env.example` in the
EAS project under **Environment variables → production**. In particular, supply
the Firebase client variables and `EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY`; set
`EXPO_PUBLIC_STANDARD_DEMO` to `0`. Do not place the backend Maps secret in EAS.
Check the configured names with `eas env:list --environment production`.
The remote iOS build number increments automatically. If an App Store Connect
record already has builds, synchronize the remote build number with
`eas build:version:set --platform ios` before the first cloud build.

```sh
eas build --platform ios --profile production
eas submit --platform ios --profile production --latest
```

## Testing against Firebase

Use the matching app's public Firebase and Google Maps values in an ignored `.env` or EAS build environment. Set `EXPO_PUBLIC_FIREBASE_PROJECT_ID=ryde-9d4bf` and `EXPO_PUBLIC_STANDARD_DEMO=0`. Sign in with your existing AnyRyde email and password. An administrator can enable simulation for an existing account under Operations → Accounts → Simulated ride access. Simulated bookings and settlement use the project's isolated test records. The emulator instructions below apply only to optional developer regressions.

## Available scripts

| Command | Manifest entry |
|---|---|
| `yarn start` | `expo start` |
| `yarn android` | `expo run:android` |
| `yarn ios` | `expo run:ios` |
| `yarn web` | `expo start --web` |
| `yarn build:android` | `eas build --platform android` |
| `yarn build:ios` | `eas build --platform ios` |
| `yarn build:all` | `eas build --platform all` |
| `yarn preview` | `expo start --dev-client` |
| `yarn lint` | `eslint . --ext .js,.jsx --fix` |
| `yarn lint:check` | `eslint . --ext .js,.jsx` |
| `yarn cleanup:rides` | `node scripts/cleanup-rides-simple.js` |
| `yarn cleanup:rides:help` | `node scripts/cleanup-rides.js --help` |

## Firebase and verification

The multi-project checkout uses [the workspace configuration](../firebase.json) for candidate database and Storage rules. See the [AR-01 completion report](../AR-01_COMPLETION_REPORT.md) for emulator commands, deployment restrictions, recovered Functions, and compatibility gaps. The app-local Functions and backup directories are historical copies. Four Jest spec files in `__tests__/`. This manifest has no test runner script. The shared rules suite runs from the workspace root using the web package dependencies.

Start from the app directory with `yarn install --frozen-lockfile` and `yarn start`. The [documentation index](docs/README.md) records earlier design and implementation work. Use current source, manifests and release evidence when determining feature availability.

The two legacy ride cleanup commands exit before any database access. Use the operator notes in the completion report.

### Google Maps on physical devices

In the root of this checkout, create or edit the ignored file `.env.local`.
On macOS use `nano .env.local`. On Windows use `notepad .env.local`.
Supply the two public SDK keys from project `ryde-9d4bf`:

```dotenv
EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY=<AnyRyde Maps iOS>
EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY=<AnyRyde Maps Android>
```

Use these values when generating the native configuration on the build machine.
Address search and driving routes use the authenticated Firebase callable
`anyRydeMaps`. Its separate secret is supplied privately by a deployment
administrator with `firebase functions:secrets:set GOOGLE_MAPS_BACKEND_API_KEY --project ryde-9d4bf`.
Keep the backend key out of mobile environment files.
