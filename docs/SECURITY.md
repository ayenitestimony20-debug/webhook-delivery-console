# Security notes

## Secrets

- API keys are shown once and stored as HMAC-SHA256 digests using a server-side pepper.
- Destination signing secrets use AES-256-GCM with a fresh 96-bit nonce for each encryption.
- Keep `.env` out of version control. Use a secret manager for deployed environments.
- Back up the endpoint encryption key securely. Losing it makes stored destination secrets unreadable.

## API access

Keys have explicit `publish`, `read` or `manage` permissions. Keys should be scoped to the smallest set of operations required and revoked when no longer needed.

## Webhook destination controls

Destination URLs are accepted because customers need to register their own webhook receivers; this means a conventional fixed-host allowlist is not practical for this product. URLs are validated at registration and resolved again before delivery. The worker rejects DNS responses that include private, loopback, link-local, multicast, documentation or other special-use addresses. The request is pinned to a validated address to reduce DNS-rebinding exposure; TLS still verifies the requested hostname.

Do not treat application validation as a replacement for outbound firewall policy. In production, run workers in a network segment that cannot reach cloud metadata services, private control planes or internal databases.

## Logging

Do not log API keys, endpoint secrets or full request bodies. Delivery response excerpts are capped at 2 KB. Review retention and redaction policy before production deployment.

## Remaining security work

- add automated dependency and container scanning
- add per-workspace quotas and abuse controls
- add key rotation and revocation endpoints
- verify DNS pinning and TLS behaviour in integration tests
- add egress firewall rules in the deployment environment
- conduct an independent API authorization and concurrency review
