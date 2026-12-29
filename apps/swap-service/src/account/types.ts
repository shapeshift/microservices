import { IsEmail, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator'

const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[_.()@&%#$]).{8,128}$/
const PASSWORD_MESSAGE =
  'Password must be 8-128 characters with a lowercase letter, an uppercase letter, a number and one of _.()@&%#$'
const CODE_MESSAGE = 'Code must be 6 digits'

export interface AccountResponse {
  email: string
  name: string
  partnerName: string | null
  telegram: string | null
  walletAddress: string | null
}

export interface LoginResponse {
  // null when the email still has to be verified; a fresh code has been sent
  token: string | null
}

export class EmailDto {
  @IsEmail()
  @MaxLength(254)
  email: string
}

export class SignUpDto extends EmailDto {
  @Matches(PASSWORD_REGEX, { message: PASSWORD_MESSAGE })
  password: string
}

export class LoginDto extends EmailDto {
  @IsString()
  @Length(1, 128)
  password: string
}

export class VerifyDto extends LoginDto {
  @Matches(/^\d{6}$/, { message: CODE_MESSAGE })
  code: string
}

export class ResetPasswordDto extends SignUpDto {
  @Matches(/^\d{6}$/, { message: CODE_MESSAGE })
  code: string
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
