# mca-backend
Express + Prisma API for the Ministry of Culture and Arts portal (student project; all documents are specimens).

- **Setting up your PC** (Docker database, Mailpit, `.env`, first run): `mca-infra-docs/SETUP.md`
- **Every endpoint, its rules and its errors:** `mca-infra-docs/API.md` (change it before changing an endpoint)
- **How we work** (branches, commits, reviews): `mca-infra-docs/CONTRIBUTING.md`

## Everyday commands

| Command | What it does |
|---|---|
| `npm run dev` | Starts the API on `http://localhost:5000` and restarts it when you save |
| `npx prisma migrate dev` | Brings your local database up to date after a pull |
| `npx prisma db seed` | Adds the test accounts and services (`citizen@`, `officer@`, `admin@mca.test`) |
| `npm test` | Runs every test (needs the Docker database running and seeded) |
| `npm run cleanup:uploads` | Deletes uploads never attached to an application after 7 days |
| `npm run retry:stuck` | Moves on cases stuck at `APPROVED_FOR_PAYMENT` / `APPROVED_FOR_ISSUANCE` |

## Documents, payments, certificates and emails (Person 6)

Code in `src/modules/documents`, `payments`, `certificates` and `notifications`.

### What happens on its own

After every status change, the **status hook** (`notifications/onStatusChange.js`) makes the documents for
that status, emails the citizen with the PDFs attached, and, where needed, moves the case on:

| Status | Documents | Email |
|---|---|---|
| `SUBMITTED` | GS1 (signed with the citizen's declaration), GS2 | GS2 |
| `REVERTED` / `REJECTED` | GS2 (a rejection after payment is refunded) | GS2 |
| `APPROVED_FOR_PAYMENT` | invoice + decision letter, then moves to `PENDING_PAYMENT` | (next status) |
| `PENDING_PAYMENT` | GS2 | GS2 + invoice + letter |
| `PAYMENT_PAID` | receipt | receipt |
| `APPROVED_FOR_ISSUANCE` | certificate (`CRT-`), GS3 with QR code + letter, then moves to `PERMIT_ISSUED` | (next status) |
| `PERMIT_ISSUED` | GS2 | GS2 + GS3 + letter |

Each status's documents are saved **all or nothing**. If something fails, the case can be moved on with
`npm run retry:stuck` (safe to run again: never a second invoice or certificate).

### Settings (`.env`, see `.env.example`)

| Setting | Development value | Notes |
|---|---|---|
| `UPLOAD_DIR` | `./storage` | Uploaded and generated files. Kept out of Git; never commit it |
| `SMTP_HOST`, `SMTP_PORT` | `localhost`, `1025` | Mailpit: read the emails at `http://localhost:8025` |
| `MAIL_FROM` | `Ministry of Culture and Arts (SPECIMEN) <no-reply@mca.test>` | |
| `PUBLIC_VERIFY_URL` | `http://localhost:5000/api/verify` | Put in the GS3 QR code. For a phone demo, use your PC's network address |
| `ENABLE_MOCK_PAYMENTS` | `true` | Off unless exactly `true`; always off with `NODE_ENV=production`. **Never on a real server** |
| `MINISTRY_STATION` | `Head Office, Lusaka` | Printed in every signature block |

Check emails work: `node scripts/send-test-email.js`, then open Mailpit.

### Trying it by hand

- The Postman collection in `mca-infra-docs/docs/testing/` (infra PR #55) walks through upload → payment → certificate → verify.
- Pay without real money: `POST /api/payments/:id/mock-pay` with `{ "method": "MOCK" }` (needs `ENABLE_MOCK_PAYMENTS=true`).
- Check a certificate like a member of the public: open the QR code's link, `GET /api/verify/:code` (no login).

### Rules this code keeps

- Files are checked by their **content** (JPEG, PNG, PDF only, 2 MB max), saved under random names, and
  only served through the API to the owner, the assigned officer and admins.
- Logs never contain names, emails, phone numbers, NRCs, tokens or file contents: only ids, statuses and error codes.
- Tests never use real personal data, and write files to a temporary folder, never `./storage`.
- Full list and open points: `mca-infra-docs/docs/security/person6-security-check.md`.

### On a server (Person 1)

- Run `npm run cleanup:uploads` daily and `npm run retry:stuck` every few minutes.
- Set Express `trust proxy` when behind a proxy (rate limits need the real visitor's address).
- Use a real mail server instead of Mailpit, and leave `ENABLE_MOCK_PAYMENTS` unset.
