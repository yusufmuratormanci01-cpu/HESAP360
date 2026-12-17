# ATOLYE360

ATOLYE360 is a local-first Android development workshop.

## Version 0.4.0
- Local project catalog stored in SQLite
- Project source files stored in private device storage
- Create projects and text files; edit and save source files on-device
- Export and restore JSON project backups
- Local AI workspace bridge: exchange source bundles and reviewed patch bundles with ChatGPT without a GitHub token
- Local project version history: create restore points on-device and restore saved file contents without GitHub
- Secrets, dependency folders and build outputs are excluded from AI exchange and local version snapshots

## Local version history
Open the Backup tab, choose a project, and create a restore point before a significant change. Restore points are stored in the app's private device storage. Each snapshot is limited to 300 text files and 10 MB. Restore writes the saved contents over matching files and creates missing files; it does not delete files added after the snapshot.

## AI workspace exchange
1. In the app, open AI Köprü and export the selected project workspace.
2. Share the JSON workspace bundle with ChatGPT for review and requested changes.
3. Import the returned `ATOLYE360_AI_PATCH_V1` JSON patch and approve the file updates.

The bridge excludes environment secrets, build outputs, binary files and generated dependency folders. It limits exchanges to 200 text files and 4 MB. Imported file paths are validated and updates require confirmation. Deleting files is not supported by the patch importer.

This version uses a file-exchange workflow. It does not sign in to a ChatGPT account or call the OpenAI API directly.

## Build independence roadmap
The current app still uses the Expo project structure and a cloud Android build path. A standalone build runner is not included yet. The next engineering milestone is a build service interface and a secure build worker so APK/AAB jobs can eventually run without depending on Expo or GitHub Actions. No build is claimed complete in this version.

## Run
```bash
npm install
npx expo start
```
