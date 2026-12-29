import { Body, Controller, Get, HttpCode, Patch, Post, Req, UseGuards } from '@nestjs/common'

import { SiweAuthGuard, SiweRequest } from '../affiliate/siwe-auth.guard'

import { AccountGuard, AccountRequest } from './account.guard'
import { AccountService } from './account.service'
import { EmailDto, LoginDto, ResetPasswordDto, SignUpDto, UpdateProfileDto, VerifyDto } from './types'

@Controller('v1/account')
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Post('sign-up')
  @HttpCode(204)
  async signUp(@Body() data: SignUpDto) {
    await this.accountService.signUp(data)
  }

  @Post('verify')
  @HttpCode(200)
  async verify(@Body() data: VerifyDto) {
    return this.accountService.verify(data)
  }

  @Post('resend-code')
  @HttpCode(204)
  async resendCode(@Body() data: EmailDto) {
    await this.accountService.sendVerificationCode(data.email)
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() data: LoginDto) {
    return this.accountService.login(data)
  }

  @Post('forgot-password')
  @HttpCode(204)
  async forgotPassword(@Body() data: EmailDto) {
    await this.accountService.requestPasswordReset(data.email)
  }

  @Post('reset-password')
  @HttpCode(204)
  async resetPassword(@Body() data: ResetPasswordDto) {
    await this.accountService.resetPassword(data)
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
