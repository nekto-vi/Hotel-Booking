import { IsEmail, IsString, Matches } from 'class-validator';

export class VerifyLoginDto {
  @IsEmail()
  email: string;

  @IsString()
  @Matches(/^\d{4}$/)
  code: string;
}
