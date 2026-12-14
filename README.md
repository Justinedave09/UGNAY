# UGNAY

Barangay appointment booking and incident reporting system. Residents book barangay document appointments and report incidents on a map with a photo. Admins review reports, screen photos for AI-generated images and duplicates, assign responders, and publish advisories. Responders work assigned tasks and upload proof photos.

- Node.js + Express server, PostgreSQL with PostGIS
- Front end is plain HTML, CSS and JavaScript (Leaflet maps)
- Sign-in with email or phone and password, or Google
- Password reset by email link (Brevo)
- Photo screening with Sightengine and perceptual-hash duplicate detection (optional)

## 1. Requirements

| Item | Version / notes |
|---|---|
| Node.js | 18 or newer (uses the built-in `fetch`) |
| PostgreSQL | 14 or newer, with the **PostGIS** and **pgcrypto** extensions available |
| Internet access | Needed for the map tiles, Leaflet, Brevo, Google sign-in, Sightengine, Twilio Lookup and OpenStreetMap address lookup |

The database user must be allowed to run `CREATE EXTENSION postgis` and `CREATE EXTENSION pgcrypto`. Use a superuser for the first setup, or ask the DBA to install the extensions.

## 2. Folder layout

The scripts locate each other by relative path, so keep this layout:

```
ugnay/
├── server.js            Express server and API routes
├── db.js                PostgreSQL connection pool
├── ai.js                Photo screening (pHash + Sightengine)
├── package.json
├── .env                 Your settings (create it, never commit it)
├── schema.sql           Database schema (applied on a fresh database)
├── seed.sql             Demo data
├── services/
│   ├── auth.js          Register, login, Google sign-in, password reset
│   ├── mailer.js        Brevo email sender
│   ├── sms.js           Phone line check (Twilio Lookup)
│   └── validators.js    Password, email and phone rules
├── scripts/
│   ├── migrate.js       Creates or updates the database
│   ├── seed.js          Loads demo data
│   └── test-ai.js       Checks photo screening
└── public/              Everything the browser loads
    ├── index.html
    ├── script.js
    ├── styles.css
    └── ui-extras.css
```

The server serves `public/`. `uploads/` is created automatically the first time the server starts and holds the evidence and proof photos.

## 3. Setup

### 3.1 Create the database

```sql
CREATE USER ugnay WITH PASSWORD 'choose-a-strong-password';
CREATE DATABASE ugnay OWNER ugnay;
\c ugnay
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

### 3.2 Install packages

```bash
npm install
```

### 3.3 Create `.env`

Create a file named `.env` in the project root. The variables are listed in section 4. The minimum is:

```env
PORT=3000
APP_URL=http://localhost:3000
DATABASE_URL=postgres://ugnay:choose-a-strong-password@localhost:5432/ugnay
JWT_SECRET=replace-with-a-long-random-string
```

Generate a JWT secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### 3.4 Create the tables and load demo data

```bash
npm run migrate
npm run seed
```

`npm run migrate` creates the tables on a fresh database and applies the incremental patches on an existing one. It is safe to run again. `npm run seed` adds the demo accounts and sample services and categories.

### 3.5 Start the server

```bash
npm start
```

Open `http://localhost:3000`. For development with automatic restarts, use `npm run dev`.

The demo accounts are listed on the sign-in screen with password `password123`. Change or delete them before you go live.

## 4. Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | No | Port the server listens on. Default `3000`. |
| `NODE_ENV` | Production | Set to `production` on a live server. Turns on stricter behaviour (email and phone checks fail closed when not configured). |
| `DATABASE_URL` | Yes* | PostgreSQL connection string. |
| `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` | Yes* | Use these instead of `DATABASE_URL`. |
| `JWT_SECRET` | Yes | Signs login tokens. Use a long random value. The built-in fallback is for development only. |
| `APP_URL` | Yes | The public address users open the app at, with no trailing slash. Reset links are built from it. Example: `https://ugnay.example.gov.ph`. |
| `BREVO_API_KEY` | For password reset | Brevo **API key** (starts with `xkeysib-`). This is not the SMTP key. |
| `BREVO_SENDER_EMAIL` | For password reset | A sender address verified in Brevo. |
| `BREVO_SENDER_NAME` | No | Sender name shown in emails. Default `UGNAY`. |
| `GOOGLE_CLIENT_ID` | For Google sign-in | OAuth client ID. |
| `GOOGLE_CLIENT_SECRET` | For Google sign-in | OAuth client secret. |
| `GOOGLE_REDIRECT_URI` | For Google sign-in | Must equal `APP_URL` + `/api/auth/google/callback`. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | Optional | Used only to check whether a phone number is a virtual or VoIP line. |
| `PHONE_LOOKUP_REQUIRED` | Optional | Default behaviour in production is to refuse phone registration when Twilio is not configured. Set to `false` to allow it without the check. |
| `SIGHTENGINE_API_USER`, `SIGHTENGINE_API_SECRET` | Optional | AI-generated photo detection. Without them, photos are still checked for duplicates. |
| `AI_FLAG_THRESHOLD` | Optional | Score above which a photo is flagged as AI-generated. Default `0.5`. |
| `PHASH_THRESHOLD` | Optional | Maximum difference for two photos to count as duplicates. Default `12`. |

\* Set either `DATABASE_URL` or the `PG*` variables.

## 5. Email (password reset)

1. Sign up at Brevo and open **Settings → SMTP & API → API Keys**. Create a key and copy it. It starts with `xkeysib-`. Do not use the SMTP key here; the app calls the REST API.
2. Open **Senders & IP → Senders** and add the address you want to send from. Confirm it from the link Brevo emails you. Using your own domain (for example `noreply@yourdomain`) delivers better than a free mailbox.
3. Set `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` and `APP_URL` in `.env`, then restart the server.

Reset emails contain a link to `APP_URL/#reset_token=…`. The link is valid for 30 minutes and works once. Phone-only accounts have no email address and cannot reset their password.

## 6. Google sign-in (optional)

1. In the Google Cloud Console, create a project and open **APIs & Services → OAuth consent screen**. Choose External, fill in the app name and support email, and add your sign-in addresses as test users while the app is in testing.
2. Open **Credentials → Create credentials → OAuth client ID**. Choose **Web application**.
3. Under **Authorized redirect URIs**, add exactly:
   `https://your-domain/api/auth/google/callback` (or `http://localhost:3000/api/auth/google/callback` for local testing).
4. Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and set `GOOGLE_REDIRECT_URI` to the same URI.
5. Restart the server. The "Continue with Google" buttons appear only when all three variables are set.

## 7. Running on another device on the same network

Set `APP_URL` to the computer's network address, for example `http://192.168.1.20:3000`, and restart the server. Allow the port through the computer's firewall.

Browsers only give location access (the GPS button and live tracking) on HTTPS or `localhost`. For residents on other devices to use GPS, serve the app over HTTPS (see section 9).

## 8. Upgrading an existing installation

```bash
git pull                       # or copy the new files over
npm install
npm run migrate                # applies new database changes; safe to re-run
# copy index.html, script.js, styles.css and ui-extras.css into public/
npm start
```

Then hard-refresh the browser (Ctrl+F5 or Cmd+Shift+R) so it does not use an older `script.js`.

## 9. Deploying to a server

1. **Server:** a Linux server with Node.js 18+ and PostgreSQL with PostGIS. Follow sections 3.1 to 3.4 on that server.
2. **Environment:** set `NODE_ENV=production`, `APP_URL=https://your-domain`, a strong `JWT_SECRET`, and the Brevo and Google values.
3. **HTTPS:** put the app behind a reverse proxy that handles TLS, such as Nginx or Caddy, and forwards to `localhost:PORT`. Caddy issues certificates automatically. Make sure the proxy allows uploads up to 5 MB.
4. **Process manager:** keep the server running with a tool such as pm2 or systemd:
   ```bash
   npm install -g pm2
   pm2 start server.js --name ugnay
   pm2 save
   ```
5. **Backups:** schedule `pg_dump` for the database and back up the `uploads/` folder. Evidence photos are stored there, not in the database.
6. **Accounts:** delete or change the demo accounts, and create real Admin and Responder accounts.

Do not run `npm run db:reset` on a live database. It drops every table and reloads the demo data.

## 10. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `Cannot connect to PostgreSQL` | Check `DATABASE_URL` or the `PG*` values, and that PostgreSQL is running. |
| `extension "postgis" does not exist` | Install PostGIS on the server, then run `CREATE EXTENSION postgis;` as a superuser. |
| Password reset email never arrives | Check the Brevo sender is verified and `BREVO_API_KEY` is an `xkeysib-` API key. Check the server log for `[brevo] send failed`. |
| Brevo returns 401 | The API key is wrong, deleted, or the SMTP key was used. Create a new API key and restart the server. |
| Reset link says "site can't be reached" | `APP_URL` does not match the address the device uses. Set it to a reachable address and restart. |
| Proof photos or evidence do not show | Run `npm run migrate` so the reports view is updated, and make sure the `uploads/` folder exists and is readable. |
| GPS button does not work | It needs HTTPS or `localhost`. |
| GPS gives coordinates, not a street address | The address lookup (OpenStreetMap) is unavailable or has no result for that spot. Type the address manually. |
| Google button missing | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` or `GOOGLE_REDIRECT_URI` is not set. |
| Phone registration refused in production | Twilio is not configured. Set the Twilio variables, or `PHONE_LOOKUP_REQUIRED=false`. |
| Old page or script after an update | Copy the new files into `public/` and hard-refresh the browser. |

## 11. Security notes

- Evidence and proof photos are served from `/uploads` without a login. File names are random, so they are hard to guess, but anyone with the link can open them. Put the app behind authentication or restrict `/uploads` at the proxy before live use.
- Anyone can register with the Admin role on the register form. Restrict that before going live.
- Rotate any API key or secret that has been shared in chat, email or a screenshot.
- Never commit `.env`. It is listed in `.gitignore`.
- Demo accounts use `password123`. Remove them in production.

## 12. Useful commands

| Command | What it does |
|---|---|
| `npm start` | Start the server. |
| `npm run dev` | Start with automatic restarts on file changes. |
| `npm run migrate` | Create or update the database tables and views. |
| `npm run seed` | Load demo accounts and sample data. |
| `npm run db:reset` | Drop all tables and reload demo data. Destroys existing data. |
| `npm run test-ai` | Run the photo screening check. |
