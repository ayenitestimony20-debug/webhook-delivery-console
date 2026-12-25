# Webhook Delivery Console

A webhook delivery service for applications that need to notify external systems reliably. A client publishes an event once; the service records it, matches it to subscribed destinations, and delivers it asynchronously with signed requests, bounded retries and an attempt history.

This is a production-minded portfolio project. It is not presented as a hosted service or production-ready product yet.

## Current status

The first implementation includes:

- Workspace-scoped API keys with separate publish, read and destination-management permissions.
- Event ingestion with idempotency keys.
- PostgreSQL transactions and an outbox record created alongside each delivery.
- Destination registration with encrypted signing secrets.
- DNS checks and pinned outbound connections to reduce SSRF and DNS-rebinding risk.
- Signed webhook requests, delivery attempts, retry scheduling and dead-letter state.
- Docker Compose services for PostgreSQL and Redis.
- A responsive workspace dashboard for event inspection, destination management and event publishing.
- Unit tests for API keys, delivery rules, signatures, URL policy and secret encryption.

The API and worker still need a full integration run against PostgreSQL and Redis, external deployment, load testing and an operational review before this should be described as production-ready.

## Stack

- Node.js 24 and TypeScript
- Express 5
- PostgreSQL 17
- Redis and BullMQ
- Zod for request validation
- Docker Compose
- Node's built-in test runner

## Run locally

Requirements: Node.js 24+, npm and Docker with the Compose plugin.

Copy the environment template:

```sh
cp .env.example .env
```

Generate two independent secrets:

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Use the first value for `API_KEY_PEPPER` and the second for `ENDPOINT_SECRET_ENCRYPTION_KEY` in `.env`.

Start PostgreSQL and Redis, then install dependencies:

```sh
docker compose up -d
npm install
```

Create the initial workspace and API keys:

```sh
npm run bootstrap -- "Local workspace" local-workspace
```

The command prints four API keys once: three narrowly scoped service keys and one full-permission dashboard key. Save them in a password manager. They are stored as hashes and cannot be retrieved later.

Start the API and delivery worker:

```sh
npm run dev
```

The API and dashboard are served from `http://localhost:4100`. Open that address and connect with the dashboard key. The key remains in browser memory only; refresh or disconnect to clear it. The health endpoint checks both PostgreSQL and Redis:

```sh
curl http://localhost:4100/health
```

## Publish an event

Use the publish key printed by the bootstrap command:

```sh
curl -X POST http://localhost:4100/v1/events \
  -H "Authorization: Bearer $PUBLISH_KEY" \
  -H "Idempotency-Key: order-8472-created" \
  -H "Content-Type: application/json" \
  -d '{"type":"order.created","data":{"orderId":"8472","total":12500}}'
```

A newly accepted event returns `202`. Repeating the same key with the same event returns the original event; reusing that key with different data returns `409`.

## Register a destination

Use the manage key. Destination URLs must use HTTPS and resolve exclusively to public addresses. Localhost receivers are deliberately not accepted by the external API.

```sh
curl -X POST http://localhost:4100/v1/destinations \
  -H "Authorization: Bearer $MANAGE_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"Order processor","url":"https://receiver.example.com/webhooks","secret":"replace-with-a-long-random-secret-value","eventTypes":["order.created"]}'
```

The signing secret is encrypted before it is stored. It is never returned by the destination API.

## Delivery verification

Each webhook request includes:

- `X-Event-Id`
- `X-Delivery-Id`
- `X-Webhook-Timestamp`
- `X-Webhook-Signature`

The signature is HMAC-SHA256 over `<timestamp>.<raw request body>`. Receivers should verify the signature against the exact raw body and reject timestamps outside their replay window. Delivery is at-least-once: receivers should use the stable delivery ID for their own idempotency handling.

## Tests

```sh
npm test
npm run typecheck
npm run build
```

The pure domain tests run without external services. With PostgreSQL and Redis running, execute `RUN_DB_TESTS=1 npm run test:integration` to verify event persistence, idempotency, workspace isolation and outbox creation.

## Known limitations

- The dashboard is a private API-key interface, not a user-account or multi-factor authentication system. Do not expose it publicly without adding a proper identity layer and session controls.
- No team-member management or web-based sign-in.
- No destination pause/edit/delete endpoints yet.
- The current rate limiter uses in-memory storage and is per process; use a shared store and per-workspace quotas before running multiple API replicas.
- No delivery replay screen or retention policy.
- DNS checks and pinned request lookup reduce SSRF risk, but production deployment should also enforce network egress restrictions.
- No live PostgreSQL/Redis integration or load test has been completed in this environment.
