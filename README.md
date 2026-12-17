# ATOLYE360

ATOLYE360 is a local-first Android development workshop.

## Version 0.3.0
- Local project catalog stored in SQLite
- Project source files stored in private device storage
- Create projects and text files; edit and save source files on-device
- Export and restore JSON project backups
- Local AI workspace bridge: export a project source bundle for ChatGPT and import a reviewed patch bundle back into the selected local project
- No GitHub token or GitHub repository connection is required for the AI file workflow

## AI workspace exchange
1. In the app, open AI Köprü and export the selected project workspace.
2. Share the JSON workspace bundle with ChatGPT for review and requested changes.
3. Import the returned `ATOLYE360_AI_PATCH_V1` JSON patch and approve the file updates.

The bridge excludes environment secrets, build outputs, binary files and generated dependency folders. It limits exchanges to 200 text files and 4 MB. Imported file paths are validated and updates require confirmation. Deleting files is not supported by the patch importer.

This version uses a file-exchange workflow. It does not sign in to a ChatGPT account or call the OpenAI API directly.

## Android builds
The current APK build pipeline still uses the existing CI workflow. Removing that build dependency requires a separate, tested Android build runner; this is not yet included in 0.3.0.

## Run
```bash
npm install
npx expo start
```


## Version 0.3.2 — Direct AI assistant
- Adds an in-app OpenAI API chat to the AI Bridge.
- Reads selected project's non-secret text files as context (up to 60 KB).
- Stores the user-provided API key in Android secure storage (Expo SecureStore).
- API usage is billed separately from ChatGPT subscriptions. A server-side proxy is recommended before production use.
- The assistant proposes code; it does not silently modify project files. Existing reviewed patch import remains available.
