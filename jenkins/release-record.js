#!/usr/bin/env node
// Release records of the delivery pipelines. A record is one small JSON file that a build archives
// (archiveArtifacts); a rollback copies it from the build it is asked to go back to (copyArtifacts).
// Used by jenkins/render.groovy. Kept as a script (not Groovy) so it can be run and tested outside Jenkins.
//
//   entry <commit> <digest> <deployedAt> <buildUrl> [action] [testsCommit] [previousRevision] [previousDigest]
//                                                              print one record (validated);
//                                                              action is release (default) or rollback;
//                                                              testsCommit is the commit of the tests that
//                                                              checked it (left out when empty);
//                                                              previousRevision is the commit production ran
//                                                              just before this release or rollback switched
//                                                              traffic, the version left on the idle instance
//                                                              (left out when empty or unknown);
//                                                              previousDigest is the image digest of that version
//                                                              (left out when empty)
//   get   <file> <commit|digest>                               print one field of a record (validated)
//   previous <file>...                                         print previousRevision and previousDigest of the
//                                                              newest of these records (by deployedAt), separated
//                                                              by a space; a field the record lacks is printed
//                                                              as - (so the line always has two words)
//   restore <commit> <detectedAt> <restoredAt> <buildUrl> <test>  print one restore event (validated):
//                                                              an automatic rollback, from the failed check
//                                                              to the previous version serving again;
//                                                              test is true for a deliberate rollback
'use strict';
const fs = require('fs');

const DIGEST = /^sha256:[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const ACTIONS = ['release', 'rollback'];

function fail(message) {
  console.error(`release-record: ${message}`);
  process.exit(1);
}

function validate(record) {
  if (!record || !COMMIT.test(record.commit || '')) fail('commit must be a full 40-character hash');
  if (!DIGEST.test(record.digest || '')) fail('digest must look like sha256:<64 hex characters>');
  if (!TIME.test(record.deployedAt || '')) fail('deployedAt must look like 2026-11-13T18:30:00Z');
  if (!ACTIONS.includes(record.action)) fail('action must be release or rollback');
  // Records written before 2026-11-26 have no testsCommit; when it is there, it must be a full hash.
  if (record.testsCommit !== undefined && !COMMIT.test(record.testsCommit)) {
    fail('testsCommit must be a full 40-character hash');
  }
  // Records written before the fast-rollback check was added have no previousRevision.
  if (record.previousRevision !== undefined && !COMMIT.test(record.previousRevision)) {
    fail('previousRevision must be a full 40-character hash');
  }
  if (record.previousDigest !== undefined && !DIGEST.test(record.previousDigest)) {
    fail('previousDigest must look like sha256:<64 hex characters>');
  }
  if (record.previousDigest !== undefined && record.previousRevision === undefined) {
    fail('previousDigest needs previousRevision');
  }
  return record;
}

function readValid(file) {
  let record;
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail(`cannot read ${file}: ${e.message}`);
  }
  return validate(record);
}

const [command, ...args] = process.argv.slice(2);

if (command === 'entry') {
  const [commit, digest, deployedAt, buildUrl, action = 'release', testsCommit = '', previousRevision = '', previousDigest = ''] = args;
  const record = { commit, digest, deployedAt, action, buildUrl: buildUrl || '' };
  if (testsCommit) record.testsCommit = testsCommit;
  if (previousRevision) record.previousRevision = previousRevision;
  if (previousRevision && previousDigest) record.previousDigest = previousDigest;
  validate(record);
  process.stdout.write(JSON.stringify(record, null, 2) + '\n');
} else if (command === 'get') {
  const [file, field] = args;
  if (!['commit', 'digest'].includes(field)) fail('field must be commit or digest');
  process.stdout.write(readValid(file)[field] + '\n');
} else if (command === 'previous') {
  if (args.length === 0) fail('previous needs at least one record file');
  // deployedAt has one fixed format in UTC, so comparing the strings compares the times.
  const newest = args.map(readValid).reduce((a, b) => (b.deployedAt > a.deployedAt ? b : a));
  process.stdout.write(`${newest.previousRevision || '-'} ${newest.previousDigest || '-'}\n`);
} else if (command === 'restore') {
  const [commit, detectedAt, restoredAt, buildUrl, test] = args;
  if (!COMMIT.test(commit || '')) fail('commit must be a full 40-character hash');
  if (!TIME.test(detectedAt || '') || !TIME.test(restoredAt || '')) {
    fail('detectedAt and restoredAt must look like 2026-11-13T18:30:00Z');
  }
  if (restoredAt < detectedAt) fail('restoredAt must not be earlier than detectedAt');
  if (!['true', 'false'].includes(test)) fail('test must be true or false');
  const event = { commit, detectedAt, restoredAt, testRollback: test === 'true', buildUrl: buildUrl || '' };
  process.stdout.write(JSON.stringify(event, null, 2) + '\n');
} else {
  fail('usage: entry|get|previous|restore (see the comment at the top of the file)');
}
