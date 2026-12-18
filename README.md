# AAWAP Unified Starter

This is one unified Node.js project for the AAWAP dashboard, authentication, Neha/Arya AI, Gemini-backed post generation, chat history, post drafts/scheduling, admin user view, Facebook text publishing and WhatsApp Cloud API messaging.

## Important reality check

This is a **working starter foundation**, not a claim that every planned feature is already production-complete. The app includes working authentication and API routes. Real external services need credentials and account approval. Instagram media publishing, Meta review/webhooks, WhatsApp templates and campaign management, AI image generation, analytics, multi-user production database, and hardened admin controls need their platform-specific implementation and testing.

WhatsApp QR pairing with a personal WhatsApp Web session is not the official Cloud API integration. This starter uses the official WhatsApp Cloud API. Do not use unofficial QR automation on a business account.

## Run locally

1. Install Node.js 18 or newer.
2. Copy `.env.example` to `.env`.
3. Set a long random `JWT_SECRET`. Add credentials only if you have them.
4. Run `npm install`.
5. Run `npm start`.
6. Open `http://localhost:3000`.

The first account whose email matches `ADMIN_EMAIL` becomes an admin. Set `ADMIN_EMAIL` before registering that account.

## Deploy

Deploy this repository as a **Node.js web service**, not GitHub Pages. GitHub Pages only serves static files and cannot run `server.js`, authentication APIs, scheduled jobs or keep server secrets. A hosting provider must support Node.js and persistent storage. Free hosting tiers can sleep, restrict runtime, or provide ephemeral storage; check the provider's current terms before relying on it.

For production, replace the JSON file store with a managed database, use a persistent disk, set `NODE_ENV=production`, use HTTPS, rotate secrets, add rate limiting/CSRF protection, audit admin permissions, and configure backups.

## Environment variables

See `.env.example`. Never paste API keys into `public/index.html` or commit `.env` to GitHub.

## Included modules

- Sign up, sign in, sign out and protected sessions
- User profile and admin user listing
- Dashboard counts and integration status
- Neha and Arya chat backed by Gemini when configured
- AI marketing caption/post generation
- Save drafts and schedule posts
- Facebook Page text-post endpoint
- WhatsApp Cloud API text messaging endpoint
- Scheduler marks due content for review
- Responsive dashboard with navigation

## Planned integrations still requiring completion

- Instagram media container + publish flow and permissions
- Facebook media scheduling and insights
- WhatsApp templates, opt-in, webhook verification and campaign tools
- AI image generation provider
- Full content calendar, analytics, approvals and audit logs
- Persistent production database and robust job queue
