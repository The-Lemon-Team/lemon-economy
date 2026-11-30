# Lemon Economy

Standalone **Double-Entry Ledger**, hierarchical **`PostgreSQL ltree` transaction tree**, **isolated `sandbox` schema**, **Tower showcases**, **MCP server**, and **reusable Angular 18 UI components** (`@lemon/economy-ui` + `@lemon/economy-sdk`).

---

## Key Architecture Highlights

1. **Append-Only Double-Entry Ledger (`LedgerService`)**
   - Every transaction enforces `SUM(delta) = 0` inside `economy_ledger_entries` with row-level `SELECT ... FOR UPDATE` locking and overdraft protection on non-system accounts.
   - Multi-way `SPLIT` payouts support basis points (`shareBps`), explicit participant amounts, and equal splits, routing unallocated BPS remainder back to tower/emitter reserve (`TOWER_RESERVE`).
   - Deterministic `idempotency_key` deduplication and per-transaction `balance_after` snapshots.

2. **PostgreSQL `ltree` Transaction Trees**
   - Every transaction stores `parent_tx_id`, `root_tx_id`, and `tree_path LTREE` indexed with `GIST`.
   - Subtree queries (`/api/economy/transactions/subtree/:prefix`) and hierarchical forests (`/api/economy/transactions/tree`) reconstruct full causal flows: `MINT -> REWARD -> SPLIT -> ESCROW_LOCK -> ESCROW_RELEASE -> LOT_PURCHASE`.

3. **Schema-Level Sandbox Isolation (`public` vs `sandbox`)**
   - Zero risk of forgetting `WHERE realm = ...`: [`RealmInterceptor`](./server/src/database/realm.interceptor.ts) binds each request (`?realm=sandbox` or `x-economy-realm: sandbox`) via `AsyncLocalStorage`, and [`DatabaseService`](./server/src/database/database.service.ts) sets `SET LOCAL search_path TO <schema>, public` inside every transaction.
   - [`EconomyBusService`](./server/src/economy/economy-bus.service.ts) partitions SSE streams per realm and **suppresses all NATS broadcasts** in `sandbox`.
   - Built-in snapshot cloning (`POST /api/economy/sandbox/clone`), scenario runner (`POST /api/economy/sandbox/simulate`), balance diffing (`GET /api/economy/sandbox/status`), and reset (`POST /api/economy/sandbox/reset`).

4. **AI-Ready MCP Server (12 Tools)**
   - JSON-RPC 2.0 endpoint on `:4329/mcp` (standalone HTTP), `/api/mcp`, or stdio (`economy-mcp.stdio.ts`).
   - All domain tools accept `realm: 'live' | 'sandbox'`, plus dedicated `economy_sandbox_status`, `economy_sandbox_clone`, `economy_sandbox_simulate`, and `economy_sandbox_reset` tools.

5. **Reusable Packages for External Apps**
   - `@lemon/economy-sdk` (`packages/economy-sdk`): shared TypeScript domain types, `buildTransactionForest`, and `LemonEconomyClient` (with `.withRealm('sandbox')`).
   - `@lemon/economy-ui` (`web/projects/economy-ui`): standalone Angular 18 `OnPush` components:
     - `<lemon-economy-tx-tree>`
     - `<lemon-economy-tower-card>`
     - `<lemon-economy-achievements>`

---

## Project Layout

```text
lemon-economy/
├── packages/economy-sdk/       # Shared types, ltree forest builder, HTTP client
├── server/                     # NestJS API + PostgreSQL ltree + Sandbox + MCP server
│   ├── src/database/           # DDL, RealmContext (AsyncLocalStorage), RealmInterceptor
│   ├── src/economy/            # LedgerService, SandboxService, EconomyBusService
│   ├── src/space/              # Tower showcases, tasks, lots, achievements, assets
│   └── test/                   # Unit & integration test suite (tsx --test)
├── web/                        # Angular 18 + Tailwind UI (Split View Live vs Sandbox)
│   └── projects/economy-ui/    # Exportable standalone Angular components
└── docker/                     # Multi-stage API & Nginx Web Dockerfiles
```

---

## Quick Start (Docker Compose)

1. Copy environment template:
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL (`ltree`), API, MCP, and Web UI:
   ```bash
   docker compose up -d --build
   ```
3. Endpoints:
   - **Web UI (Canvas, Trees & Sandbox Diff):** `http://localhost:4220`
   - **REST API & Swagger:** `http://localhost:3020/api/health` · `http://localhost:3020/api/docs`
   - **MCP Server (JSON-RPC 2.0):** `http://localhost:4329/mcp`
   - **PostgreSQL (`public` & `sandbox`):** `localhost:5443`

---

## Local Development & Tests

```bash
npm run build:sdk
npm run test:server
npm run build:web
npm run test:web
```

> **Security Note:** This service is designed to run behind an internal network or API gateway. Add an authentication/API-key guard before exposing mutation endpoints (`POST` / `PATCH`) directly to the public internet.
