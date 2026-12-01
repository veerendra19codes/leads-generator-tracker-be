# Backend API and local setup

Base URL: `http://localhost:4000`. Interactive Swagger: `http://localhost:4000/api/docs` (OpenAPI JSON: `/api/openapi.json`). All routes except health, register, and login require `Authorization: Bearer <token>`. Import each cURL below into Postman; replace `TOKEN`, `LEAD_ID`, `STATUS_ID`, and `PORTFOLIO_ID`. On Windows PowerShell, use `curl.exe` (not the `curl` alias) and `npm.cmd` (the `npm` PowerShell shim may be blocked).

## Routes and cURLs

```sh
# Health (no token)
curl http://localhost:4000/api/health

# Register (save the returned token)
curl -X POST http://localhost:4000/api/auth/register -H "Content-Type: application/json" -d '{"name":"Alex Example","email":"alex@example.com","password":"replace-with-10+-characters"}'

# Login (save the returned token)
curl -X POST http://localhost:4000/api/auth/login -H "Content-Type: application/json" -d '{"email":"alex@example.com","password":"replace-with-10+-characters"}'

# Location autocomplete
curl "http://localhost:4000/api/places/suggest?q=London" -H "Authorization: Bearer TOKEN"

# Search nearby businesses and save newly found leads
curl -X POST http://localhost:4000/api/places/search -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" -d '{"label":"London, UK","latitude":51.5072,"longitude":-0.1276,"radiusMeters":3000}'

# List leads
curl http://localhost:4000/api/leads -H "Authorization: Bearer TOKEN"

# Update lead fields/status
curl -X PATCH http://localhost:4000/api/leads/LEAD_ID -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" -d '{"email":"contact@example.com","statusId":"STATUS_ID","notes":"Follow up next week"}'

# Replace selected portfolio items on a lead
curl -X PATCH http://localhost:4000/api/leads/LEAD_ID/portfolio -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" -d '{"portfolioIds":["PORTFOLIO_ID"]}'

# Send lead email (requires SMTP configuration)
curl -X POST http://localhost:4000/api/leads/LEAD_ID/send -H "Authorization: Bearer TOKEN"

# List/create lead statuses
curl http://localhost:4000/api/statuses -H "Authorization: Bearer TOKEN"
curl -X POST http://localhost:4000/api/statuses -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" -d '{"name":"Interested","color":"#6A8066"}'

# List/create portfolio work
curl http://localhost:4000/api/portfolio -H "Authorization: Bearer TOKEN"
curl -X POST http://localhost:4000/api/portfolio -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" -d '{"title":"Example project","url":"https://example.com","description":"Project overview"}'

# Update/delete portfolio work
curl -X PATCH http://localhost:4000/api/portfolio/PORTFOLIO_ID -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" -d '{"title":"Updated project"}'
curl -X DELETE http://localhost:4000/api/portfolio/PORTFOLIO_ID -H "Authorization: Bearer TOKEN"

# Latest 100 activity events
curl http://localhost:4000/api/activity -H "Authorization: Bearer TOKEN"
```

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | API process health (no auth; does not test the database) |
| POST | `/api/auth/register` | Register, create starter workspace and return token |
| POST | `/api/auth/login` | Sign in and return token |
| GET | `/api/places/suggest?q=...` | Suggest location search centers |
| POST | `/api/places/search` | Search businesses, create leads, return updated lead list |
| GET | `/api/leads` | List workspace leads |
| PATCH | `/api/leads/:id` | Update lead fields/status |
| PATCH | `/api/leads/:id/portfolio` | Replace lead's portfolio links |
| POST | `/api/leads/:id/send` | Send lead email using SMTP |
| GET, POST | `/api/statuses` | List/create lead statuses |
| GET, POST | `/api/portfolio` | List/create portfolio items |
| PATCH, DELETE | `/api/portfolio/:id` | Update/delete portfolio item |
| GET | `/api/activity` | List latest 100 activity events |

## Run backend with Supabase PostgreSQL

1. Install Node.js 20.19+, 22.12+, or 26.x. Open a terminal in `backend` and run `npm.cmd install`.
2. Set `DATABASE_URL` in the local `backend/.env` to the PostgreSQL connection string from Supabase **Project → Connect**. Use the Supabase database password; URL-encode special characters in it. Use a direct connection for Prisma schema setup when available. If Prisma reports `P1001` and the direct host only has an IPv6 address (as this environment currently does), choose the **Session pooler** connection string in Supabase; it works from IPv4-only networks. Copy the full string including the username and port Supabase provides.
3. Replace `JWT_SECRET` in `.env` with a random string of at least 32 characters. Keep `.env` private; never paste credentials into chat or commit them.
4. Set `FOURSQUARE_API_KEY` in `.env` to a Service API Key from your Foursquare developer project. Keep it private; business search returns `PLACES_PROVIDER_NOT_CONFIGURED` if it is missing and `PLACES_PROVIDER_AUTH_FAILED` if Foursquare rejects it.
5. Run `npm.cmd run db:generate`, then `npm.cmd run db:push` to create/update the tables in the connected Supabase database. Verify the database/project is the intended one before pushing schema changes.
6. Run `npm.cmd run dev`. Check `http://localhost:4000/api/health`, then register a user via the app or the cURL above. Optional: run `npm.cmd run db:studio` to inspect data.

Business-search diagnostics include the API request ID, provider, HTTP status, elapsed time, and result count. Match `requestId` in the JSON error response to `places.provider_request_failed` or `http.request_failed` in the backend logs. API keys and provider response bodies are not logged.

Run the frontend in a second terminal from `frontend` with `npm.cmd install` then `npm.cmd run dev`. SMTP variables are optional unless sending email. Run backend checks with `npm.cmd run lint` and `npm.cmd run build`.
