import { Injectable } from '@nestjs/common';
import { TowerElement } from '@lemon/economy-sdk';
import { normalizeRealm, RealmContext } from '../database/realm-context';
import { LedgerService } from '../economy/ledger.service';
import { SandboxScenarioName, SandboxService } from '../economy/sandbox.service';
import { SpaceShardMigratorService } from '../space/space-shard-migrator.service';
import { SpaceService } from '../space/space.service';

const REALM_PROPERTY = {
  type: 'string',
  enum: ['live', 'sandbox'],
  description: 'Target economy realm: live (production) or sandbox (isolated vacuum schema). Defaults to live.',
};

export const ECONOMY_MCP_TOOLS = [
  {
    name: 'economy_get_overview',
    description: 'Get full Lemon Economy overview: towers, hero balances, transaction forest, achievements, and workstation stats.',
    inputSchema: { type: 'object', properties: { realm: REALM_PROPERTY } },
  },
  {
    name: 'economy_get_tower_card',
    description: 'Get full card bundle for a specific Tower (GENESIS, EARTH, WATER, FIRE, AIR).',
    inputSchema: {
      type: 'object',
      properties: {
        realm: REALM_PROPERTY,
        tower: { type: 'string', enum: ['GENESIS', 'EARTH', 'WATER', 'FIRE', 'AIR'] },
      },
      required: ['tower'],
    },
  },
  {
    name: 'economy_record_transaction',
    description: 'Record a balanced Double-Entry transaction with optional participant split and parentTxId for the transaction tree.',
    inputSchema: {
      type: 'object',
      properties: {
        realm: REALM_PROPERTY,
        kind: { type: 'string', enum: ['MINT', 'REWARD', 'SPLIT', 'TRANSFER', 'ESCROW_LOCK', 'ESCROW_RELEASE', 'LOT_PURCHASE', 'FEE'] },
        currency: { type: 'string', enum: ['AP', 'GAP', 'FP', 'CLAY', 'DEW', 'EMBER', 'BREEZE'] },
        amount: { type: 'number' },
        fromAccountId: { type: 'string' },
        toAccountId: { type: 'string' },
        parentTxId: { type: 'string' },
        towerElement: { type: 'string', enum: ['GENESIS', 'EARTH', 'WATER', 'FIRE', 'AIR'] },
        taskId: { type: 'string' },
        reason: { type: 'string' },
        idempotencyKey: { type: 'string' },
        participants: { type: 'array', items: { type: 'object' } },
      },
      required: ['kind', 'currency', 'amount'],
    },
  },
  {
    name: 'space_next_task_id',
    description: 'Allocate/preview the next sequential bounty-<N>-<slug> ID from the authoritative lemon-economy registry.',
    inputSchema: {
      type: 'object',
      properties: {
        realm: REALM_PROPERTY,
        title: { type: 'string', description: 'Optional task title or slug to embed in the generated ID.' },
      },
    },
  },
  {
    name: 'space_create_task',
    description: 'Add a task to the Emitter or Tower showcase in lemon-space (auto-generates sequential bounty-<N> ID when id is omitted).',
    inputSchema: {
      type: 'object',
      properties: {
        realm: REALM_PROPERTY,
        id: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        towerElement: { type: 'string', enum: ['GENESIS', 'EARTH', 'WATER', 'FIRE', 'AIR'] },
        rewardAmount: { type: 'number' },
        currency: { type: 'string', enum: ['AP', 'GAP', 'FP', 'CLAY', 'DEW', 'EMBER', 'BREEZE'] },
        rewards: { type: 'array', items: { type: 'object' } },
        status: { type: 'string', enum: ['OPEN', 'IN_PROGRESS', 'UNDER_REVIEW'] },
        assigneeActorId: { type: 'string' },
        participants: { type: 'array', items: { type: 'string' } },
        sourceBoardId: { type: 'string' },
        sourceNoteId: { type: 'string' },
      },
      required: ['title'],
    },
  },
  {
    name: 'space_publish_lot',
    description: 'Publish a lot on a Tower showcase (service, order, asset pack, or boost).',
    inputSchema: {
      type: 'object',
      properties: {
        realm: REALM_PROPERTY,
        towerElement: { type: 'string', enum: ['GENESIS', 'EARTH', 'WATER', 'FIRE', 'AIR'] },
        title: { type: 'string' },
        description: { type: 'string' },
        kind: { type: 'string', enum: ['ORDER', 'SERVICE', 'ASSET_PACK', 'BOOST'] },
        priceAmount: { type: 'number' },
        currency: { type: 'string', enum: ['AP', 'GAP', 'FP', 'CLAY', 'DEW', 'EMBER', 'BREEZE'] },
        ownerActorId: { type: 'string' },
      },
      required: ['towerElement', 'title', 'priceAmount'],
    },
  },
  {
    name: 'space_award_achievement',
    description: 'Award a personal visual achievement (image + title + description) to one or more heroes.',
    inputSchema: {
      type: 'object',
      properties: {
        realm: REALM_PROPERTY,
        title: { type: 'string' },
        description: { type: 'string' },
        imageUrl: { type: 'string' },
        badgeIcon: { type: 'string' },
        towerElement: { type: 'string', enum: ['GENESIS', 'EARTH', 'WATER', 'FIRE', 'AIR'] },
        awardedBy: { type: 'string' },
        recipientActorIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['title', 'description', 'imageUrl', 'recipientActorIds'],
    },
  },
  {
    name: 'space_attach_asset',
    description: 'Attach a visual asset or blueprint to a Tower media library.',
    inputSchema: {
      type: 'object',
      properties: {
        realm: REALM_PROPERTY,
        towerElement: { type: 'string', enum: ['GENESIS', 'EARTH', 'WATER', 'FIRE', 'AIR'] },
        title: { type: 'string' },
        description: { type: 'string' },
        kind: { type: 'string', enum: ['IMAGE', 'VIDEO', 'DOC', 'ICON', 'BLUEPRINT'] },
        mediaUrl: { type: 'string' },
        actorId: { type: 'string' },
      },
      required: ['towerElement', 'title', 'mediaUrl'],
    },
  },
  {
    name: 'space_migrate_from_shard',
    description: 'Idempotently import balances, tasks, and legacy transactions from lemon-core space-shard.',
    inputSchema: {
      type: 'object',
      properties: {
        realm: REALM_PROPERTY,
        baseUrl: { type: 'string' },
      },
    },
  },
  {
    name: 'space_attach_tasks_board',
    description: 'Attach a Lemon Tasks board ID to a Tower (GENESIS, EARTH, WATER, FIRE, AIR).',
    inputSchema: {
      type: 'object',
      properties: {
        realm: REALM_PROPERTY,
        tower: { type: 'string', enum: ['GENESIS', 'EARTH', 'WATER', 'FIRE', 'AIR'] },
        tasksBoardId: { type: 'string' },
      },
      required: ['tower', 'tasksBoardId'],
    },
  },
  {
    name: 'space_migrate_to_tasks_boards',
    description: 'Migrate SpaceTask bounties from Lemon Economy into the attached Lemon Tasks tower boards.',
    inputSchema: {
      type: 'object',
      properties: {
        realm: REALM_PROPERTY,
        tasksApiUrl: { type: 'string' },
      },
    },
  },
  {
    name: 'economy_sandbox_status',
    description: 'Inspect isolated Sandbox ledger invariants, counts, and Live vs Sandbox balance diffs.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'economy_sandbox_clone',
    description: 'Clone real accounts, balances, tasks, and lots from Live into the isolated Sandbox vacuum.',
    inputSchema: {
      type: 'object',
      properties: {
        copyHistory: { type: 'boolean', description: 'Optionally copy historical ledger transactions into sandbox tree.' },
      },
    },
  },
  {
    name: 'economy_sandbox_simulate',
    description: 'Execute test transaction scenario (MINT, REWARD, 3-way split rounding, ESCROW, LOT_PURCHASE, overdraft guard) inside Sandbox.',
    inputSchema: {
      type: 'object',
      properties: {
        scenario: { type: 'string', enum: ['full', 'split_rounding', 'escrow_and_lot', 'overdraft_guard'] },
      },
    },
  },
  {
    name: 'economy_sandbox_reset',
    description: 'Reset isolated Sandbox back to clean zero-balance state (or optionally re-clone Live snapshot).',
    inputSchema: {
      type: 'object',
      properties: {
        cloneFromLive: { type: 'boolean' },
      },
    },
  },
];

@Injectable()
export class EconomyMcpExecutor {
  constructor(
    private readonly ledger: LedgerService,
    private readonly space: SpaceService,
    private readonly migrator: SpaceShardMigratorService,
    private readonly sandbox: SandboxService,
  ) {}

  async handleJsonRpc(rpc: { id?: unknown; method: string; params?: Record<string, any> }) {
    if (rpc.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id: rpc.id ?? null,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'lemon-economy-mcp', version: '0.1.0' },
          capabilities: { tools: {} },
        },
      };
    }

    if (rpc.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id: rpc.id ?? null,
        result: { tools: ECONOMY_MCP_TOOLS },
      };
    }

    if (rpc.method === 'tools/call') {
      const name = String(rpc.params?.name || '');
      const args = (rpc.params?.arguments ?? {}) as Record<string, any>;
      const data = await this.executeTool(name, args);
      return {
        jsonrpc: '2.0',
        id: rpc.id ?? null,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id: rpc.id ?? null,
      error: { code: -32601, message: `Method not found: ${rpc.method}` },
    };
  }

  async executeTool(name: string, args: Record<string, any>): Promise<unknown> {
    const realm = normalizeRealm(args.realm);
    const payload: Record<string, any> = { ...args };
    delete payload.realm;

    switch (name) {
      case 'economy_sandbox_status':
        return this.sandbox.getStatus();
      case 'economy_sandbox_clone':
        return this.sandbox.cloneFromLive(Boolean(args.copyHistory));
      case 'economy_sandbox_simulate':
        return this.sandbox.simulateScenario((args.scenario as SandboxScenarioName) || 'full');
      case 'economy_sandbox_reset':
        return this.sandbox.resetSandbox(Boolean(args.cloneFromLive));
      default:
        return RealmContext.run(realm, async () => {
          switch (name) {
            case 'economy_get_overview':
              return this.space.getOverview();
            case 'economy_get_tower_card':
              return this.space.getTowerCard(String(payload.tower || 'GENESIS').toUpperCase() as TowerElement);
            case 'economy_record_transaction':
              return this.ledger.recordTransaction(payload as any);
            case 'space_next_task_id':
              return this.space.getNextBountyId(payload.title);
            case 'space_create_task':
              return this.space.upsertTask(payload as any);
            case 'space_publish_lot':
              return this.space.createLot(payload as any);
            case 'space_award_achievement':
              return this.space.awardAchievement(payload as any);
            case 'space_attach_asset':
              return this.space.attachAsset(payload as any);
            case 'space_migrate_from_shard':
              return this.migrator.importFromSpaceShard(payload.baseUrl);
            case 'space_attach_tasks_board':
              return this.space.attachTowerBoard(
                String(payload.tower || 'GENESIS').toUpperCase() as TowerElement,
                String(payload.tasksBoardId || ''),
              );
            case 'space_migrate_to_tasks_boards':
              return this.space.migrateTasksToBoards(payload.tasksApiUrl);
            default:
              throw new Error(`Unknown MCP tool: ${name}`);
          }
        });
    }
  }
}
