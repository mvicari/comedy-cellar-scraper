# Comedy Cellar Reservation API

Documentation of the Comedy Cellar's internal reservation API endpoints, discovered through analysis of their `functions.js`.

## Base URL
```
https://www.comedycellar.com/reservations/api
```

## Endpoints

### GET Shows
Fetches available shows for a specific date.

```
POST /getShows
```

**Request:**
```json
{ "date": "YYYY-MM-DD" }
```

**Response:** Array of show objects with `showId`, `description`, `settime`, availability status, etc.

---

### Add Reservation
Submits a new reservation.

```
POST /addReservation
```

**Request:**
```json
{
  "guest": {
    "email": "user@example.com",
    "first_name": "First",
    "last_name": "Last",
    "phone": "555-555-5555",
    "size": 2
  },
  "showId": 12345,
  "date": "2026-01-07",
  "settime": "08:15 PM",
  "token": "RECAPTCHA_V3_TOKEN"
}
```

---

### Cancel Reservation
```
POST /cancel
```

---

## Required Headers

| Header | Source | Description |
|--------|--------|-------------|
| `X-Code-Localize` | `window.ccgrfConfig.cca` | Dynamic session/security token |
| `X-Page-Creation` | `window.ccgrfConfig.created` | Session timestamp |

## Security

**ReCAPTCHA v3** is required for reservation submission:
- Site Key: `6LeTDGgqAAAAAFudOC3UqXV1NaAA4ieexq3VseRW`
- Action: `RESERVATION`

## Notes

- The existing `lib/ComedyCellarAPIClient.js` already handles `/getShows` with proper headers
- Programmatic reservations would require solving reCAPTCHA v3
- Session tokens must be fetched fresh from the reservation page
