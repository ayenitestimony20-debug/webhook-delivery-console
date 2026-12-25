# Security verification record

This is a control review and test inventory, not a penetration-test report or a claim of OWASP ASVS compliance. References: OWASP ASVS 5.0 and OWASP API Security Top 10 (2023).

## Implemented controls and existing evidence

| Area | Implementation | Evidence / limitation |
|---|---|---|
| API key authentication | Workspace-scoped API keys are hashed with a server-side pepper; keys carry separate publish, read and destination-management permissions. | Unit tests cover scopes and key validation; the dashboard uses a dedicated full-permission key. There is no human user/session system or MFA. |
| Event idempotency | Client idempotency keys and request payload identity prevent duplicate event creation on retries. | Integration tests cover persistence, idempotency and workspace isolation against PostgreSQL and Redis. |
| Secret protection | Destination signing secrets are encrypted at rest using AES-256-GCM; signatures use HMAC-SHA256. | Unit tests cover encryption round trips and signature verification. Key rotation workflow is not implemented. |
| SSRF controls | Destination URL validation rejects private/reserved addresses; the HTTP client pins the validated public address and blocks redirects. | URL policy tests cover prohibited addresses. This does not replace network-level egress controls or an independent DNS-rebinding assessment. |
| Delivery reliability | Transactional outbox, Redis/BullMQ workers, bounded retries and delivery attempt records. | Unit + integration CI passed on the published Project 01 revision. At-least-once delivery means receivers still need idempotency. |
| Abuse controls | In-memory, per-process rate limiting. | Not suitable as a distributed quota system; multi-replica production deployment needs a shared store. |
| Source/dependency analysis | CodeQL, npm audit and Gitleaks workflows added to this branch. | Workflows must run on GitHub and findings must be triaged before scans are described as passed. |

## OWASP API risk mapping

- API1 Broken Object Level Authorization: workspace context is derived from the validated API key; service reads and writes are scoped to that workspace. Integration tests cover workspace isolation.
- API2 Broken Authentication: key hashes and peppered lookup are implemented. Human account authentication, MFA and session rotation are not part of this application.
- API3 Broken Object Property Level Authorization: Zod schemas validate request shapes; a complete field-level authorization review remains necessary.
- API4 Unrestricted Resource Consumption: per-process rate limiting exists, but shared quotas and resource budgets do not.
- API5 Broken Function Level Authorization: key permissions gate publishing, reading and destination management.
- API7 SSRF: outbound destination policy and DNS-pinned HTTP requests are implemented and unit tested.
- API10 Unsafe Consumption of APIs: external webhook targets are treated as untrusted endpoints and validated before delivery; redirect following is disabled.

## Remaining before stronger security claims

Run the new CodeQL, npm audit and Gitleaks workflows; review and remediate findings; add shared rate limiting, key rotation and a human identity/session layer if the product scope expands; test network egress controls; conduct authenticated DAST and manual API testing; and commission an independent penetration test before any production security assurance claim.
