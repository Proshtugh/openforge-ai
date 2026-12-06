# OpenForge AI · Nikash Tarka (নিকাশ তর্ক)

A free, browser-based coding workbench for learning to work with AI-generated code. Learners write and run Python
in the browser, test it against hidden cases, find bugs an LLM slipped in, and build guardrails for LLM apps.

The workbench has three arenas:

1. **Bare-Metal Python**: implement algorithms from scratch, with no starter logic.
2. **Hallucination Lab**: find the subtle bugs where the public tests pass and the hidden edge cases fail.
3. **Guardrails Lab**: build PII redactors, prompt-injection firewalls and schema checks.

Around the arenas there's a Monaco editor, a test runner, an AI tutor (Digibot), an AI console, a flight recorder,
anonymised telemetry, a leaderboard and an admin console.

## Stack

- **Frontend:** React 18, TypeScript, Vite 5, Tailwind CSS, Monaco editor.
- **Python in the browser:** [Pyodide](https://pyodide.org) in a Web Worker, loaded from the jsDelivr CDN.
- **Backend:** Cloudflare Pages Functions, one file per `/api/*` route.
- **Database:** Cloudflare D1 (SQLite), bound as `DB`.
- **AI models:** Groq and OpenRouter, with Cerebras used by the AI test route. Learners can also bring their own
  key.
- **Optional:** Supabase for cloud sessions and the integrity ledger, enabled only when its two `VITE_` variables
  are set.

## Running it locally

You need Node.js 18 or newer (tested on Node 22). Wrangler comes with the dev dependencies, so you don't need a
Cloudflare account to run it locally.

```sh
npm install

# Create the local D1 tables (stored in .wrangler/, which is gitignored)
npx wrangler d1 migrations apply nikash-tarka-telemetry --local

# Optional: add API keys for the AI features (see "Environment variables")
cp .dev.vars.example .dev.vars
```

Then start the backend and the frontend in two terminals:

```sh
# Terminal 1: typecheck, build, and serve the API on http://localhost:8788
npm run pages:dev

# Terminal 2: the frontend, with hot reload, on http://localhost:5173
npm run dev
```

Open http://localhost:5173. Vite forwards every `/api` request to port 8788.

- After changing anything in `functions/`, restart terminal 1. It serves a build, so it doesn't reload by itself.
- `npm run dev` on its own is fine for UI work, but every `/api` call will fail. The app then falls back to its
  built-in challenges and a single "Auto" model.
- To check that the API is up, open http://localhost:5173/api/health. It also shows which providers have keys.

### Environment variables

The API reads its secrets from `.dev.vars` locally, and from the Pages project's settings in production. Never
commit `.dev.vars`.

| Variable                 | Used for                                                                 |
| ------------------------ | ------------------------------------------------------------------------ |
| `GROQ_API_KEY`           | The main AI provider, used for challenge generation, tutor and chat. A free key from https://console.groq.com is enough to try everything. |
| `OPENROUTER_API_KEY`     | Failover provider, used when Groq is rate limited.                       |
| `CEREBRAS_API_KEY`       | Extra provider for `/api/test-ai`.                                       |
| `ADMIN_CONSOLE_TOKEN`    | The admin console (`/api/admin-console`), sent as `X-Admin-Token`.       |
| `INTEGRITY_VAULT_SECRET` | Signs integrity-ledger receipts (`/api/integrity-ledger`).               |
| `APP_ENV`                | Label shown by `/api/health`. Defaults to `production`.                  |

Without any server keys, the AI features still work if you enter your own Groq, OpenRouter or OpenAI-compatible key
in the app's "bring your own key" dialog. The browser sends that key with each request, and the server doesn't
store it.

The frontend reads two optional variables from `.env.local`: `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
Leave them unset unless you're working on the Supabase features.

## Project layout

```
src/
  App.tsx                   app shell: landing page, studio, modals, bring-your-own-key setup
  context/WorkspaceContext  most of the app's state and logic
  workbench/                JSON-driven panel layout; PanelRegistry maps panel IDs to components
  components/               panels and modals
  arenas/                   challenge logic: fallback challenges, test vault, guardrail auditor, token budget
  sandbox/PyodideManager    talks to the Pyodide worker in public/workers/
  diagnostics/              circuit breaker, Groq cooldown, network tap, auto-healer
  telemetry/ scoring/ tutor/ ledger/ types/
functions/api/              Pages Functions, one per route (ai-chat, arena-generate, leaderboard, ...)
  _rateLimit.ts             shared rate limiting
migrations/                 D1 schema
supabase/                   optional Supabase schema
packages/sdk/               the embeddable SDK (MIT licensed)
```

## Scripts

| Command             | What it does                                                    |
| ------------------- | --------------------------------------------------------------- |
| `npm run dev`       | Vite dev server on port 5173                                    |
| `npm run typecheck` | Type-checks `src/` and `functions/` (run this before a pull request) |
| `npm run build`     | Typecheck, then a production build into `dist/`                 |
| `npm run pages:dev` | Build, then serve `dist/` and the Functions with Wrangler on port 8788 |
| `npm run preview`   | Serve the built frontend only                                   |

There are no automated tests or linter yet. `npm run typecheck` is the check to run.

## Deploying

The app deploys to Cloudflare Pages. [`wrangler.toml`](wrangler.toml) sets the build output directory (`dist`) and
the D1 binding. To apply new migrations to the production database:

```sh
npx wrangler d1 migrations apply nikash-tarka-telemetry --remote
```

Set the secrets above in the Pages project's settings.

## Troubleshooting

- **Wrangler says the compatibility date isn't supported and falls back to an older one.** This is harmless
  locally. The installed Wrangler 3 is older than the `compatibility_date` in `wrangler.toml`.
- **Port 5173 or 8788 is already in use.** Both ports are fixed (Vite runs with `strictPort`), so stop whatever is
  using them first.
- **The leaderboard or telemetry return errors.** Run the local D1 migration from "Running it locally".

## License

The core platform is [AGPL-3.0](LICENSE). The SDK in [`packages/sdk/`](packages/sdk/LICENSE) is MIT.
