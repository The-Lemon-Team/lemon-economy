import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

const TOWERS = ['GENESIS', 'FIRE', 'AIR', 'WATER', 'EARTH'] as const;
const CURRENCIES = ['AP', 'GAP', 'FP', 'CLAY', 'DEW', 'EMBER', 'BREEZE'] as const;
const TX_KINDS = [
  'MINT',
  'REWARD',
  'SPLIT',
  'TRANSFER',
  'ESCROW_LOCK',
  'ESCROW_RELEASE',
  'LOT_PURCHASE',
  'FEE',
  'LEGACY_IMPORT',
] as const;

export class ParticipantShareDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accountId?: string;

  @ApiProperty()
  @IsString()
  actorId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  actorName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  user?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  role?: string;

  @ApiPropertyOptional({ description: 'Share in basis points (10000 = 100%)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  shareBps?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  amount?: number;
}

export class RecordTransactionDto {
  @ApiProperty({ enum: TX_KINDS })
  @IsIn(TX_KINDS)
  kind: (typeof TX_KINDS)[number];

  @ApiProperty({ enum: CURRENCIES })
  @IsIn(CURRENCIES)
  currency: (typeof CURRENCIES)[number];

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  amount: number;

  @ApiPropertyOptional({ description: 'Source account id (defaults to system mint for MINT/REWARD or tower treasury)' })
  @IsOptional()
  @IsString()
  fromAccountId?: string;

  @ApiPropertyOptional({ description: 'Single destination account id if participants[] is omitted' })
  @IsOptional()
  @IsString()
  toAccountId?: string;

  @ApiPropertyOptional({ type: [ParticipantShareDto], description: 'Split participants (shares or explicit amounts)' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ParticipantShareDto)
  participants?: ParticipantShareDto[];

  @ApiPropertyOptional({ description: 'Parent transaction id to build a hierarchical transaction tree' })
  @IsOptional()
  @IsString()
  parentTxId?: string;

  @ApiPropertyOptional({ enum: TOWERS })
  @IsOptional()
  @IsIn(TOWERS)
  towerElement?: (typeof TOWERS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  taskId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  proposalId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lotId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectSlug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workstationUser?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  issuer?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowNegative?: boolean;
}

export class CreateAccountDto {
  @ApiProperty()
  @IsString()
  ownerId: string;

  @ApiProperty({ enum: ['SYSTEM', 'EMITTER', 'TOWER', 'CHARACTER', 'ESCROW', 'EXTERNAL'] })
  @IsIn(['SYSTEM', 'EMITTER', 'TOWER', 'CHARACTER', 'ESCROW', 'EXTERNAL'])
  ownerType: 'SYSTEM' | 'EMITTER' | 'TOWER' | 'CHARACTER' | 'ESCROW' | 'EXTERNAL';

  @ApiProperty()
  @IsString()
  displayName: string;

  @ApiPropertyOptional({ enum: TOWERS })
  @IsOptional()
  @IsIn(TOWERS)
  towerElement?: (typeof TOWERS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workstationUser?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  avatarIcon?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  roleLabel?: string;
}

export class TaskRewardItemDto {
  @ApiProperty({ enum: CURRENCIES })
  @IsIn(CURRENCIES)
  currency: (typeof CURRENCIES)[number];

  @ApiProperty({ minimum: 0 })
  @IsNumber()
  @Min(0)
  amount: number;
}

export class CreateSpaceTaskDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty()
  @IsString()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: TOWERS })
  @IsOptional()
  @IsIn(TOWERS)
  towerElement?: (typeof TOWERS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  rewardAmount?: number;

  @ApiPropertyOptional({ enum: CURRENCIES })
  @IsOptional()
  @IsIn(CURRENCIES)
  currency?: (typeof CURRENCIES)[number];

  @ApiPropertyOptional({ type: [TaskRewardItemDto], description: 'Optional multi-currency reward breakdown' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TaskRewardItemDto)
  rewards?: TaskRewardItemDto[];

  @ApiPropertyOptional({ enum: ['OPEN', 'IN_PROGRESS', 'UNDER_REVIEW'] })
  @IsOptional()
  @IsIn(['OPEN', 'IN_PROGRESS', 'UNDER_REVIEW'])
  status?: 'OPEN' | 'IN_PROGRESS' | 'UNDER_REVIEW';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assigneeActorId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  participants?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  steps?: Array<{ stepId?: string; title: string; status?: 'PENDING' | 'IN_PROGRESS' | 'DONE'; assigneeActorId?: string }>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectSlug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sourceBoardId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sourceNoteId?: string;
}

export class UpdateSpaceTaskStatusDto {
  @ApiProperty({ enum: ['OPEN', 'IN_PROGRESS', 'UNDER_REVIEW', 'COMPLETED'] })
  @IsIn(['OPEN', 'IN_PROGRESS', 'UNDER_REVIEW', 'COMPLETED'])
  status: 'OPEN' | 'IN_PROGRESS' | 'UNDER_REVIEW' | 'COMPLETED';

  @ApiPropertyOptional({ enum: TOWERS })
  @IsOptional()
  @IsIn(TOWERS)
  towerElement?: (typeof TOWERS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assigneeActorId?: string;
}

export class CreateSpaceLotDto {
  @ApiProperty({ enum: ['FIRE', 'AIR', 'WATER', 'EARTH', 'GENESIS'] })
  @IsIn(TOWERS)
  towerElement: (typeof TOWERS)[number];

  @ApiProperty()
  @IsString()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: ['ORDER', 'SERVICE', 'ASSET_PACK', 'BOOST'] })
  @IsOptional()
  @IsIn(['ORDER', 'SERVICE', 'ASSET_PACK', 'BOOST'])
  kind?: 'ORDER' | 'SERVICE' | 'ASSET_PACK' | 'BOOST';

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  priceAmount: number;

  @ApiPropertyOptional({ enum: CURRENCIES })
  @IsOptional()
  @IsIn(CURRENCIES)
  currency?: (typeof CURRENCIES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ownerActorId?: string;
}

export class AwardAchievementDto {
  @ApiProperty()
  @IsString()
  title: string;

  @ApiProperty()
  @IsString()
  description: string;

  @ApiProperty()
  @IsString()
  imageUrl: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  badgeIcon?: string;

  @ApiPropertyOptional({ enum: TOWERS })
  @IsOptional()
  @IsIn(TOWERS)
  towerElement?: (typeof TOWERS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  awardedBy?: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  recipientActorIds: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  recipientNames?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  noteRef?: string;
}

export class AttachSpaceAssetDto {
  @ApiProperty({ enum: TOWERS })
  @IsIn(TOWERS)
  towerElement: (typeof TOWERS)[number];

  @ApiProperty()
  @IsString()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: ['IMAGE', 'VIDEO', 'DOC', 'ICON', 'BLUEPRINT'] })
  @IsOptional()
  @IsIn(['IMAGE', 'VIDEO', 'DOC', 'ICON', 'BLUEPRINT'])
  kind?: 'IMAGE' | 'VIDEO' | 'DOC' | 'ICON' | 'BLUEPRINT';

  @ApiProperty()
  @IsString()
  mediaUrl: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  thumbnailUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  actorId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  tags?: string[];
}
