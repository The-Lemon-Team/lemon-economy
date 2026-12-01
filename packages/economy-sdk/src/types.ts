export type EconomyRealm = 'live' | 'sandbox';
export type TowerElement = 'GENESIS' | 'FIRE' | 'AIR' | 'WATER' | 'EARTH';
export type AccountOwnerType = 'SYSTEM' | 'EMITTER' | 'TOWER' | 'CHARACTER' | 'ESCROW' | 'EXTERNAL';
export type EconomyCurrency = 'AP' | 'GAP' | 'FP' | 'CLAY' | 'DEW' | 'EMBER' | 'BREEZE';
export type LedgerTxKind =
  | 'MINT'
  | 'REWARD'
  | 'SPLIT'
  | 'TRANSFER'
  | 'ESCROW_LOCK'
  | 'ESCROW_RELEASE'
  | 'LOT_PURCHASE'
  | 'FEE'
  | 'LEGACY_IMPORT';

export interface EconomyAccountView {
  id: string;
  ownerType: AccountOwnerType;
  ownerId: string;
  displayName: string;
  towerElement: TowerElement | null;
  workstationUser: string | null;
  avatarIcon: string | null;
  roleLabel: string | null;
  balances: Record<string, number>;
}

export interface TxParticipantShare {
  accountId?: string;
  actorId: string;
  actorName?: string;
  user?: string;
  role?: string;
  shareBps?: number;
  amount?: number;
}

export interface LedgerEntryView {
  id: string;
  txId: string;
  accountId: string;
  accountName?: string;
  ownerType?: AccountOwnerType;
  ownerId?: string;
  currency: string;
  delta: number;
  balanceAfter: number;
  shareBps: number | null;
  role: string | null;
}

export interface LedgerTransactionView {
  id: string;
  parentTxId: string | null;
  rootTxId: string;
  treePath: string;
  kind: LedgerTxKind;
  currency: string;
  amount: number;
  towerElement: TowerElement | null;
  taskId: string | null;
  proposalId: string | null;
  lotId: string | null;
  projectSlug: string;
  workstationUser: string | null;
  issuer: string;
  reason: string | null;
  participants: TxParticipantShare[];
  entries: LedgerEntryView[];
  createdAt: string;
}

export interface TransactionTreeNode {
  tx: LedgerTransactionView;
  children: TransactionTreeNode[];
  subtreeAmount: number;
}

export interface SpaceTaskStep {
  stepId: string;
  title: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'DONE';
  assigneeActorId?: string | null;
  completedAt?: string | null;
}

export interface SpaceTaskView {
  id: string;
  title: string;
  description: string | null;
  towerElement: TowerElement | null;
  issuer: string;
  rewardAmount: number;
  currency: string;
  rewards: Array<{ currency: string; amount: number }>;
  status: 'OPEN' | 'IN_PROGRESS' | 'UNDER_REVIEW' | 'COMPLETED';
  assigneeActorId: string | null;
  participants: string[];
  steps: SpaceTaskStep[];
  retainedByEmitter: boolean;
  projectSlug: string;
  sourceBoardId: string | null;
  sourceNoteId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface SpaceLotView {
  id: string;
  towerElement: TowerElement;
  ownerActorId: string | null;
  title: string;
  description: string | null;
  kind: 'ORDER' | 'SERVICE' | 'ASSET_PACK' | 'BOOST';
  priceAmount: number;
  currency: string;
  status: 'OPEN' | 'RESERVED' | 'FULFILLED' | 'PAUSED';
  createdAt: string;
  updatedAt: string;
}

export interface AchievementView {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  badgeIcon: string | null;
  towerElement: TowerElement | null;
  awardedBy: string;
  recipientActorIds: string[];
  recipientNames: string[];
  noteRef: string | null;
  createdAt: string;
}

export interface SpaceAssetView {
  id: string;
  towerElement: TowerElement;
  title: string;
  description: string | null;
  kind: 'IMAGE' | 'VIDEO' | 'DOC' | 'ICON' | 'BLUEPRINT';
  mediaUrl: string;
  thumbnailUrl: string | null;
  actorId: string | null;
  tags: string[];
  createdAt: string;
}

export interface TasksBoardMigrationReport {
  sourceUrl: string;
  boardsEnsured: string[];
  tasksScanned: number;
  tasksMigrated: number;
  tasksSkipped: number;
  boardMapping: Record<string, string>;
}

export interface TowerCardView {
  towerElement: TowerElement;
  title: string;
  subtitle: string;
  isOpen: boolean;
  tasksBoardId?: string;
  timelinesBoardId?: string;
  towerAccount: EconomyAccountView;
  memberAccounts: EconomyAccountView[];
  ownBalances: Record<string, number>;
  membersBalances: Record<string, number>;
  totalBalances: Record<string, number>;
  tasks: SpaceTaskView[];
  lots: SpaceLotView[];
  achievements: AchievementView[];
  assets: SpaceAssetView[];
  transactionsTree: TransactionTreeNode[];
  recentTransactionsCount: number;
}

export interface EconomyOverviewView {
  towers: TowerCardView[];
  accounts: EconomyAccountView[];
  recentTransactions: LedgerTransactionView[];
  transactionForest: TransactionTreeNode[];
  achievements: AchievementView[];
  workstationStats: Record<string, { txCount: number; totalsByCurrency: Record<string, number> }>;
  totalsByCurrency: Record<string, number>;
}

export interface SandboxBalanceDiffItem {
  accountId: string;
  displayName: string;
  ownerType: AccountOwnerType;
  towerElement: TowerElement | null;
  currency: string;
  liveAmount: number;
  sandboxAmount: number;
  delta: number;
}

export interface SandboxStatusView {
  realm: 'sandbox';
  accountsCount: number;
  transactionsCount: number;
  treeRootsCount: number;
  entriesCount: number;
  tasksCount: number;
  lotsCount: number;
  achievementsCount: number;
  brokenTxCount: number;
  zeroSumOk: boolean;
  totalsByCurrency: Record<string, number>;
  diffs: SandboxBalanceDiffItem[];
}

export interface SandboxSimulationReport {
  scenario: string;
  stepsExecuted: string[];
  createdTransactionIds: string[];
  negativeChecksPassed: string[];
  status: SandboxStatusView;
}

/**
 * Builds a deterministic forest of TransactionTreeNode items from flat ledger transactions.
 */
export function buildTransactionForest(transactions: LedgerTransactionView[]): TransactionTreeNode[] {
  const byId = new Map<string, TransactionTreeNode>();
  const ordered = [...transactions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const tx of ordered) {
    byId.set(tx.id, { tx, children: [], subtreeAmount: tx.amount });
  }

  const roots: TransactionTreeNode[] = [];
  for (const tx of ordered) {
    const node = byId.get(tx.id)!;
    const parent = tx.parentTxId ? byId.get(tx.parentTxId) : undefined;
    if (parent && parent !== node) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const computeSubtree = (node: TransactionTreeNode): number => {
    let sum = node.tx.amount;
    for (const child of node.children) {
      sum += computeSubtree(child);
    }
    node.subtreeAmount = sum;
    return sum;
  };

  for (const root of roots) {
    computeSubtree(root);
  }

  return roots.sort((a, b) => b.tx.createdAt.localeCompare(a.tx.createdAt));
}
