# Webhook Delivery Console

[![CI](https://github.com/ayenitestimony20-debug/webhook-delivery-console/actions/workflows/ci.yml/badge.svg)](https://github.com/ayenitestimony20-debug/webhook-delivery-console/actions/workflows/ci.yml)

A webhook delivery service for applications that need to notify external systems reliably. A client publishes an event once; the service records it, matches it to subscribed destinations, and delivers it asynchronously with signed requests, bounded retries and an attempt history.

## What it does

- Issues workspace-scoped API keys with separate publish, read and destination-management permissions.
- Accepts events with idempotency keys, so a retried request does not create duplicate work.
- Writes the event and its outbox records in one PostgreSQL transaction.
- Dispatches delivery work through Redis and BullMQ.
- Stores destination signing secrets encrypted at rest.
- Signs outbound requests using HMAC-SHA256.
- Records delivery attempts, schedules retries and marks exhausted deliveries as failed.
- Exposes a dashboard for inspecting events, destinations and delivery attempts.

Outbound destinations are checked against private and reserved network ranges, and the HTTP client pins the resolved public address for the request. This reduces common SSRF and DNS-rebinding risks; production deployments should still apply network-level egress restrictions.

## Stack

- Node.js 24 and TypeScript
- Express 5 and Zod
- PostgreSQL 17
- Redis and BullMQ
- Docker Compose
- Node's test runner

## Verification

The main-branch GitHub Actions run on 29 December 2026 passed all configured checks:

- Unit tests
- PostgreSQL and Redis integration test
- Strict TypeScript type-check
- Production TypeScript build
- Dashboard JavaScript syntax check
- Docker image build

[Main-branch CI run](https://github.com/ayenitestimony20-debug/webhook-delivery-console/actions/runs/52517861480)

The integration test exercises event persistence, outbox creation, idempotency and workspace isolation against real PostgreSQL and Redis services.

This repository has a reproducible build and passing CI. It has **not** yet been externally deployed, load-tested or independently penetration-tested, so it should not be represented as a production-hosted service.

## Run locally

Requirements: Node.js 24+, npm and Docker with the Compose plugin.

Create an environment file:

```sh
cp .env.example .env
```

Generate two independent secrets:

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Set the first value as `API_KEY_PEPPER` and the second as `ENDPOINT_SECRET_ENCRYPTION_KEY` in `.env`.

Start PostgreSQL and Redis, then install the locked dependencies:

```sh
docker compose up -d
npm ci
```

Create a workspace and its API keys:

```sh
npm run bootstrap -- "Local workspace" local-workspace
```

The command prints four API keys once: three narrowly scoped service keys and one full-permission dashboard key. Save them in a password manager. Only hashes are stored, so the keys cannot be retrieved later.

Start the API and worker:

```sh
npm run dev
```

The API and dashboard are served from `http://localhost:4100`. Connect with the dashboard key. The key stays in browser memory and is cleared on refresh or disconnect. Check the service and its dependencies with:

```sh
curl http://localhost:4100/health
```

## Publish an event

Use the publish key printed during bootstrap:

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

The signing secret is encrypted before storage and is never returned by the destination API.

## Verify a delivery

Each webhook request includes:

- `X-Event-Id`
- `X-Delivery-Id`
- `X-Webhook-Timestamp`
- `X-Webhook-Signature`

The signature is HMAC-SHA256 over `<timestamp>.<raw request body>`. Receivers should verify the signature against the exact raw body and reject timestamps outside their replay window. Delivery is at-least-once, so receivers should use the stable delivery ID for their own idempotency handling.

## Run checks

```sh
npm test
npm run test:integration
npm run typecheck
npm run build
```

The integration suite requires PostgreSQL and Redis. Start them with Docker Compose before running it.

## Security verification

The main-branch security workflow passed on 29 December 2026: CodeQL (TypeScript), `npm audit --audit-level=high` and Gitleaks all completed successfully. [Main-branch security run](https://github.com/ayenitestimony20-debug/webhook-delivery-console/actions/runs/52517861520).

The Gitleaks configuration contains a narrowly scoped exception for one deterministic, non-production test encryption key in historical CI workflow revisions. The current CI generates fresh ephemeral test credentials on every run; the allowlist matches only that exact key line in the two historical workflow paths.

See [Security verification](docs/SECURITY_VERIFICATION.md) for the implemented controls, evidence boundaries and remaining work, and [Threat model](docs/THREAT_MODEL.md) for STRIDE assets, trust boundaries and residual risks.

Passing these automated checks is not a penetration test, a certification, or a claim of OWASP ASVS compliance. Manual API testing, DAST, production network controls and an independent penetration test remain outstanding.

## Current limitations

- The dashboard uses a workspace API key; there is no user-account system, team management or multi-factor sign-in. Do not expose it publicly without adding an identity layer and session controls.
- Destination pause, edit and delete actions are not implemented yet.
- The rate limiter is in-memory and per process. Multiple API replicas need a shared store and per-workspace quotas.
- There is no delivery replay screen or configurable retention policy.
- Network-level egress restrictions are still recommended as a second SSRF defence.
- External deployment, load testing and independent penetration testing remain outstanding.
