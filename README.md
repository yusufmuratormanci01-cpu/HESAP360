# ATOLYE360

Local-first Android development workshop.

## Version 0.6.0
- On-device project catalog, source editor, backups and restore points
- ChatGPT workspace file exchange without a GitHub token
- Build Center prepares validated Android APK/AAB build requests
- New self-hosted build worker foundation under `build-worker/`

## Build worker status
The worker is a self-hosted Node service packaged with Docker. It accepts authenticated build requests, validates source paths and size limits, runs Expo prebuild and Gradle in a per-job workspace, and exposes job status and artifact download routes.

It is not deployed, connected to the mobile app, or security-audited. The worker executes project dependency lifecycle scripts, so it must run in a disposable, isolated environment with HTTPS, resource limits, restricted network access, no unrelated credentials, persistent job handling and artifact retention controls.

The APK profile currently produces a debug APK for testing. The AAB profile runs the release bundle task but does not configure a protected Play Store signing key; production AAB signing is a separate required milestone. No successful APK/AAB build is claimed.

See `build-worker/README.md` for setup and API details.
