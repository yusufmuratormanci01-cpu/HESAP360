# ATÖLYE360 AI Bridge — v0.2.0

This release adds the first secure GitHub connection layer.

## What is included
- A dedicated **AI Köprü** screen in the ATÖLYE360 app.
- Fine-grained GitHub Personal Access Token entry.
- Encrypted on-device token storage using Expo SecureStore.
- Repository connection verification against the GitHub REST API.
- Saved repository and default branch metadata.
- Explicit removal of the locally stored connection.

## Required token permissions
Create a fine-grained token restricted to the single target repository:
- Metadata: Read-only
- Contents: Read and write

Do not paste the token into ChatGPT messages. Enter it only inside ATÖLYE360.

## Important boundary
This is the connection and credential-storage foundation. It does **not** yet synchronize local project files automatically. The next implementation step is a reviewed pull/push workflow that:
1. Imports repository files into a selected ATÖLYE360 project.
2. Shows a diff before any upload.
3. Pushes only user-approved changes to a dedicated branch.
4. Keeps the repository's default branch protected from direct writes.

ChatGPT can work on the same GitHub repository through the user's separately connected GitHub integration. The app's token remains on-device and is not shared with ChatGPT.

## Build
- Expo SDK 54
- Android version 0.2.0
- Android versionCode 3
