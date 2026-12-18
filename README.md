# CourtQueue

A badminton court scheduler that keeps a single booking and an ordered waitlist for each time slot. When a player cancels, the next player gets the court in the same transaction.

**Java 21 · Spring Boot · PostgreSQL · React · TypeScript**

[See the concurrency test](src/test/java/dev/courtqueue/ReservationsTest.java) · [Read the transaction](src/main/java/dev/courtqueue/Reservations.java) · [Mobile view](web/mobile.svg)

![CourtQueue showing one booked court and two players waiting for it](web/preview.svg)

## Try the handoff

With Docker Compose installed, run this from the repository root.

```sh
docker compose up --build
```

Open [the schedule](http://127.0.0.1:8080). Select **Start demo** on a day with a free slot. Maya books it. Max and Leo join in order. Select **Cancel Maya’s booking**, then **View as Max**. The same slot now belongs to Max, with Leo first in line.

The demo uses three switchable profiles. The API trusts the `X-User` header. Keep it local and use fictional names. A real deployment would need authentication, user-specific data visibility and a retention policy for saved replies.

## What happens under contention?

The first remaining ticket holds the reservation. Every later ticket is a waitlist entry. This avoids maintaining a second, potentially inconsistent owner field.

| Experiment | Observed result |
| --- | --- |
| Release 100 requests from different players together against one slot | 1 booking and 99 distinct waiting players |
| Resend all 100 requests with their original keys | All replies match the originals. The roster stays unchanged. |
| Cancel as a player with no entry | HTTP 403 and no change |
| Cancel the reservation | The oldest waiting player takes the slot and 98 remain in line. |
| Restart the service, then replay a join | The original response survives the restart. |

The integration test starts a real Spring server and uses a disposable PostgreSQL schema. The counts above describe test traffic.

## One transaction per change

1. **Claim the request.** A unique pair of player and idempotency key identifies the command. Repeating it returns the stored response. Reusing a key for another action or time slot returns HTTP 409.
2. **Lock the slot.** PostgreSQL serializes changes with `SELECT ... FOR UPDATE` on the slot row. Unrelated slots can change independently. Queue order follows admission under this lock.
3. **Change the roster.** The primary key prevents a second ticket for the same player and slot. Removing the first ticket promotes the next one automatically.
4. **Save the reply.** The receipt and roster change commit together. A retry returns the original snapshot. Refresh the schedule to read the current roster.

See the [database schema](src/main/resources/schema.sql) and [HTTP controller](src/main/java/dev/courtqueue/CourtQueue.java).

| HTTP endpoint | Purpose |
| --- | --- |
| `GET /api/slots?date=2027-06-07` | Read three courts across six one-hour windows. |
| `POST /api/slots/2027-06-07-1-16/join` | Book court 1 at 4 PM or join its waitlist. |
| `POST /api/slots/2027-06-07-1-16/cancel` | Cancel your booking or leave the waitlist. |

Both POST requests take an `X-User` value and a UUID in `Idempotency-Key`. Generate a fresh key per intent. Reuse that key on network retries.

## Build and test locally

Use Node.js 22, JDK 21, Maven 3.9 and PostgreSQL 16. The first command starts just the database. For an existing database, skip it and set `DB_URL` (a JDBC URL), `DB_USER` and `DB_PASSWORD`. The test user needs permission to create a schema in the test database.

```sh
docker compose up -d --wait db
(cd web && npm ci && npm run build)
mvn verify
java -jar target/courtqueue-1.0.0.jar --server.address=127.0.0.1
```

With the app running against a fresh demo database, run the two [browser scenarios](web/booking.spec.ts) from another terminal.

```sh
cd web
npm ci
npx playwright install chromium
npm test
```

The desktop scenario checks promotion and withdrawal. The mobile scenario switches dates and players and checks that the schedule fits a 390-pixel viewport.
