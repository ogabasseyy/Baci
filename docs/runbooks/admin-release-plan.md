# Admin release plan

Open **Actions → Admin Release Plan → Summary** for the iOS and Android results. A pull request run previews its proposed merge against the PR base. A push to `main` compares the candidate commit with each platform's public store build. You can rerun the store comparison using **Run workflow** on `main`.

The report is advisory. The separate Admin Production OTA Gate runs before each native build on a push to `main`. Release tags and manual native runs always use the native path.

## Record the public store builds

In **Settings → Secrets and variables → Actions → Variables**, set `ADMIN_IOS_STORE_BASELINE` and `ADMIN_ANDROID_STORE_BASELINE` independently. Record the baseline as JSON using these fields.

| Field | Value |
| --- | --- |
| `sha` | Full Git commit SHA used to build the publicly distributed binary. Confirm it in the release run or build record. |
| `runtime` | Expo Updates runtime embedded in that binary. |
| `storeBuild` | Store version and iOS build number or Android version code, for example `2.0.639 (639)`. |
| `fingerprint` | Expo hash in the release run's `admin-ios-native-fingerprint` or `admin-android-native-fingerprint` artifact. Older builds without this fingerprint always take the native path. |
| `releaseRun` | Numeric GitHub Actions run ID of the successful production native workflow triggered by a push to `main`. CI reads the fingerprint artifact from this run and checks its platform, source tree, runtime, version, and fingerprint against the baseline. |

Advance a baseline once the build is available on the public store track you are targeting. iOS defaults to the Nigerian App Store. Set `ADMIN_IOS_STORE_COUNTRY` to a two-letter storefront code if the release targets a different country. Android verifies the live Google Play production track. An upload to TestFlight or Play Console alone is insufficient evidence. If a record is missing, malformed, or the commit is outside the candidate history, that platform reports **Unknown**.

If another region receives an iOS version first, the native fallback stays available until the configured storefront lists the build.
Apple's public lookup can lag after an approval or storefront change. Confirm the public lookup for the target country before recording the baseline.

Android reads the reconciled `public.mobile_release_gate` row. Row-level security and table grants allow anonymous and authenticated clients to select it. The service role writes it from the verified Play production track through the protected `android-live-build-sync` path.

Record the release run link and the public store version when updating either variable. CI takes the native path if the linked artifact expires, goes missing, or conflicts with the recorded baseline.

Both release workflows use the build number as the patch component of the store version. Keep that convention for automatic OTA eligibility. The public App Store lookup exposes only the version, so CI uses the patch to identify the exact build.

## Read the result

| Result | Meaning |
| --- | --- |
| **OTA candidate** | The comparison found changes in recognized Admin JavaScript or TypeScript source paths. Confirm the candidate with the deployed binary's runtime, native fingerprint, and a device smoke test before relying on OTA compatibility. |
| **Native review** | The comparison found a native, dependency, build, or unclassified Admin input. The summary lists the paths to review. |
| **No Admin changes** | The comparison found no relevant paths for this platform. |
| **Unknown** | The workflow could not compare this platform against a usable commit. |

The OTA source allowlist covers JS and TS under `app`, `components`, `constants`, `context`, `hooks`, `lib`, `schemas`, `services`, `stores`, `types`, and `utils` in `apps/mobile-admin`. New top-level directories, assets, and config default to native review. Check how Metro, Expo config, and prebuild use a new source directory before adding it to the allowlist.

The report checks source paths. Release environment, generated native projects, and the public stores are outside the scope of this first check. Verify any backend dependencies separately before releasing a mobile bundle.


## Enable automatic publishing

Store an Expo publishing token as the GitHub Actions secret `ADMIN_EAS_UPDATE_TOKEN`. Use a dedicated Expo account or robot with permission to publish updates for the Baci Admin EAS project. The secret is used only by the production publish step. Keep `BACI_ADMIN_OTA_EXPECTED_RUNTIME` and `BACI_ADMIN_OTA_EXPECTED_ENV_HASH` reserved for GitHub CI.

Both platforms reject exposed native app secrets in known manifest plugin fields. The iOS job also checks public metadata for the exact TikTok SDK credential. The Android job receives no TikTok credential because the native SDK is iOS-only.

Once a native release with a captured fingerprint is live and recorded, each eligible push to `main` can publish for iOS and Android independently. CI checks the cumulative source changes, confirms the public store baseline, and calculates the candidate's Expo fingerprint with the matching release version and native build inputs. When they match, CI exports one platform and publishes that exact export to the Expo production channel. It checks the returned update and the live bundle and asset hashes before skipping a native build.

The export uses the release environment configured by GitHub. The environment hash is checked by the EAS publish child because that is where `--environment production` can load remote Expo variables and change the resolved configuration.

The publish job uses the baseline returned by the artifact check. It uses that same record when it reconfirms the public store and `main` before publishing and before skipping a native build.

CI reuses an identical bundle, assets, and public Expo configuration already live for this runtime, even when its source SHA differs. An unavailable or stale baseline, missing token, mismatched fingerprint, or unconfirmed update keeps the native path available. Release tags and manual native runs still build natively. Only a native `main` push can seed a store baseline. Look at **Admin Production OTA Gate** in the native release run for the decision.

If Expo confirms an update and CI then detects a newer commit or cannot reconfirm store eligibility, the existing update stays live for its runtime. The next eligible release reconciles its own export. CI preserves the native fallback and avoids publishing an automatic rollback directive.

If the verified store build already covers the candidate and Expo has no active OTA for its runtime, CI skips both release paths. An active OTA sends the candidate through the export and verification path so a revert back to the store binary's source can still reach users.
