# Release records and rollback

Every successful production release, and every successful rollback, archives a small record with its build:
the commit and the image digest. A rollback names an earlier successful delivery build, takes the digest from
that build's record and deploys it, so it never relies on an image tag that can be moved to other content.

| What | Where |
|---|---|
| Record | `release-record-<component>.json`, archived by the build (`archiveArtifacts`, with fingerprint) |
| Fields | `commit` (40 characters), `digest` (`sha256:...`), `deployedAt` (UTC), `action` (`release` or `rollback`), `buildUrl`, `testsCommit` (commit of the tests that checked the version; records before 2026-11-26 and UI and proxy rollbacks, which run no test code, have none), `previousRevision` (API only: the commit production ran just before this build switched traffic, which stays on the idle instance; left out when it could not be read, and in records written before the fast-rollback check), `previousDigest` (the image digest of that version, when a record names it; a fast rollback to that version is recorded with it) |
| Written by | the delivery jobs `shelter-cd`, `shelter-cd-ui`, `shelter-cd-proxy` after the production release and its verification; the rollback jobs after a successful rollback |
| Read by | the rollback jobs (`TARGET_BUILD` = number of a delivery build, copied with `copyArtifacts`) and the automatic restore after a failed release or rollback (last successful build of the delivery or rollback job) |
| Code | `jenkins/render.groovy` (`recordRelease`, `releaseFromBuild`, `imageForRevision`), `jenkins/release-record.js` |

The delivery builds are named `#<number> <7-character commit>`, so the build list shows which version each one
delivered, and a rollback is started with the number of the build to go back to
(`shelter-rollback-proxy`, `TARGET_BUILD` = `7`).

## Revision of the tests

The pipeline code (Jenkinsfiles, `render.groovy`, `release-record.js`) comes from the top of `main`. The tests that
check an image (`StagingSmokeTest` of the API and the end-to-end tests in `e2e/`) come from the commit of the image,
extracted into `tests-rev/` of the workspace, so a release is checked by the tests that belong to it. A change of
`e2e/` on `main` is a new release candidate of all three components (`Jenkinsfile.ci`): their images are built for
that commit and delivered with its tests, like a change of their code. `TESTS_COMMIT` is the exception: to check an
image that was already built with other tests of `main` without building a new one, start the delivery by hand with
the same `GIT_COMMIT_FULL` and `IMAGE_DIGEST` and with `TESTS_COMMIT` = that commit; the build description and the
release record then name it. The API rollback runs the smoke tests of the
version it goes back to.

## Rules and limits

- Only a build that completed a successful production release has a record, so only such a build can be chosen.
  A build that failed, was rolled back automatically or was never approved has none.
- The fast path of the API rollback (no `TARGET_BUILD`) only switches traffic to the idle instance, and only
  when that instance runs the `previousRevision` of the newest record of the last successful delivery or
  rollback build. After a failed delivery the idle instance may hold the version that failed; it has no
  record, so the revisions differ and the rollback stops before the approval and asks for `TARGET_BUILD`. It
  also stops when the newest record has no `previousRevision`. The check is repeated after the approval.
  A successful fast rollback is recorded with the `previousDigest` of that record; a record without it (written
  before the field was added) leaves the rollback unrecorded, and the log says WARNING.
- If the record cannot be archived the release stays live and the build becomes UNSTABLE.
- A delivery always goes by digest: `IMAGE_DIGEST` is required and the image must carry a valid signature,
  so there is no release by tag (and so no release without a record).
- The records live in the Jenkins history, so they are exactly as durable as the Jenkins home volume
  (`jenkins_home`). Until that volume is backed up outside the server, losing it loses the records.
- Build history is kept by `buildDiscarder`: delivery jobs 100 builds (records included), rollback jobs 30,
  CI 30 builds per branch (artifacts of the last 10). A release older than that cannot be chosen any more.
- The automatic restore after a failed release finds the previous digest in the last successful delivery or
  rollback build. If production is not what that build recorded (for example it was changed by hand), the
  image is taken by tag and the log says WARNING.
- A digest only works while the image exists on Docker Hub; do not delete images of releases you may restore.
- Permission to copy artifacts: the delivery and rollback jobs allow each other with `copyArtifactPermission`
  in their Jenkinsfiles. Job DSL rewrites the job configuration when the controller starts, so a job may lose
  that property until it has run once again. If a rollback fails with a message about the project or its
  permissions, run the delivery job once (or check the permission in the job's configuration).

## History

The records were first kept as JSON files on a git branch (`releases`), written with a deploy key. That was
replaced by the records in the Jenkins builds, which is the usual Jenkins practice and needs no extra secret;
the branch, its deploy key and its host key file were removed on 2026-11-14.

## Restore events

An automatic rollback after a failed check on production (the catch block of the production stage of
`Jenkinsfile.cd`, `Jenkinsfile.cd.ui` and `Jenkinsfile.cd.proxy`) archives one more file with its build,
`restore-event-<component>.json`: `commit`, `detectedAt` (UTC, when the check failed), `restoredAt` (UTC, when
the previous version served again, after its verification), `testRollback` and `buildUrl`. It is not a release
record and no rollback reads it; the delivery metrics (`jenkins/dora.py`) read it as the time to restore.
A rollback that did not restore the previous version writes no event, and a failure to write it is only
reported in the log.
