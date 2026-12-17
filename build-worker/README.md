# ATOLYE360 Build Worker

A self-hosted Android build service. It receives an `ATOLYE360_BUILD_REQUEST_V1` JSON request, runs an isolated Expo prebuild + Gradle build in a per-job directory, and exposes job status and artifact download endpoints.

## Important limitations

- This is an early worker implementation, not yet deployed or security-audited.
- APK profile produces a debug APK suitable for installation/testing, not a Play Store release.
- AAB profile runs the Gradle release bundle task. A production Play Store AAB requires a protected release keystore and signing configuration; this starter does not provision or inject signing credentials.
- The worker runs untrusted project lifecycle scripts during npm install. Deploy it in a disposable, isolated VM/container with no access to personal files, cloud metadata, or other secrets. Do not run it on a personal computer or a server that contains unrelated credentials.
- Jobs are held in memory; a restart loses status metadata. Artifacts remain in the job directory until the host deletes them. Add persistent job storage, retention cleanup, rate limits, network egress controls and stronger sandboxing before public exposure.

## Run with Docker

Generate a long random token (at least 32 characters), then:

```bash
export ATOLYE360_WORKER_TOKEN="$(openssl rand -hex 32)"
docker build -t atolye360-build-worker ./build-worker
docker run --rm -p 8787:8787 \
  -e ATOLYE360_WORKER_TOKEN="$ATOLYE360_WORKER_TOKEN" \
  -v atolye360-build-jobs:/srv/worker/jobs \
  atolye360-build-worker
```

Place it behind HTTPS before connecting a mobile app. Never embed the worker token in a public app binary; a production mobile integration needs short-lived per-user credentials issued by an authenticated backend.

## API

All endpoints require `Authorization: Bearer <token>`.

- `GET /health`
- `POST /v1/builds` with an `ATOLYE360_BUILD_REQUEST_V1` JSON body. Returns HTTP 202 and a job id.
- `GET /v1/builds/:id` to poll status.
- `GET /v1/builds/:id/artifact` to download a completed artifact.

Only one build runs at a time. Requests are limited to 400 text files and 15 MB total source content.
