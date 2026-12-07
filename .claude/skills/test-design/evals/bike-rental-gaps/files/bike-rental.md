# Bike Rental — Booking Rules

Version 0.3 (draft)

## 1. Rental period

1.1 A booking is made in 15-minute slots. Start and end times that are not on a slot boundary are rejected.

1.2 The rental period must be between 30 minutes and 8 hours.

1.3 A period outside this range is rejected with `422 DURATION_OUT_OF_RANGE`.

1.4 The start time must be in the future.

## 2. Rider

2.1 The rider must be at least 16 years old.

2.2 A booking contains at most 3 bikes.

## 3. Booking states

A booking is in one of these states: `RESERVED`, `ACTIVE`, `OVERDUE`, `RETURNED`, `CANCELLED`.

| From | Action | To |
|---|---|---|
| — | reserve | `RESERVED` |
| `RESERVED` | pick_up | `ACTIVE` |
| `RESERVED` | cancel | `CANCELLED` |
| `ACTIVE` | return | `RETURNED` |

When the end time passes while the booking is `ACTIVE`, it becomes `OVERDUE` automatically.

## 4. Cancellation

4.1 Cancellation is free up to 1 hour before the start time.

4.2 Late fees are described in the Pricing Policy.

## 5. Example

A family booking with 4 bikes for 2 hours, starting tomorrow at 10:00, is accepted.
