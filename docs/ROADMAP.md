# Roadmap

## Current release

- [x] Workspace API keys and permission checks
- [x] Event ingestion with idempotency
- [x] Transactional outbox
- [x] Destination registration and secret encryption
- [x] Signed webhook requests
- [x] Bounded retries, `Retry-After` handling and dead-letter state
- [x] URL validation and pinned outbound address lookup
- [x] Workspace-scoped event history and keyset pagination
- [x] Delivery attempt history
- [x] API-key dashboard for events, destinations and event publishing
- [x] Unit coverage for authentication, delivery rules, URL policy, cursors, encryption and signatures
- [ ] PostgreSQL/Redis integration run in CI
- [ ] Full type-check and production build on Node.js 24
- [ ] Live deployment and end-to-end verification

## Next

- [ ] Destination pause, edit and delete operations
- [ ] Dead-letter replay and cancellation
- [ ] API-key creation, rotation and revocation UI
- [ ] Per-workspace quotas and usage metrics
- [ ] Structured logs, metrics and tracing
- [ ] Database retention and archival policy
- [ ] Load tests and failure-injection tests
- [ ] External security review and outbound egress policy
