# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
bun run dev       # Dev server on port 8080 (proxies /api to localhost:3000)
bun run build     # TypeScript + Vite build → dist/
bun run compile   # TypeScript type-checking only
bun run pwa       # Build + preview PWA
bun test ./src    # Web tests (plain `src` also matches backend/src)

cd backend
bun run dev           # API with watch mode on port 3000
bun test              # Unit tests; TEST_DATABASE_URL=<throwaway DB> adds the API ones
bun run db:generate   # New migration from the drizzle schema
bun run db:migrate    # Apply migrations
bun run import        # Load a Firestore dump into Postgres
bun run user:create   # Create a login / reset a password
bun run token create <name> --scope read|write   # API token for another service (list | revoke <id>)

docker compose up -d --build   # Whole stack locally: postgres + api + nginx
```

### iOS app (`ios/`)

Native SwiftUI client (iOS 18+) against the same `/api`. XcodeGen project: `project.yml` is the source, `Finance.xcodeproj` is generated and ignored. Use Xcode 27 (`/Applications/Xcode.app`); the selected `Xcode_26.1.1` has no iOS platform installed.

```bash
cd ios
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
xcodegen generate
xcodebuild -project Finance.xcodeproj -scheme Finance -destination 'platform=iOS Simulator,name=iPhone 17 Pro' -derivedDataPath build build
xcrun simctl launch booted it.davideghiotto.finance -demo -initialTab stats   # DEBUG sample data, no network
xcodebuild ... -configuration Release -destination 'id=<udid>' -allowProvisioningUpdates build
xcrun devicectl device install app --device <udid> build/Build/Products/Release-iphoneos/Finance.app
# TestFlight (bump CURRENT_PROJECT_VERSION in project.yml first)
xcodebuild archive -project Finance.xcodeproj -scheme Finance -configuration Release -destination 'generic/platform=iOS' -archivePath build/Finance.xcarchive -allowProvisioningUpdates
xcodebuild -exportArchive -archivePath build/Finance.xcarchive -exportOptionsPlist Support/ExportOptions.plist -exportPath build/export -allowProvisioningUpdates
```

`xcodebuild test ...` runs `FinanceTests` (offline outbox / sync, against a stubbed URLProtocol).

- Auth: reads the `fin_session` JWT from the login response, keeps it in the Keychain, sends it as `Authorization: Bearer`. Optional Face ID sign-in (`Core/Biometrics.swift`) stores email + password behind `.biometryCurrentSet` and renews the session with them when it lapses; password stays the default.
- Offline first (`Core/AppStore.swift`, `Core/Persistence.swift`): last server state + outbox in `ledger.json` (Application Support). Writes apply locally at once (`local-` ids) and replay in order when the server is reachable; server reads are overlaid with queued writes. SSE `/api/events` triggers re-reads.
- Recurring: calls `POST /api/recurring/sync`; falls back to the local port of `src/services/recurring.ts` on a server without that route.
- Targets: `Finance` (app + App Intents for Siri/Shortcuts), `FinanceWidgets` (WidgetKit; compiles `Core/Models.swift`, `Core/Persistence.swift`, `Design/Theme.swift`), `FinanceTests`. App and widget share `group.it.davideghiotto.finance`, where the snapshot lives. Deep links: `finance://add[?type=income]`.
- Budgets live in `settings/budgets` (`{ limits: { <categoryId>|total: number } }`); groceries/todo use the checklist routes; both go through the outbox.
- Category names carry emoji (`travel ✈️`): `Category.emoji` is the avatar, `Category.title` the label.
- Push (`Core/Push.swift`, `Features/NotificationsView.swift`): permission asked from Profile › Notifications, token registered at `POST /api/push/devices` with per-device prefs; sandbox vs production is read from the embedded provisioning profile. Taps route via the payload's `open` (`bank`/`inbox`/`budgets`/`activity`). Server side: `backend/src/lib/apns.ts` (HTTP/2, .p8 token auth) and `lib/notify.ts` (budget 80%/100%, the other person's expense over their threshold, new bank movements, consent ending; `notifications_sent` dedupes; bank checks every 10 min). Env: `APNS_KEY` (or `APNS_KEY_FILE`), `APNS_KEY_ID`, optional `APNS_TEAM_ID`, `APNS_TOPIC`; without a key push is off.
- Apple Pay auto-logging: the `LogCardPaymentIntent` Shortcuts action ("Log Card Payment") for a Wallet automation; parsing and category learning in `Core/CardPayment.swift`, setup guide in Profile (`CardSetupView`).
- Categories, tags and recurring templates are managed from Profile (`Features/ManageView.swift`, `Core/Manage.swift`). They write straight to the API, not through the outbox: offline the edit is refused. Resuming a paused template moves `lastPeriod` to now (`resumePeriod`, same rule on the web), because the server back-fills every month after it. Screenshots: `-initialTab profile -manage categories|tags|recurring [-manageEdit 1]`.

## Tech Stack

- **React 18** with React Router v6 (lazy-loaded pages)
- **Zustand** for state management (stores: user, ledger, ui, toast, category, tag, sync, loading)
- **Backend**: Bun + Hono + Drizzle ORM over **Postgres 17** (`backend/`)
- **Tailwind CSS 3** with Radix UI primitives (shadcn/ui pattern)
- **Recharts** for statistics visualizations
- **Vite 5** with vite-plugin-pwa (Workbox service worker)
- **Bun** as package manager

## Architecture

### Data Flow

REST + SSE → Zustand stores → React components. The `DataBaseClient` in `src/api/db.ts` is still the single API layer; it now calls the backend instead of Firestore, keeping every signature it had. Real-time subscriptions use the same `getRT()` pattern: the server announces which collection changed over `/api/events`, and `getRT` re-reads that collection.

### Key Patterns

- **Ledger store** (`src/stores/ledger.ts`): transactions by year with live subscriptions, optimistic save, undo-able delete, budgets; screens read it through `transactionsIn` / `summarize` / `budgetUsage`
- **Categories** have a `type` field (expense/earning) and `excludeFromBudget` flag — budget calculations must respect this
- **Protected routes** redirect to `/login`; the session is checked once at boot by `checkUserIsLoggedIn` in `src/api/auth.ts`
- **Auth**: email + password, Argon2id, httpOnly session cookie. No signup route — accounts come from `bun run user:create`
- **API tokens** (`api_tokens`, `src/lib/tokens.ts`): `Authorization: Bearer fin_…` for other services (autocratico). Only the SHA-256 is stored. `read` = GET only; `write` = GET + changes to `/api/transactions*`; anything else is 403. They also open `/api/events`. autocratico reaches the API on `dokploy-network` as `http://finance-api:3000`
- **Bank feeds** (`backend/src/lib/enablebanking.ts`, `bank-sync.ts`, `routes/bank.ts`, page `/bank`): read-only PSD2 via Enable Banking in free "restricted" mode (only accounts linked to the app in its Control Panel). Consent per bank lasts ≤180 days, renewed from the Bank page. Booked movements land in `bank_transactions` and never become transactions on their own: the inbox imports, links (to a hand-typed match) or dismisses them. Sync every `BANK_SYNC_HOURS` (default 12; banks cap unattended reads at ~4/day), "Sync now" passes the PSU IP so it is not capped. Env: `ENABLE_BANKING_APP_ID`, `ENABLE_BANKING_KEY`
- **Bank matching and FX** (`backend/src/lib/bank-match.ts`, `bank-pair.ts`, `fx.ts`): a movement auto-links to a typed transaction with the same type, the same euro amount to the cent, ±3 days, and exactly one candidate on each side (`matched_by` = auto/manual/import/unlinked; `POST /bank/transactions/:id/unlink` undoes it and it is never re-paired). Runs after each sync and after transaction writes, under a Postgres advisory lock. Foreign-currency movements/balances get `amount_eur`/`balance_eur` from the bank's instructed amount, else ECB reference rates (no key; prod needs outbound HTTPS to www.ecb.europa.eu). iOS bank actions are queued offline in `bank.json`
- **Profile photo** (`routes/profile.ts`, `lib/photo.ts`, iOS `Core/ProfilePhoto.swift`, web `src/api/profile.ts`, `src/ui/UserAvatar.tsx`): clients crop to a square and shrink to 512 px, `PUT /api/profile/photo` `{ image: dataURL }` (JPEG/PNG/WebP by magic bytes, ≤1.5 MB) into `user_photos` (bytea); `photoURL` becomes `/api/profile/photo/<uid>?v=<ms>` (auth required, immutable cache). Change feed `profile` makes other devices re-read `/auth/me`. Avatar = photo in a lime ring, else initials on lime
- **Lists: search, notes, photos** (`routes/checklists.ts`, iOS `ListsView` + `ChecklistItemSheet`, web `src/features/lists/*`): the add field also filters (contains; case/accents ignored; done items included), and adding a name that already exists ticks it back on instead of making a copy. Items have `note` and `photoURL` (`/api/<list>/photo/<id>?v=<ms>`, bytes in `item_photos`, deleted with the item). Clients compress photos to ≤1280 px JPEG, aiming at 300 KB (`lib/image.ts`, `ItemPhoto`). On iOS both go through the outbox (`listPhoto` carries the JPEG); `ChecklistPayload.note` is sent only when changed, so a tick never overwrites a note
- **Investments** (`lib/investments.ts`, `lib/prices.ts`, `lib/investments-sync.ts`, `routes/investments.ts`): positions typed in by hand (no broker API) in `holdings`, priced from Yahoo Finance's public chart endpoint by `symbol` (unofficial, no key; `manualPrice` as fallback), converted with ECB rates; refreshed every 3 h and on stale reads; daily totals in `investment_snapshots`. `GET /api/investments/projection`: 2000-path Monte Carlo, expected return is the user's assumption (default 6%), spread from the mix's historical volatility; prefs in `settings/investing`. Net worth points split into `cash` + `investments` (null before tracking). Trade Republic cash is already a bank account: only securities go here
- **Net worth** (`lib/networth.ts`, `routes/networth.ts`, `GET /api/networth`): daily `balance_snapshots` written on sync; months without full snapshots are estimated (bank movements, else ledger) and drawn dashed. Savings goal in `settings/goal` `{ amount, date?, label? }`. **Year in review**: iOS `WrappedView`, web `/wrapped/:year`, built on device from the ledger
- **CSV export** (`ios/Finance/Core/CSV.swift`, `src/services/export.ts`): RFC 4180, UTF-8 BOM, dot decimals, formula-injection guard; from Activity and Stats › Year. The iOS app also runs on iPad (sidebar layout when the width is regular; iPhone layout unchanged)
- **Admin system**: `is_admin` column on the user row, surfaced as `AppUser.isAdmin`
- **Recurring transactions** are generated server-side (`backend/src/lib/recurring.ts`): hourly scheduler plus `POST /api/recurring/sync`, each template row locked so a month is created once. "Today" uses `RECURRING_TZ` (default Europe/Rome); `RECURRING_SCHEDULER=off` disables the timer
- **Web offline** (`src/stores/{outbox,cache}.ts`, `src/lib/outbox.ts`): transaction writes paint at once and queue per user in localStorage; replayed in order on start, on `online`, when the event stream reconnects, and every 30 s. Creates carry a client-made id the server keeps (`clientId` in `backend/src/lib/id.ts`), so a replay never duplicates. The user, this and last year, categories, tags and budgets are cached, so the app opens offline. Everything else goes straight to the API (`trackWrite`)
- **Forecast and subscriptions** (`backend/src/lib/{cadence,forecast,recurring-events}.ts`, `routes/forecast.ts`, web `src/features/planning/*`, iOS `ForecastView`, `SubscriptionsView`): "safe to spend" = total budget (else income, booked + expected) − spent − bills still to come, from templates and charges recognised by cadence
- **Payer and splits** (`lib/settle.ts`, `routes/household.ts`): `paidBy` = uid; null means shared or not set. Absent on create = the signed-in person, absent on update = unchanged. Household = `is_admin` users. Settle-up is opt-in and even, and leaves budget-excluded categories out. A split payment is several transactions with one `splitId`; the bank matcher sums them
- **Bank rules and transfers** (`lib/bank-auto.ts`, `lib/bank-automate.ts`, `routes/bank-rules.ts`): after auto-match, transfers between own accounts are dismissed (IBAN or owner-name evidence, one candidate each side, ±3 days), then rules import or dismiss (longest pattern wins, skipped when a similar typed transaction exists). `matched_by` = `transfer`/`rule`; what a person restores is `unlinked` and never touched again. `bank_accounts.owner_id` sets the payer of imports
- **Savings pots**: `settings/goals` `{ goals: [{ id, label, amount, saved, date? }] }`, separate from the net worth goal in `settings/goal`

### Styling

- The web mirrors the iOS app (`ios/Finance/Design/Theme.swift` is the reference): screens in `src/features/*`, shared pieces in `src/ui/*` (kit, Sheet, MonthSwitcher, format), shell/tab bar/composer in `src/app/*`, state in `src/stores/{ledger,ui,toast}.ts`
- Colors are CSS-var RGB triplets in `src/style.css` (`:root` + `.dark`), exposed as Tailwind tokens: canvas, surface, well, chip, line, ink/ink-2/ink-3, lime, income, expense, violet, warn. Appearance system/light/dark (`useTheme`)
- Font: system stack (SF Pro on Apple). Logo: `design/logo-ring.svg` (budget ring around €)
- `bun run dev` then open `/?demo`: dev-only sample backend (`src/api/demo.ts`), no server or login; `?demo=off` leaves it. Never in builds
- UI components in `src/components/ui/` use `cn()` utility (clsx + tailwind-merge)

## Deployment

- **Production is the homelab mini PC** (`debian`, 192.168.15.131), serving `finance.davideghiotto.it` through a Cloudflare tunnel and Traefik. Dokploy project `finance`, compose service `finance`, file `docker-compose.dokploy.yml`: `postgres`, `api` (Bun), `web` (nginx serving `dist/` and proxying `/api`), plus a nightly `pg_dump` sidecar. The API applies migrations on boot.
- **Pushing `main` deploys to production.** The `finance-autodeploy-autodeploy-1` container on the homelab polls GitHub `main` every 60 s and queues the Dokploy deploy (Dokploy is LAN-only, `dokploy.homelab.davideghiotto.it`, so GitHub cannot call its webhook). Manual redeploy: Dokploy UI, or `POST /api/compose.deploy` with an API key.
- GitHub Actions (`.github/workflows/ci.yml`) lints, type-checks, builds and tests (backend with a Postgres service). `ops/autodeploy.sh` deploys a commit only when its CI run succeeded; see `ops/README.md` for installing it on the homelab.
- Firebase is retired. `firebase.json`, `.firebaserc` and the `firestore.*` files are kept as an inert rollback path — nothing reads them.
- Migration runbook, backup and cutover: **MIGRATION.md**.
