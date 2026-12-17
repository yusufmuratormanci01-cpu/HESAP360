# ATÖLYE360 AI Bridge — v0.2.0

## Included
- Dedicated AI Köprü screen.
- Fine-grained GitHub token stored with Expo SecureStore.
- Repository connection verification and default-branch detection.
- Pull source/text files from a repository into a selected local ATÖLYE360 project.
- Push changed local files to a new branch and open a draft pull request.
- GitHub Actions workflow for TypeScript validation and Android debug APK build.

## Fine-grained GitHub token permissions
Restrict the token to the target repository:
- Metadata: Read-only
- Contents: Read and write
- Pull requests: Read and write

Enter the token only in ATÖLYE360. Never send it in ChatGPT messages. The token is stored on-device with Expo SecureStore and is not shared with ChatGPT.

## Sync safety
- The default branch is not written directly by the sync feature.
- Uploads go to a new `atolye360-sync-*` branch and a draft PR is opened.
- `.env` files, generated folders, binary files, APK/AAB, and files larger than 1 MB are excluded.
- Maximum 500 files per sync.
- Local deletions are not propagated yet.
- Pull can overwrite same-name local files in the selected project; use a new/empty project for the first import.

## Build
- Expo SDK 54
- App version 0.2.0
- Android versionCode 3
- CI workflow: `.github/workflows/android-build.yml`

The workflow has been added but its build result must still be checked in GitHub Actions. The PR remains a draft and has not been merged.
