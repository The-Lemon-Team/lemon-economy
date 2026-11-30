import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ECONOMY_MCP_TOOLS, EconomyMcpExecutor } from './economy-mcp.executor';

@ApiTags('mcp')
@Controller('mcp')
export class McpController {
  constructor(private readonly executor: EconomyMcpExecutor) {}

  @Get('tools')
  @ApiOperation({ summary: 'List Economy & Space MCP tool contracts' })
  listTools() {
    return { tools: ECONOMY_MCP_TOOLS };
  }

  @Post()
  @ApiOperation({ summary: 'JSON-RPC 2.0 MCP endpoint for Economy & Space' })
  handleRpc(@Body() body: { id?: unknown; method: string; params?: Record<string, any> }) {
    return this.executor.handleJsonRpc(body);
  }
}
