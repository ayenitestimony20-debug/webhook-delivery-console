let apiKey = '';
let workspace = null;
let destinations = [];
let eventCursor = null;
let eventRows = [];
let canManage = false;
let canPublish = false;

const $ = (selector) => document.querySelector(selector);
const loginScreen = $('#login-screen');
const app = $('#app');
const globalMessage = $('#global-message');
const eventDialog = $('#event-dialog');

function setMessage(element, message, kind = '') {
  element.textContent = message;
  element.classList.toggle('is-error', kind === 'error');
  element.classList.toggle('is-success', kind === 'success');
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}

function shortId(value) {
  return value ? `${value.slice(0, 8)}…${value.slice(-4)}` : '—';
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function statusPill(status) {
  const className = status === 'delivered'
    ? 'status-delivered'
    : status === 'dead_letter'
      ? 'status-failed'
      : ['queued', 'delivering', 'retry_wait'].includes(status)
        ? 'status-active'
        : '';
  const label = status.replaceAll('_', ' ');
  return createElement('span', `status-pill ${className}`, label);
}

async function request(path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${apiKey}`);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');

  const response = await fetch(path, {
    method: options.method || 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error?.message || `Request failed (${response.status}).`);
  }
  return data;
}

async function connect(key) {
  apiKey = key.trim();
  const identity = await request('/v1/keys/me');
  if (!identity.permissions.includes('read')) {
    apiKey = '';
    throw new Error('This key does not have read permission. Use the dashboard key created during workspace setup.');
  }

  workspace = identity.workspace;
  canManage = identity.permissions.includes('manage');
  canPublish = identity.permissions.includes('publish');
  $('#workspace-name').textContent = workspace.name;
  $('#key-label').textContent = identity.apiKey.label;
  loginScreen.classList.add('is-hidden');
  app.classList.remove('is-hidden');
  $('#destination-form').querySelector('button[type="submit"]').disabled = !canManage;
  $('#event-form').querySelector('button[type="submit"]').disabled = !canPublish;
  await loadOverview();
}

function disconnect() {
  apiKey = '';
  workspace = null;
  destinations = [];
  eventRows = [];
  eventCursor = null;
  canManage = false;
  canPublish = false;
  $('#api-key').value = '';
  $('#connect-error').textContent = '';
  app.classList.add('is-hidden');
  loginScreen.classList.remove('is-hidden');
  eventDialog.close();
}

function setView(name) {
  document.querySelectorAll('.view').forEach((view) => view.classList.add('is-hidden'));
  $(`#view-${name}`).classList.remove('is-hidden');
  document.querySelectorAll('.nav-link').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.view === name);
  });

  if (name === 'events') void loadEventPage(false);
  if (name === 'destinations') void loadDestinations();
}

function eventResult(event) {
  const counts = event.deliveries;
  if (counts.total === 0) return 'No subscriptions';
  if (counts.failed > 0) return 'Needs attention';
  if (counts.active > 0) return 'In progress';
  if (counts.delivered === counts.total) return 'Delivered';
  return 'Pending';
}

function makeEventRow(event, compact = false) {
  const row = document.createElement('tr');
  const name = createElement('td', 'event-name', event.type);
  const created = createElement('td', '', formatDate(event.createdAt));
  const total = createElement('td', '', String(event.deliveries.total));
  const result = document.createElement('td');
  const resultLabel = eventResult(event);
  const resultClass = event.deliveries.failed > 0 ? 'status-failed' : event.deliveries.active > 0 ? 'status-active' : event.deliveries.total > 0 ? 'status-delivered' : '';
  result.append(createElement('span', `status-pill ${resultClass}`, resultLabel));

  row.append(name, created, total);
  if (!compact) {
    row.append(
      createElement('td', '', String(event.deliveries.delivered)),
      createElement('td', '', String(event.deliveries.active)),
      createElement('td', '', String(event.deliveries.failed))
    );
  } else {
    row.append(result);
  }

  const action = document.createElement('td');
  const open = createElement('button', 'link-button', 'Inspect →');
  open.type = 'button';
  open.addEventListener('click', () => void openEvent(event.id));
  action.append(open);
  row.append(action);
  return row;
}

function renderEventTable(events, target, compact = false) {
  target.replaceChildren();
  if (events.length === 0) {
    const row = document.createElement('tr');
    row.append(createElement('td', 'empty-cell', 'No events have been published yet.'));
    row.firstElementChild.colSpan = compact ? 5 : 7;
    target.append(row);
    return;
  }
  events.forEach((event) => target.append(makeEventRow(event, compact)));
}

async function fetchEvents(limit = 25, cursor = null) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  return request(`/v1/events?${params.toString()}`);
}

async function loadOverview() {
  setMessage(globalMessage, 'Refreshing workspace activity…');
  try {
    const [eventData, destinationData] = await Promise.all([
      fetchEvents(25),
      request('/v1/destinations')
    ]);
    eventRows = eventData.events;
    destinations = destinationData.destinations;
    const total = eventRows.reduce((sum, event) => sum + event.deliveries.total, 0);
    const delivered = eventRows.reduce((sum, event) => sum + event.deliveries.delivered, 0);
    const active = eventRows.reduce((sum, event) => sum + event.deliveries.active, 0);
    const failed = eventRows.reduce((sum, event) => sum + event.deliveries.failed, 0);
    $('#stat-events').textContent = String(eventRows.length);
    $('#stat-delivered').textContent = String(delivered);
    $('#stat-active').textContent = String(active);
    $('#stat-failed').textContent = String(failed);
    $('#overview-events').replaceChildren();
    renderEventTable(eventRows.slice(0, 6), $('#overview-events'), true);
    setMessage(globalMessage, `${destinations.length} destination${destinations.length === 1 ? '' : 's'} registered · ${total} deliveries across recent events`);
  } catch (error) {
    setMessage(globalMessage, error.message, 'error');
  }
}

async function loadEventPage(append) {
  if (!append) {
    eventRows = [];
    eventCursor = null;
    $('#events-table').replaceChildren(createElement('tr', '', ''));
    $('#events-table').firstElementChild.append(createElement('td', 'empty-cell', 'Loading events…'));
    $('#events-table').firstElementChild.firstElementChild.colSpan = 7;
  }

  try {
    const data = await fetchEvents(25, append ? eventCursor : null);
    eventRows = append ? [...eventRows, ...data.events] : data.events;
    eventCursor = data.nextCursor;
    renderEventTable(eventRows, $('#events-table'));
    $('#events-count').textContent = `Showing ${eventRows.length} recent events`;
    $('#load-more-events').classList.toggle('is-hidden', !eventCursor);
  } catch (error) {
    setMessage(globalMessage, error.message, 'error');
  }
}

async function loadDestinations() {
  try {
    const data = await request('/v1/destinations');
    destinations = data.destinations;
    renderDestinations();
  } catch (error) {
    $('#destination-list').replaceChildren(createElement('p', 'form-message is-error', error.message));
  }
}

function renderDestinations() {
  const list = $('#destination-list');
  list.replaceChildren();
  if (destinations.length === 0) {
    list.append(createElement('p', 'empty-cell', 'No destinations registered yet. Add the first HTTPS endpoint.'));
    return;
  }

  for (const destination of destinations) {
    const card = createElement('article', 'destination-card');
    const top = createElement('div', 'destination-top');
    top.append(createElement('strong', '', destination.name));
    top.append(statusPill(destination.is_enabled ? 'enabled' : 'paused'));
    card.append(top);
    card.append(createElement('span', 'destination-url', destination.url));
    card.append(createElement('p', 'destination-events', `Events: ${destination.event_types.join(', ')} · ${destination.max_attempts} max attempts · ${destination.timeout_ms} ms timeout`));
    list.append(card);
  }
}

async function openEvent(eventId) {
  try {
    const event = await request(`/v1/events/${encodeURIComponent(eventId)}`);
    $('#dialog-event-type').textContent = event.type;
    $('#dialog-event-id').textContent = event.id;
    $('#dialog-payload').textContent = JSON.stringify(event.payload, null, 2);
    const container = $('#dialog-deliveries');
    container.replaceChildren();

    if (!event.deliveries.length) {
      container.append(createElement('p', 'muted', 'No destinations matched this event type.'));
    }

    for (const delivery of event.deliveries) {
      const item = createElement('article', 'delivery-item');
      const top = createElement('div', 'delivery-item-top');
      const destination = destinations.find((entry) => entry.id === delivery.destinationId);
      top.append(createElement('strong', '', destination?.name || shortId(delivery.destinationId)));
      top.append(statusPill(delivery.status));
      item.append(top);
      item.append(createElement('p', '', `${delivery.attemptCount} / ${delivery.maxAttempts} attempts · HTTP ${delivery.lastHttpStatus ?? '—'} · ${delivery.lastErrorCode || 'No error recorded'}`));

      const attempts = createElement('div', 'attempts-list');
      try {
        const history = await request(`/v1/deliveries/${encodeURIComponent(delivery.id)}/attempts`);
        if (history.attempts.length === 0) {
          attempts.append(createElement('span', 'muted', 'No delivery attempts yet.'));
        }
        for (const attempt of history.attempts) {
          const attemptRow = createElement('div', 'attempt-row');
          attemptRow.append(createElement('span', '', `Attempt ${attempt.attemptNumber} · ${formatDate(attempt.startedAt)}`));
          attemptRow.append(createElement('span', '', `HTTP ${attempt.httpStatus ?? '—'} · ${attempt.errorCode || 'No error'} · ${attempt.durationMs === null ? '—' : `${attempt.durationMs} ms`}`));
          attempts.append(attemptRow);
          if (attempt.responseExcerpt) attempts.append(createElement('pre', 'payload-view', attempt.responseExcerpt));
        }
      } catch (error) {
        attempts.append(createElement('span', 'form-message is-error', error.message));
      }
      item.append(attempts);
      container.append(item);
    }
    eventDialog.showModal();
  } catch (error) {
    setMessage(globalMessage, error.message, 'error');
  }
}

$('#connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const key = $('#api-key').value;
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  setMessage($('#connect-error'), 'Checking API key…');
  try {
    await connect(key);
  } catch (error) {
    apiKey = '';
    setMessage($('#connect-error'), error.message, 'error');
  } finally {
    button.disabled = false;
  }
});

$('#disconnect-button').addEventListener('click', disconnect);
$('#close-dialog').addEventListener('click', () => eventDialog.close());
eventDialog.addEventListener('click', (event) => {
  if (event.target === eventDialog) eventDialog.close();
});

document.querySelectorAll('[data-view]').forEach((button) => {
  button.addEventListener('click', () => setView(button.dataset.view));
});
document.querySelectorAll('[data-go]').forEach((button) => {
  button.addEventListener('click', () => setView(button.dataset.go));
});

$('#load-more-events').addEventListener('click', () => void loadEventPage(true));

$('#destination-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = $('#destination-message');
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  setMessage(message, 'Registering endpoint…');

  try {
    const eventTypes = $('#destination-events').value.split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
    await request('/v1/destinations', {
      method: 'POST',
      body: {
        name: $('#destination-name').value.trim(),
        url: $('#destination-url').value.trim(),
        secret: $('#destination-secret').value,
        eventTypes,
        timeoutMs: Number($('#destination-timeout').value),
        maxAttempts: Number($('#destination-attempts').value)
      }
    });
    form.reset();
    setMessage(message, 'Destination registered.', 'success');
    await loadDestinations();
  } catch (error) {
    setMessage(message, error.message, 'error');
  } finally {
    submit.disabled = !canManage;
  }
});

function createIdempotencyKey() {
  if (globalThis.crypto?.randomUUID) return `evt-${globalThis.crypto.randomUUID()}`;
  const random = Math.random().toString(36).slice(2, 14);
  return `evt-${Date.now()}-${random}`;
}

$('#new-idempotency-key').addEventListener('click', () => {
  $('#idempotency-key').value = createIdempotencyKey();
});
$('#idempotency-key').value = createIdempotencyKey();

$('#event-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = $('#event-message');
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  setMessage(message, 'Publishing event…');

  try {
    const data = JSON.parse($('#event-data').value);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Event data must be a JSON object.');
    }
    const result = await request('/v1/events', {
      method: 'POST',
      body: {
        type: $('#event-type').value.trim().toLowerCase(),
        data
      },
      headers: { 'Idempotency-Key': $('#idempotency-key').value.trim() }
    });
    setMessage(message, `${result.replayed ? 'Existing event returned' : 'Event accepted'} · ${result.deliveriesCreated} destination deliveries · ${result.id}`, 'success');
    $('#idempotency-key').value = createIdempotencyKey();
    await loadOverview();
  } catch (error) {
    setMessage(message, error.message, 'error');
  } finally {
    submit.disabled = !canPublish;
  }
});
