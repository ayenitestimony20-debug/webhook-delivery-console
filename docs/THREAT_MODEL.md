# Threat model — Webhook Delivery Console

## Assets and trust boundaries

Assets: customer event payloads, destination URLs, API keys, endpoint signing secrets, delivery attempt history and queue state. Trust boundaries: external client to API; API to PostgreSQL; API/worker to Redis; delivery worker to customer-controlled internet destinations; deployment environment to signing/encryption key material.

## STRIDE threats and controls

| Threat | Example | Current mitigation | Residual risk |
|---|---|---|---|
| Spoofing | Stolen API key publishes events | Hashed keys, pepper, scopes and one-time key display | No end-user identity, MFA or self-service revocation UI for teams |
| Tampering | Retry changes the event associated with an idempotency key | Request hashing and conflict on changed payload; transactional outbox | Need broader adversarial API tests |
| Repudiation | Customer disputes an attempted delivery | Durable event and attempt history | Retention policy and tamper-evident audit controls are not implemented |
| Information disclosure | Secret exposed through API responses or logs | AES-256-GCM at rest; destination API omits secret; HMAC signatures | Key rotation, log review and secret scanning results need follow-up |
| Denial of service | Event flood or retry storm | Bounded retries and per-process rate limit | Shared quotas, queue back-pressure metrics and multi-replica limits not implemented |
| Elevation of privilege | Read-only key manages destinations | Narrow API key permission scopes | Complete route/permission matrix needs periodic review |
| SSRF | User registers an internal metadata or private-network endpoint | DNS policy, public-IP pinning and redirect blocking | Egress firewall rules and independent DNS-rebinding testing remain |

## Verification focus

Existing unit tests cover API key permissions, destination URL policy, signature logic, delivery state and retry policy. PostgreSQL/Redis integration CI covers event persistence, transactional outbox, idempotency and workspace isolation. These checks do not replace DAST or independent penetration testing.
