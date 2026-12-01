export const ECONOMY_EXTENSION_STATEMENTS: string[] = [
  `CREATE EXTENSION IF NOT EXISTS ltree;`,
];

export const ECONOMY_TABLE_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS economy_accounts (
    id TEXT PRIMARY KEY,
    owner_type TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    tower_element TEXT,
    workstation_user TEXT,
    avatar_icon TEXT,
    role_label TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS idx_economy_accounts_tower ON economy_accounts(tower_element);`,
  `CREATE INDEX IF NOT EXISTS idx_economy_accounts_owner ON economy_accounts(owner_type, owner_id);`,

  `CREATE TABLE IF NOT EXISTS economy_balances (
    account_id TEXT NOT NULL REFERENCES economy_accounts(id) ON DELETE CASCADE,
    currency TEXT NOT NULL,
    amount BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (account_id, currency)
  );`,

  `CREATE TABLE IF NOT EXISTS economy_ledger_transactions (
    id TEXT PRIMARY KEY,
    parent_tx_id TEXT REFERENCES economy_ledger_transactions(id) ON DELETE SET NULL,
    root_tx_id TEXT NOT NULL,
    tree_path LTREE NOT NULL,
    kind TEXT NOT NULL,
    currency TEXT NOT NULL,
    amount BIGINT NOT NULL,
    tower_element TEXT,
    task_id TEXT,
    proposal_id TEXT,
    lot_id TEXT,
    project_slug TEXT NOT NULL DEFAULT 'lemon-space',
    workstation_user TEXT,
    issuer TEXT NOT NULL DEFAULT 'genesis-emitter',
    reason TEXT,
    participants JSONB NOT NULL DEFAULT '[]'::jsonb,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    idempotency_key TEXT UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS idx_ledger_tx_tree_path_gist ON economy_ledger_transactions USING GIST (tree_path);`,
  `CREATE INDEX IF NOT EXISTS idx_ledger_tx_root ON economy_ledger_transactions(root_tx_id);`,
  `CREATE INDEX IF NOT EXISTS idx_ledger_tx_tower ON economy_ledger_transactions(tower_element, created_at DESC);`,
  `CREATE INDEX IF NOT EXISTS idx_ledger_tx_task ON economy_ledger_transactions(task_id);`,

  `CREATE TABLE IF NOT EXISTS economy_ledger_entries (
    id TEXT PRIMARY KEY,
    tx_id TEXT NOT NULL REFERENCES economy_ledger_transactions(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES economy_accounts(id) ON DELETE CASCADE,
    currency TEXT NOT NULL,
    delta BIGINT NOT NULL,
    balance_after BIGINT NOT NULL,
    share_bps INTEGER,
    role TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS idx_ledger_entries_tx ON economy_ledger_entries(tx_id);`,
  `CREATE INDEX IF NOT EXISTS idx_ledger_entries_acc ON economy_ledger_entries(account_id, created_at DESC);`,

  `CREATE TABLE IF NOT EXISTS space_tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    tower_element TEXT,
    issuer TEXT NOT NULL DEFAULT 'genesis-emitter',
    reward_amount BIGINT NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'AP',
    rewards JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'OPEN',
    assignee_actor_id TEXT,
    participants JSONB NOT NULL DEFAULT '[]'::jsonb,
    steps JSONB NOT NULL DEFAULT '[]'::jsonb,
    retained_by_emitter BOOLEAN NOT NULL DEFAULT TRUE,
    project_slug TEXT NOT NULL DEFAULT 'lemon-space',
    source_board_id TEXT,
    source_note_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
  );`,
  `CREATE INDEX IF NOT EXISTS idx_space_tasks_tower_status ON space_tasks(tower_element, status);`,

  `CREATE TABLE IF NOT EXISTS space_lots (
    id TEXT PRIMARY KEY,
    tower_element TEXT NOT NULL,
    owner_actor_id TEXT,
    title TEXT NOT NULL,
    description TEXT,
    kind TEXT NOT NULL DEFAULT 'SERVICE',
    price_amount BIGINT NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'AP',
    status TEXT NOT NULL DEFAULT 'OPEN',
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS idx_space_lots_tower ON space_lots(tower_element, status);`,

  `CREATE TABLE IF NOT EXISTS space_achievements (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    image_url TEXT NOT NULL,
    badge_icon TEXT,
    tower_element TEXT,
    awarded_by TEXT NOT NULL DEFAULT 'ThinkPad Hero',
    recipient_actor_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    recipient_names JSONB NOT NULL DEFAULT '[]'::jsonb,
    note_ref TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,

  `CREATE TABLE IF NOT EXISTS space_tower_assets (
    id TEXT PRIMARY KEY,
    tower_element TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    kind TEXT NOT NULL DEFAULT 'IMAGE',
    media_url TEXT NOT NULL,
    thumbnail_url TEXT,
    actor_id TEXT,
    tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS idx_space_assets_tower ON space_tower_assets(tower_element, created_at DESC);`,

  `CREATE TABLE IF NOT EXISTS space_tower_states (
    tower_element TEXT PRIMARY KEY,
    is_open BOOLEAN NOT NULL DEFAULT TRUE,
    tasks_board_id TEXT,
    resources JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `ALTER TABLE space_tower_states ADD COLUMN IF NOT EXISTS tasks_board_id TEXT;`,
];

export const ECONOMY_DDL_STATEMENTS: string[] = [
  ...ECONOMY_EXTENSION_STATEMENTS,
  ...ECONOMY_TABLE_STATEMENTS,
];
