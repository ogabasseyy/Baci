# Admin release plan

Open **Actions → Admin Release Plan → Summary** for the iOS and Android results. A pull request run previews its proposed merge against the PR base. A push to `main` compares the candidate commit with each platform's public store build. You can rerun the store comparison using **Run workflow** on `main`.

The workflow runs in report-only mode. It has read-only access to GitHub and requires no store, EAS, or signing credentials. The existing production jobs continue using their current triggers.

## Record the public store builds

In **Settings → Secrets and variables → Actions → Variables**, set `ADMIN_IOS_STORE_BASELINE` and `ADMIN_ANDROID_STORE_BASELINE` independently. Record these three fields as JSON.

| Field | Value |
| --- | --- |
| `sha` | Full Git commit SHA used to build the publicly distributed binary. Confirm it in the release run or build record. |
| `runtime` | Expo Updates runtime embedded in that binary. |
| `storeBuild` | Store version and iOS build number or Android version code, for example `2.0.627 (627)`. |

Advance a baseline once the build is available on the public store track you are targeting. An upload to TestFlight or Play Console alone is insufficient evidence. If a record is missing, malformed, or the commit is outside the candidate history, that platform reports **Unknown**.

## Read the result

| Result | Meaning |
| --- | --- |
| **OTA candidate** | The comparison found changes in recognized Admin JavaScript or TypeScript source paths. Confirm the candidate with the deployed binary's runtime, native fingerprint, and a device smoke test before relying on OTA compatibility. |
| **Native review** | The comparison found a native, dependency, build, or unclassified Admin input. The summary lists the paths to review. |
| **No Admin changes** | The comparison found no relevant paths for this platform. |
| **Unknown** | The workflow could not compare this platform against a usable commit. |

The report checks source paths. Release environment, generated native projects, and the public stores are outside the scope of this first check. Verify any backend dependencies separately before releasing a mobile bundle.
