# API reference

Base URL for local development: `http://localhost:4100`.

All protected routes use `Authorization: Bearer <api-key>`.

## Workspace identity

`GET /v1/keys/me`

Returns the authenticated key label, workspace identity and permissions. Any valid API key may call this route.

## Health

`GET /health`

Returns the status of PostgreSQL and Redis. A degraded response uses HTTP 503.

## Publish an event

`POST /v1/events`

Permission: `publish`

Headers:

- `Idempotency-Key`: required, 8–128 characters
- `Content-Type: application/json`

Body:

```json
{
  "type": "order.created",
  "data": {
    "orderId": "8472",
    "total": 12500
  }
}
```

A new event returns HTTP 202. An identical replay returns HTTP 200. Reusing an idempotency key with different content returns HTTP 409.

## List events

`GET /v1/events?limit=25&cursor=<opaque-cursor>`

Permission: `read`. Returns recent workspace events and delivery counts. `limit` is between 1 and 100; the optional cursor supports stable keyset pagination.

## Read an event

`GET /v1/events/:eventId`

Permission: `read`

Returns the event and its delivery states, attempt counts and most recent status information. The event must belong to the API key's workspace.

## Read delivery attempts

`GET /v1/deliveries/:deliveryId/attempts`

Permission: `read`. Returns the attempt timestamps, HTTP status, bounded response excerpt, error code and duration for a delivery in the authenticated workspace.

## Register a destination

`POST /v1/destinations`

Permission: `manage`

Body:

```json
{
  "name": "Order processor",
  "url": "https://receiver.example.com/webhooks",
  "secret": "a-long-random-signing-secret",
  "eventTypes": ["order.created"],
  "timeoutMs": 5000,
  "maxAttempts": 6
}
```

`secret`, `timeoutMs` and `maxAttempts` are validated. The secret is encrypted before it is stored and is not included in responses.

## List destinations

`GET /v1/destinations`

Permission: `read`

Returns destinations for the authenticated workspace without their signing secrets.
