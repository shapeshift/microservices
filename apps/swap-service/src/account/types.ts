import { IsEmail, IsOptional, IsString, Matches, MaxLength } from 'class-validator'

export interface AccountResponse {
  email: string
  name: string
  partnerName: string | null
  telegram: string | null
  walletAddress: string | null
}

export interface LoginResponse {
  token: string
}

export class EmailDto {
  @IsEmail()
  @MaxLength(254)
  email: string
}

export class LoginDto {
  @Matches(/^[a-zA-Z]{32}$/, { message: 'Invalid login link' })
  token: string
}

export class UpdateProfileDto {
  @IsString()
  @Matches(/\S/, { message: 'Name is required' })
  @MaxLength(100)
  name: string

  @IsString()
  @Matches(/\S/, { message: 'Partner name is required' })
  @MaxLength(100)
  partnerName: string

  @IsOptional()
  @Matches(/^@?[a-zA-Z0-9_]{4,32}$/, { message: 'Telegram handle must be 4-32 letters, numbers or underscores' })
  telegram?: string
}
