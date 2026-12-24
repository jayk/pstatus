---
2026-08-21 DONE: Finish token refresh endpoint. ETA:3h type:code needs:api-review done:2026-12-16

Waiting for the auth team to confirm the refresh token expiry rule.

Relevant branch: `feature/token-refresh`.

---
2026-08-21 TODO: Add rate-limit tests for login flow. ETA:1.5h type:test priority:high

- [ ] Add the happy-path test.
- [ ] Add the burst traffic test.
- [ ] Add the lockout assertion.

---
2026-08-19 CHECKLIST: API hardening type:code

- [x] Stabilize the health check responses.
  - [x] Return a consistent JSON shape.
  - [x] Add uptime to the response.

- [W] Replace the legacy request parser.
  - [x] Audit the old parser.
  - [ ] Add the streaming parser.
  - [ ] Add regression tests.

- [B] Roll out signed webhooks.
  - [ ] Get the shared secret from operations.
  - [ ] Verify the HMAC in middleware.
