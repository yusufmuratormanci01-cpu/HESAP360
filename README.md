# ATOLYE360

ATOLYE360 is a local-first Android development workshop.

## Version 0.5.0
- Local project catalog and source editor
- JSON project backup and restore
- AI workspace file exchange without a GitHub token
- Local version history and restore points
- Android build center with APK/AAB target selection, source preflight checks, and exportable build request bundles
- Build request history stored on-device

## Build center status
The build center validates basic project metadata and prepares an `ATOLYE360_BUILD_REQUEST_V1` JSON package. It excludes secrets, dependencies, binaries and generated build outputs. It does not compile an APK/AAB. A separate authenticated build worker is still required to execute the request and return signed artifacts. The worker must be designed with isolated jobs, short-lived credentials, resource limits, artifact storage and explicit signing-key protection.

## Independence roadmap
The current source project still uses Expo libraries and configuration. The build worker and migration away from Expo runtime have not yet been implemented. No APK/AAB build is claimed complete by this version.
