import { Body, Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common'

import { SwapsService } from './swaps.service'
import type { CreateSwapDto } from './types'
import { PaginationQueryDto } from './types'

@Controller('swaps')
export class SwapsController {
  constructor(private swapsService: SwapsService) {}

  @Post()
  async createSwap(@Body() data: CreateSwapDto) {
    return this.swapsService.createSwap(data)
  }

  @Get(':swapId')
  async getSwapById(@Param('swapId') swapId: string) {
    const swap = await this.swapsService.getSwapById(swapId)
    if (!swap) throw new NotFoundException(`Swap ${swapId} not found`)
    return swap
  }

  @Get('user/:userId')
  async getSwapsByUser(@Param('userId') userId: string, @Query() query: PaginationQueryDto) {
    return this.swapsService.getSwapsByUser(userId, query)
  }

  @Get('account/:accountId')
  async getSwapsByAccountId(@Param('accountId') accountId: string, @Query() query: PaginationQueryDto) {
    return this.swapsService.getSwapsByAccountId(accountId, query)
  }
}
