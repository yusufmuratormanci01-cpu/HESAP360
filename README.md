# ATOLYE360

ATOLYE360 is a local-first Android development workshop. Version 0.1.0 is the first runnable foundation.

## Features in this first build
- Local project catalog stored in SQLite
- Project files stored in the app's private device storage
- Create projects and text files
- Edit and save source files on-device
- Export and restore a JSON backup
- Hybrid build workflow: local project management, optional GitHub Actions APK build

## Run
```bash
npm install
npx expo start
```

## Android APK
Open Actions and run **Build ATOLYE360 Android APK**. The workflow uploads a debug APK artifact.

## Storage and privacy
Project files are stored in the application's private document directory. Backup export is user-initiated. No cloud sync or AI file access is enabled in this MVP; those require a separate, permissioned bridge and explicit user approval.
