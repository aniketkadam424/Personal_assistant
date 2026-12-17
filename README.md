# Dayframe

A private, single-owner personal management workspace. Phase 1 provides owner provisioning, sessions, preferences, responsive navigation, an overview of the owner's day, and a record of workspace activity. Phase 2 adds hierarchical goals, tasks, scheduling, versioned approvals and optional AI roadmaps.

## Run on your Mac

Use Node.js 22.12+ or 24 LTS and npm. Run these commands at the repository root under your ordinary user account.

```sh
npm ci
npm run dev
```

The development launcher starts a loopback-only PostgreSQL server, applies committed migrations, and starts the API and Vite. Open the **private owner setup link** printed in this terminal. Enter your name, email, and a password of at least 12 characters. The application signs you in and opens Settings. Review your timezone, week start, availability, sleep, break length, and theme, then select **Save preferences**. Use Dashboard in the sidebar to review the saved daily rhythm.

Subsequent visits use **http://127.0.0.1:5173**. Use this exact host for the origin and session checks. Press Control-C to stop development services. Restarting preserves data. If the setup page was refreshed before submission, reopen the terminal link. Restarting the API rotates the unclaimed setup secret. Once an owner exists there is no registration flow. Keep the first-run terminal output private.

### Storage and configuration

| Setting | Meaning |
| --- | --- |
| `.local/postgres/` | Persistent development PostgreSQL cluster, created on first run. |
| `.local/db-password` | Random database credential, created with owner-only permissions. The development launcher restricts permissions on its generated files. |
| `DATABASE_URL` | Optional existing PostgreSQL database in development. Required for a standalone production server. Use a dedicated database and account. |
| `APP_ORIGIN` | Exact browser origin allowed by the API. Defaults to `http://127.0.0.1:4310` for the built app. Development sets this to the Vite origin. |
| Ports | Development web 5173, API 4310, bundled PostgreSQL 54389. Integration tests use temporary databases on 54392 and optional browser tests use 54393. |

Copy `.env.example` to `.env` if using a separate database. The embedded PostgreSQL package needs a supported local platform and permission to launch a process and listen on loopback. An external PostgreSQL service is an alternative. The first dependency installation and Prisma engine download require network access. AI inference runs through the local Ollama service.

## Checks

```sh
npm run build
npm test
```

The build generates Prisma Client, type-checks the UI and API, and creates the deployable bundles. Tests migrate an isolated, temporary PostgreSQL cluster and exercise the HTTP API. For the browser workflow, first build, then run:

```sh
CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm test
```

This also exercises sign-in, editing and reloading preferences, mobile navigation, and sign-out in an isolated Chrome session. Tests create their own owner in temporary storage.

## Private deployment and backups

Provision a private PostgreSQL database, set `DATABASE_URL` and `APP_ORIGIN` in the server environment or private `.env`, then run:

```sh
npm ci
npm run build
npm run db:migrate
npm start
```

The built API serves the React app and API on 127.0.0.1:4310. For a local HTTPS reverse proxy, preserve the incoming Host header and set the exact HTTPS origin. HTTPS origins enable Secure cookies. Sessions use HttpOnly and SameSite=Strict, expire after seven days, and are revoked at sign-out. The API validates host, origin, JSON content type, and typed inputs. New sessions store a digest of a random token. Passwords use salted scrypt. Account setup and sign-in share a failed-attempt limit. Keep this deployment private; there is no public registration, password email service, or multi-user administration.

Apply new SQL migrations with `npm run db:migrate` before starting updated code. Back up first. For an external service, use PostgreSQL's `pg_dump -Fc` with a private service configuration and check recovery with `pg_restore` into a fresh database. For local development, cleanly stop the launcher, copy the entire `.local` directory to encrypted storage, and restore the copy into an empty installation with the same PostgreSQL major version. Keep credentials private. Avoid copying a running cluster. There is no in-app backup or account recovery screen in Phase 1.

## Code map

- `apps/web` contains the React Router shell, authenticated dashboard, onboarding, and settings. TanStack Query manages API state.
- `apps/api` implements Express endpoints, session handling, rate limiting, and the single-owner creation transaction.
- `packages/contracts` shares input validation, types, and scheduling preference rules with the UI.
- `packages/db` contains the Prisma schema, client factory, and versioned SQL. A unique owner slot with a database check constraint enforces one user even for concurrent setup requests.
- `scripts/dev.mjs` manages local development services. `tests` covers the foundation workflow.

| API route under `/api/v1` | Operation |
| --- | --- |
| `GET /auth/status` | Read first-run state. |
| `POST /auth/setup` | Claim the initial owner with the server-issued secret. |
| `POST /auth/login`, `POST /auth/logout` | Start or revoke a session. |
| `GET /auth/me` | Read the authenticated owner and preferences. |
| `PUT /preferences` | Validate and save the owner's settings and append an audit event atomically. |
| `GET /dashboard` | Read recent workspace activity for the authenticated owner. |

The setup token travels in the setup link fragment, is removed from the address bar, and is submitted in the local API request body. All authenticated reads and writes derive the owner from the session. Sleep and availability may cross midnight, must have distinct endpoints, and cannot overlap. Future metric panels show empty states until their source modules exist.

## Phase 2 · Goals and planning

1. In **My Goals**, create a Weekly or Daily goal. Record its detailed description, target date, priority and expected outcome. Daily goals also require an estimate. Configure Life, Yearly and other long-range objectives in **Settings → Goal Configuration**. Existing parent links continue to inform scheduling.
2. In **Tasks**, add the work, estimate, associated goal, and prerequisites. Open task details for priority, deadlines, verification flags, and fixed commitments. Mark a missed task and record the cause before reopening it. Completion is self-reported until the assessment phase.
3. In **Growth Planner**, select Monthly, the earliest scheduling date, and the tasks. Review the dated slots and approve. Select Weekly to allocate work from an approved month. A week spanning two months can draw on both approved monthly versions.
4. In **Daily Planner**, review new commitments and generate a proposal from that day's approved weekly assignments. Resolve any capacity, deadline, or prerequisite issue before approval. The scheduler uses timezone-aware elapsed minutes, fixed reservations, sleep and break windows. Flexible work fits within saved availability. Owner-edited fixed tasks retain their explicit local date and start time.
5. Review decisions under **Plans and version history**. Changes of day, scope, fixed slots or upstream version require review. A reevaluation with the same daily scope and fixed slots can be approved automatically within the same day's available hours. A restore creates a new proposal and rechecks current feasibility. Parent revisions leave earlier child versions visible with a reconciliation notice. To release work for another period, propose a reduced assignment in the original period first.

The dashboard reads today's approved slots, pending tasks and goal counts. Goal and task changes update the workspace history.

### Optional AI planning

Open **AI Assistant** to ask about career, learning, goals, scheduling or past setbacks. Each send retrieves a bounded selection from the owner’s database, including active goals, tasks, approved plans, calendar commitments, recorded progress and missed-task reviews. Recent conversation turns provide context for follow-ups. Questions and replies are stored together in the existing consultation table. The conversation supports loading earlier messages after a reload.

### Local AI on Apple Silicon

Install Ollama for macOS. Start its loopback service, then explicitly download the initial model once. Model installation and dependency installation require internet access.

```sh
OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1 OLLAMA_MAX_LOADED_MODELS=1 ollama serve
```

In another terminal run `ollama pull qwen3:1.7b`. Open **Settings → AI Configuration**, select the installed model, enable local AI and personal memory, save and test the connection. Dayframe uses loopback HTTP, validates local weights, serializes inference, reserves output space in a 2,048–4,096 token window and releases idle models after 45 seconds. Ollama handles model loading. Dayframe never pulls a model on startup. Chat, planning, calendar, assessments and record retrieval operate locally after setup. You can switch to another installed local model in the same settings. [Ollama local operation](https://docs.ollama.com/faq)

**Personal memory** in the Assistant allows you to review, correct, link or delete preferences, decisions, summaries, learning evidence and outcomes. Message options let you save an edited summary or delete a turn and its linked memories. Use **Settings → Personal data** to export the workspace or erase personal records. Proposal retention applies separately to roadmap and event-preparation content.

The Personal Context and Memory Service reads PostgreSQL when a request is made. It uses the question, date range, active goal revisions and foreign keys to retrieve relevant evidence. Time Tracker, Assessments, Mistake Tracker and Discipline Manager write to the same owner-scoped records. Approved plans, source tasks, status history, calendar reservations, commitments, previous recommendations and reviewed assessment outcomes can all inform a response. An assistant-proposed calendar or planning action requires explicit owner approval and passes through the regular scheduling services. Roadmaps and event preparation can use the same context when personal memory is enabled.

For semantic search on the bundled macOS database, install Homebrew’s **pgvector** formula before running the launcher. Dayframe loads the extension matching PostgreSQL 18. On a separate PostgreSQL installation, install pgvector for that server version. Run `scripts/enable-memory-vector.sql` against the Dayframe database if the extension was installed after the local AI migration. Memory records are indexed using Ollama embeddings from the selected local model. Search checks the model and record revision. Corrections invalidate older vectors and deletions cascade. **Index next records** processes older records in bounded batches. The AI Configuration screen shows actual index coverage. SQL lookup remains available during model downtime.

With Ollama running and Qwen installed, run `DAYFRAME_LIVE_OLLAMA=1 npm test` to exercise real inference against an isolated PostgreSQL fixture. The check stores a unique interview room, asks Qwen to retrieve it, reloads the answer, runs a technical assessment and requests a review of tested JavaScript. Ordinary regression tests use a local protocol fixture so they also run while the runtime is disconnected.

The Assessments page supports conceptual questions, technical interviews and follow-ups. A local-model evaluation records its score and feedback. The JavaScript practical uses a separate QuickJS WebAssembly runtime per test case, with a bounded heap, stack and execution deadline. Code receives only the exercise input. The discipline engine checks the approved daily task completion rate, logged study time, distraction limits and deterministic practical verification. This web application reports eligibility. Device-level enforcement belongs to the future desktop integration.

### Goal history and migration

**Settings → Goal History** shows created, edited, completed, cancelled and archived goals, their parent links, revision snapshots and retained AI recommendations. Reopen a goal there to resume work. The goal settings migration extends existing goal rows and records a baseline for each legacy record in a single transaction. Existing completion flags, creation dates, IDs, associations, and plan versions are preserved. Older descriptions and completion dates appear only if they were recorded. Subsequent changes capture the goal fields at the time of the change. Retained AI review text follows the configured proposal retention period, and approvals remain in the goal audit trail.

## Phase 3 · Calendar and Daily Life Manager

Use Calendar to add timed commitments or inclusive all-day trips. Day, week, month and agenda views use your workspace timezone. Daily, weekly and monthly series repeat in the event timezone through the date you select (up to two years). Monthly dates absent from a month and later occurrences in a daylight-saving gap are skipped. Each occurrence can be edited individually. Cancellation can apply to one occurrence or all remaining occurrences.

Daily Life Manager shows commitments, packing checklists and conflicts for a 30-day window. Open an event to review preparation, change estimates and approve selected tasks into the shared task system. If you choose to create a preparation goal, it is created together with its tasks. Optional AI suggestions use your local AI and personal memory settings. Category-based checklists work locally.

Planning reserves event times, all-day trips and travel/preparation buffers. An eligible same-day adjustment to an existing daily plan is versioned automatically. Review larger conflicts and recalculate the affected plans from Event details. Fixed commitments stay reserved. Preparation tasks must fit before the event's reserved start. Reminders appear inside the signed-in app and remain available on return until dismissed.

The Phase 3 migration adds calendar occurrences, packing items, optional event links on tasks and a purpose field for AI requests. Apply it with the existing backup and migration procedure.

## Phase 4 · Discipline Manager

Open Discipline Manager to add an application or an exact website hostname. New restrictions start with 80% completion of today's approved tasks, the shared 30-minute study minimum, a passed coding exercise and a 15-minute access window. Each threshold and duration is editable. Existing policies keep their saved task, study and distraction thresholds. Approved educational hostnames and disabled restrictions are exempt.

Normal focus applies each policy. Strict also requires a local interview or conceptual score of at least 80%. Free time waives the distraction limit while keeping work, study and verification requirements. Only the most recent graded attempt of each format on the workspace date supplies daily proof. A completed task flagged for verification counts after a passing local assessment linked to that task. Logged study minutes come from Time Tracker.

In Assessments, select a verification task, answer local questions and use follow-ups to practice weak concepts. JavaScript exercises run isolated deterministic tests and show the expected and actual result for each case. Request a local code review to discuss the implementation and its explanation with Ollama.

Only the owner can start a simulated access window. The backend checks current evidence, limits the window to the end of the workspace day and records the result in restriction history. Editing the policy or saving focus settings closes affected windows. Personal data export includes the history. The web phase simulates access inside Dayframe. System-wide app and browser blocking belongs to the macOS phase.
