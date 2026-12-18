-- Only touched slots need rows. A row lock serializes writes to one slot.
CREATE TABLE IF NOT EXISTS court_slot (
    id text PRIMARY KEY
);

-- The first remaining ticket owns the slot. Removing it promotes its successor.
CREATE TABLE IF NOT EXISTS ticket (
    slot_id text NOT NULL REFERENCES court_slot(id),
    player text NOT NULL,
    arrival bigint GENERATED ALWAYS AS IDENTITY,
    PRIMARY KEY (slot_id, player)
);
CREATE UNIQUE INDEX IF NOT EXISTS ticket_fifo ON ticket(slot_id, arrival);

-- Save the original reply in the same transaction as the roster change.
CREATE TABLE IF NOT EXISTS receipt (
    player text NOT NULL,
    request_id uuid NOT NULL,
    command text NOT NULL,
    status integer,
    body text,
    PRIMARY KEY (player, request_id)
);
