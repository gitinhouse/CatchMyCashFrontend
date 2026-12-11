# Test submissions (simulation mode)

Admin → **Test Submissions** sends real claims filed under the name **John Doe**
to the claim automation, one at a time or in bulk, and records every answer and
report so the whole submission process can be checked without filing anything.
This page is the contract between this app and the automation running on the
Windows machine.

## What the automation receives

`POST {TEST_SUBMISSION_AUTOMATION_URL or EXTENSION_URL}/api/claim-submission`

The body is exactly what the live claim form sends (the same builder,
`src/app/lib/claimSubmissionPayload.js`), filled from the John Doe claim as it
is stored: `userId`, `property_ids`, `form_data` (name, SSN, date of birth,
phone, address…), `max_concurrent`, `max_search_pages`, `post_click_wait_secs`,
`enable_document_upload`, `claim_id_override` and `documents_to_upload`. On top
of that, every test carries:

```json
{
  "simulation": true,
  "test_mode": true,
  "test_run_id": "tsr_6b128fb9ea53d435bfbd8b88",
  "test_run": {
    "run_id": "tsr_6b128fb9ea53d435bfbd8b88",
    "job_id": "6b128fb7ea53d435bfbd8a76",
    "job_number": "TS-261204-8318EC",
    "sequence": 3,
    "total": 12,
    "source_case_id": "CM-2026-900001",
    "notify_url": "https://<this app>/api/test-submissions/notify",
    "simulation": true,
    "stop_before_submit": true
  }
}
```

- `documents_to_upload` lists the claim's stored documents as
  `{ "key", "url", "filename", "type" }`, the same entries
  `/api/document-upload` uses. Storage links are signed for 24 hours.
  `enable_document_upload` is `true` when there is at least one. The admin can
  switch documents off for a test.
- A document whose link cannot be made is left out and shown on the
  submission's page with the reason.

## What the automation must do when `simulation` is true

1. Do every step of a real submission: search, claimant form, document uploads.
   **Stop before clicking the final Submit.**
2. Write nothing to the live claim records and email no one. Reports go to
   `test_run.notify_url` (below), not into the normal claim flow.
3. Say so in the answer: include `"simulation": true` in the JSON reply to
   `/api/claim-submission`. The first submission of every job is sent alone. If
   neither its answer nor an earlier report for it carries
   `"simulation": true`, the job pauses until an admin checks and continues it.

Answer within a few seconds and run the browser steps afterwards:
`{ "simulation": true, "task_id": "T-123", "status": "queued" }`. The answer
has to start within 5 minutes or the request fails, and an error page from the
web server in front of the automation (an HTTP 503 page, for example) counts
as no answer. Answer errors in JSON too.

A run that finishes well inside that time may answer with its result instead,
as in production:

```json
{
  "simulation": true,
  "task_id": "T-123",
  "status": "completed",
  "results": [
    { "property_id": "910000001", "success": true, "message": "All steps done; stopped before the final Submit." }
  ],
  "succeeded": 1,
  "failed": 0
}
```

## Reports

`POST {test_run.notify_url}` with a JSON object, to that address exactly: this
site's `http://` and `www.` addresses answer with a 301 redirect, which most
HTTP clients follow as a GET without the body. Identify the run by
`test_run_id`, or by the `task_id` the automation answered with:

```json
{ "test_run_id": "tsr_…", "status": "processing", "stage": "documents_uploaded", "message": "2 documents uploaded", "simulation": true }
```

```json
{ "test_run_id": "tsr_…", "status": "stopped_before_submit", "stage": "stopped_before_submit", "final": true, "simulation": true, "message": "All steps done; stopped before the final Submit." }
```

```json
{ "test_run_id": "tsr_…", "status": "failed", "error_type": "technical_failure", "error_code": "CAPTCHA", "message": "The captcha could not be solved." }
```

- **Optional fields:** `stage`, `message`, `property_id` (or a `properties`
  list of `{ "property_id", "claim_id" }`), `claim_id`, `error_type`,
  `error_code`, `simulation` and `final`.
- **Per-property outcomes.** Send one report per property, with its
  `property_id` and its own `success` or `status`. A report without
  `property_id` applies its outcome to every property still open. A `results`
  list inside a report is stored but not scored.
- **Status words that pass a run:** success, succeeded, completed, done,
  passed, ok, simulated, simulation_complete, ready_to_submit,
  stopped_before_submit.
- **Status words that fail a run:** failed, error, rejected, aborted,
  cancelled, timeout, timed_out, not_found.
- **Anything else** (queued, processing, uploading, …) is progress.
- **Possible filing.** The status `submitted` or `filed`, or a message like
  "Claim 12345 filed", is treated as a possible real filing. The run is
  flagged and the job pauses.
- **Responses:** `200 { ok, test_run_id, sequence, run_status }`, `404` for an
  unknown run, `400` when the body is not a JSON object, and `401` when
  `TEST_SUBMISSION_WEBHOOK_SECRET` is set and the `X-Test-Submission-Secret`
  header is missing or wrong.
- **The old webhook.** A report sent to the old `/api/webhook` that carries a
  valid `test_run_id` is recorded on the test run instead. It sends no email
  and changes no claim.
- **Late reports.** A report that arrives after the app stopped waiting still
  updates the run.

## Outcomes

| Status | Meaning |
| --- | --- |
| Passed | Every property went through. |
| Partly passed | Some properties went through, some failed. |
| Failed | The automation answered or reported a failure, or refused the request with a reason (for example a validation error on `phone1`). |
| No answer | No usable answer. The connection failed, took longer than `TEST_SUBMISSION_TIMEOUT_SECONDS`, returned an HTTP error without a reason, or returned a web page instead of JSON. |
| Timed out | Accepted, but no final report arrived within the job's wait time (5 minutes to 4 hours, chosen when starting). |
| Cancelled | Not sent: the job was cancelled first. |

## Safety checks in the app

- **Simulation confirmation.** Starting a job, and continuing a paused one,
  require the admin to confirm that simulation mode is on in the automation.
- **First submission alone.** The first submission waits for the
  automation's confirmation of simulation mode, as described above.
- **Filed claims pause the job.** A reported filing pauses the job.
- **One job at a time.** Only one job can be sending at a time.
- **John Doe claims only.** Only claims whose legal name is John Doe can be
  used. This is checked again just before each submission is built.
- **No personal data stored.** The stored copy of each request has the SSN
  masked and document links shortened.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `TEST_SUBMISSION_AUTOMATION_URL` | `EXTENSION_URL` | Where tests are sent. |
| `TEST_SUBMISSION_NOTIFY_URL` | this app's address + `/api/test-submissions/notify` | Set it when the Windows machine reaches this app at a different address. |
| `TEST_SUBMISSION_TIMEOUT_SECONDS` | `600` | How long to wait for the answer to `/api/claim-submission`. |
| `TEST_SUBMISSION_WEBHOOK_SECRET` | unset | When set, reports must send it in `X-Test-Submission-Secret`. |
