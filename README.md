# SA School Management System

A full-stack school management system for South African schools. The app includes role-based dashboards for administrators, teachers, learners, parents, and accountants, with tools for learner records, attendance, marks, fees, payments, virtual classes, profile editing, uploads, and printable payment slips.

## Live Deployment

- Frontend: https://sa-school-frontend.onrender.com
- API: https://sa-school-api.onrender.com
- API Swagger Docs: https://sa-school-api.onrender.com/api/docs

## Demo Accounts

| Role | Username | Password |
| --- | --- | --- |
| Admin | `admin` | `admin123` |
| Teacher | `teacher1` | `teacher123` |
| Learner | `learner1` | `learner123` |
| Parent | `parent1` | `parent123` |
| Accountant | `accountant1` | `accountant123` |

## Features

- Public landing page with school imagery
- Role-based login and dashboards
- Admin user, learner, class, subject, timetable, and notification management
- Teacher attendance, marks, learning materials, uploaded records, and virtual classes
- Parent fee, payment, attendance, and progress views
- Accountant fee, payment, and reporting tools
- Profile editing with profile photo uploads
- Parents report payments; the accountant confirms them before they count
- Payment receipt/slip printing
- Every API route checks the login and the role
- Swagger API documentation
- Mobile-responsive dashboard navigation
- Render-friendly SPA routing and mobile auth fallback

## Tech Stack

- Frontend: React, Vite, TypeScript, Tailwind CSS, Radix UI, TanStack Query
- Backend: Node.js, Express, TypeScript
- Database: PostgreSQL with Drizzle ORM
- Development database option: `pg-mem`
- Deployment: Render Static Site, Render Web Service, Render Postgres
- Package manager: pnpm workspace

## Project Structure

```text
artifacts/school-management   React frontend
artifacts/api-server          Express API server
lib/db                        Database schema and connection
lib/api-client-react          Generated React API client
lib/api-zod                   API validation schemas
lib/api-spec                  OpenAPI specification
```

## Local Development

Install dependencies:

```bash
corepack pnpm install
```

Start the API locally with an in-memory database:

```powershell
$env:DATABASE_URL="memory"
$env:PORT="8080"
corepack pnpm --filter @workspace/api-server run build
corepack pnpm --filter @workspace/api-server run start
```

Start the frontend:

```powershell
$env:PORT="5180"
$env:BASE_PATH="/"
corepack pnpm --filter @workspace/school-management run dev
```

Open:

```text
http://localhost:5180
```

## Useful Commands

Typecheck everything:

```bash
corepack pnpm run typecheck
```

Test the API (add `TEST_DATABASE_URL` with an empty PostgreSQL database to test on that too):

```bash
corepack pnpm --filter @workspace/api-server run test
```

Build the API:

```bash
corepack pnpm --filter @workspace/api-server run build
```

Build the frontend:

```powershell
$env:PORT="5180"
$env:BASE_PATH="/"
$env:VITE_API_URL="https://sa-school-api.onrender.com"
corepack pnpm --filter @workspace/school-management run build
```

## Environment Variables

API service:

| Variable | Description |
| --- | --- |
| `PORT` | Port provided by Render or local development |
| `NODE_ENV` | Use `production` on Render |
| `DATABASE_URL` | PostgreSQL connection string |
| `SESSION_SECRET` | Long random secret for login tokens. Without it, everyone is logged out on each restart |
| `CORS_ORIGINS` | Optional. Comma-separated sites that may call the API |
| `DEMO_MODE` | Set to `0` before the first start to create only an admin account |
| `ADMIN_PASSWORD` | Password for that admin account (at least 8 characters) |

Frontend:

| Variable | Description |
| --- | --- |
| `PORT` | Development port, default `5180` |
| `BASE_PATH` | Default `/` |
| `VITE_DEMO_MODE` | Set to `0` to hide the one-click demo logins |
| `VITE_API_URL` | Deployed API URL, for example `https://sa-school-api.onrender.com` |

## Render Deployment

Create these Render services:

1. Postgres database
2. Web Service for the API
3. Static Site for the frontend

API Web Service:

```bash
Build Command:
pnpm install --frozen-lockfile && pnpm --filter @workspace/api-server run build
```

```bash
Start Command:
node artifacts/api-server/dist/index.mjs
```

Frontend Static Site:

```bash
Build Command:
pnpm install --frozen-lockfile && PORT=5180 BASE_PATH=/ VITE_API_URL=https://sa-school-api.onrender.com pnpm --filter @workspace/school-management run build
```

```text
Publish Directory:
artifacts/school-management/dist/public
```

Add this Render Static Site rewrite rule:

```text
Action: Rewrite
Source: /*
Destination: /index.html
```

Do not use `corepack enable` in Render build commands. Render can fail with a read-only filesystem error when Corepack tries to replace the global pnpm binary.

## Production Notes

- Use Render Postgres for production data. Do not use `DATABASE_URL=memory` in production.
- **Before adding real learners**, use a new database with `DEMO_MODE=0`, `ADMIN_PASSWORD` and `SESSION_SECRET` on the API, and `VITE_DEMO_MODE=0` on the frontend. The demo passwords above are public, and that includes the admin.
- Uploaded files (8MB each) are stored in PostgreSQL, so they survive restarts and deploys. For many files, move them to S3, Cloudinary or Supabase Storage.
- The in-memory development database only accepts small files.
- There is no online card payment. To add it, connect a provider such as Yoco, PayFast or Paystack.

## License

MIT
