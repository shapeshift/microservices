import { Body, Controller, Get, HttpCode, Patch, Post, Req, UseGuards } from '@nestjs/common'

import { SiweAuthGuard, SiweRequest } from '../affiliate/siwe-auth.guard'

import { AccountGuard, AccountRequest } from './account.guard'
import { AccountService } from './account.service'
import { EmailDto, LoginDto, UpdateProfileDto } from './types'

@Controller('v1/account')
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Post('login-link')
  @HttpCode(204)
  async sendLoginLink(@Body() data: EmailDto) {
    await this.accountService.sendLoginLink(data.email)
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() data: LoginDto) {
    return this.accountService.login(data.token)
  }

  @UseGuards(AccountGuard)
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: AccountRequest) {
    await this.accountService.logout(req.accountToken)
  }

  @UseGuards(AccountGuard)
  @Get('me')
  async getMe(@Req() req: AccountRequest) {
    return this.accountService.getAccount(req.accountUserId)
  }

  @UseGuards(AccountGuard)
  @Patch('me')
  async updateProfile(@Req() req: AccountRequest, @Body() data: UpdateProfileDto) {
    return this.accountService.updateProfile(req.accountUserId, data)
  }

  // Needs both sessions: the account being linked and the existing SIWE proof of the wallet
  @UseGuards(AccountGuard, SiweAuthGuard)
  @Post('wallet')
  @HttpCode(200)
  async linkWallet(@Req() req: AccountRequest & SiweRequest) {
    return this.accountService.linkWallet(req.accountUserId, req.siweAddress)
  }
}
