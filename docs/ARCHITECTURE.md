# Architecture

## Request path

1. A client sends an event with a workspace API key and an idempotency key.
2. The API authenticates the key, checks its `publish` permission and validates the event body.
3. A PostgreSQL transaction stores the event, creates one delivery for each enabled matching destination and inserts corresponding outbox rows.
4. The outbox dispatcher claims pending rows with `FOR UPDATE SKIP LOCKED` and publishes delivery jobs to BullMQ.
5. A worker claims a due delivery, records an attempt and sends the signed HTTP request.
6. A successful 2xx response marks the delivery delivered. Transient failures are scheduled for retry. Exhausted or permanent failures go to the dead-letter state.

## Why the outbox exists

Writing an event and publishing a queue job are two different systems. A process can stop between those actions. The outbox row is committed in the same transaction as the event and delivery, so a later dispatcher can publish work that was not sent to Redis during the original request.

Queue jobs may be delivered more than once. The database state transition is the final guard against processing a completed delivery again.

## Delivery guarantees

The system aims for at-least-once delivery, not exactly-once delivery. A worker can send a request successfully and stop before it records the response. The lease recovery process may then retry it. Receivers must therefore make their operation idempotent using `X-Delivery-Id`.

## Workspace boundaries

Every data query made on behalf of an API key is scoped to its workspace. Composite foreign keys prevent a delivery from referencing an event or destination belonging to another workspace. API permissions are checked on the server, not trusted from request input.

## Outbound request safety

Destination registration rejects non-HTTPS URLs, IP literals, credentials, non-standard ports and hostnames associated with local networks. DNS answers are checked again when a delivery runs. The HTTPS client pins the socket lookup to one of those checked addresses while retaining the original hostname for TLS verification. Redirects are not followed.

This is one layer of defence. A production deployment should additionally restrict worker egress at the network layer and monitor destination changes.
