# Admin release plan

Open **Actions → Admin Release Plan → Summary** for the iOS and Android results. A pull request run previews its proposed merge against the PR base. A push to `main` compares the candidate commit with each platform's public store build. You can rerun the store comparison using **Run workflow** on `main`.

The report is advisory. The separate Admin Production OTA Gate runs before each native build on a push to `main`. Release tags and manual native runs always use the native path.

## Record the public store builds

In **Settings → Secrets and variables → Actions → Variables**, set `ADMIN_IOS_STORE_BASELINE` and `ADMIN_ANDROID_STORE_BASELINE` independently. Record these three fields as JSON.

| Field | Value |
| --- | --- |
| `sha` | Full Git commit SHA used to build the publicly distributed binary. Confirm it in the release run or build record. |
| `runtime` | Expo Updates runtime embedded in that binary. |
| `storeBuild` | Store version and iOS build number or Android version code, for example `2.0.639 (639)`. |
| `fingerprint` | Expo hash in the release run's `admin-ios-native-fingerprint` or `admin-android-native-fingerprint` artifact. Leave it absent for older builds that lack this artifact. |

Advance a baseline once the build is available on the public store track you are targeting. An upload to TestFlight or Play Console alone is insufficient evidence. If a record is missing, malformed, or the commit is outside the candidate history, that platform reports **Unknown**.

## Read the result

| Result | Meaning |
| --- | --- |
| **OTA candidate** | The comparison found changes in recognized Admin JavaScript or TypeScript source paths. Confirm the candidate with the deployed binary's runtime, native fingerprint, and a device smoke test before relying on OTA compatibility. |
| **Native review** | The comparison found a native, dependency, build, or unclassified Admin input. The summary lists the paths to review. |
| **No Admin changes** | The comparison found no relevant paths for this platform. |
| **Unknown** | The workflow could not compare this platform against a usable commit. |

The report checks source paths. Release environment, generated native projects, and the public stores are outside the scope of this first check. Verify any backend dependencies separately before releasing a mobile bundle.


## Use an already-published OTA on a main push

1. Generate the candidate fingerprint from the clean source tree used to export the OTA. Run the same production prebuild inputs as the baseline, including the platform's version and build-number environment variables, update channel, installed lockfile dependencies, and Firebase config. Run this command from `apps/mobile-admin`, using `ios` or `android` as appropriate.

   ```bash
   node ../../.github/scripts/record-admin-native-fingerprint.mjs ios /tmp/admin-ota-fingerprint.json
   ```

2. Confirm the hash and runtime match the public build record. Smoke-test the exact artifact and use the normal Admin release process to publish it to Expo production. Wait for full production rollout before using it to replace a native build.
3. Set `ADMIN_IOS_OTA_RECEIPT` or `ADMIN_ANDROID_OTA_RECEIPT` as a repository variable before the push to `main`. Use `tree`, `runtime`, and `fingerprint` from the candidate fingerprint record, `storeSha` from the platform's store baseline, plus the platform update's `updateId` and `launchAssetHash` from the tested production manifest. The update ID is platform-specific. A squash merge can use the same receipt if the whole source tree matches.

The gate checks the cumulative source diff, checks the recorded store version against the Nigerian App Store listing or Baci's reconciled Play production build, and requests the live Expo manifest for that platform and runtime. Missing, mismatched, or unavailable evidence sends the change through the native path. The gate does not publish updates. Remove the OTA receipt to force the native path on the next main push.
