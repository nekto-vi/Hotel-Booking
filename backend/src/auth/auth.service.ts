import {
  ConflictException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { VerifyLoginDto } from './dto/verify-login.dto';
import { EmailService } from './email.service';

const LOGIN_CODE_LIFETIME_MS = 10 * 60 * 1000;
const LOGIN_CODE_RESEND_DELAY_MS = 60 * 1000;
const MAX_LOGIN_CODE_ATTEMPTS = 5;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,
  ) {}

  async register(dto: RegisterDto) {
    if (Buffer.byteLength(dto.password, 'utf8') > 72) {
      throw new BadRequestException('Password must be at most 72 bytes');
    }

    const email = dto.email.trim().toLowerCase();
    const existingUser = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, emailVerified: true, passwordHash: true },
    });

    if (existingUser) {
      if (existingUser.emailVerified) {
        throw new ConflictException('Email is already registered');
      }

      if (!(await bcrypt.compare(dto.password, existingUser.passwordHash))) {
        throw new ConflictException(
          'Аккаунт с таким адресом уже существует. Войдите с прежним паролем.',
        );
      }

      const sent = await this.issueEmailCode(
        existingUser.id,
        email,
        new Date(),
      );
      if (!sent) {
        const pendingCode = await this.prisma.user.findUnique({
          where: { id: existingUser.id },
          select: { loginCodeHash: true },
        });
        if (!pendingCode?.loginCodeHash) {
          throw new HttpException(
            'Новый код можно запросить через минуту. Попробуйте снова позже.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
      }

      return {
        message: 'Код подтверждения отправлен на вашу почту.',
      };
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);
    let user: { id: number };
    try {
      user = await this.prisma.user.create({
        data: {
          email,
          passwordHash,
          firstName: dto.firstName,
          lastName: dto.lastName,
          phone: dto.phone,
          emailVerified: false,
        },
        select: { id: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Email is already registered');
      }

      throw error;
    }

    await this.issueEmailCode(user.id, email, new Date());
    return {
      message: 'Аккаунт создан. Код подтверждения отправлен на вашу почту.',
    };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.trim().toLowerCase() },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        emailVerified: true,
        loginCodeHash: true,
      },
    });

    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const now = new Date();
    const sent = await this.issueEmailCode(user.id, user.email, now);
    if (!sent && !user.loginCodeHash) {
      throw new HttpException(
        'Новый код можно запросить через минуту. Вернитесь ко входу позже.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return {
      message: sent
        ? `Код подтверждения отправлен на ${user.email}`
        : `Код уже отправлен на ${user.email}. Проверьте почту.`,
      emailVerificationRequired: !user.emailVerified,
    };
  }

  async verifyRegistration(dto: VerifyLoginDto) {
    const user = await this.validateEmailCode(dto.email, dto.code);
    if (user.emailVerified) {
      throw new BadRequestException(
        'Адрес уже подтверждён. Для входа запросите новый код.',
      );
    }

    const consumedCode = await this.prisma.user.updateMany({
      where: {
        id: user.id,
        emailVerified: false,
        loginCodeHash: user.loginCodeHash,
        loginCodeExpiresAt: { gt: new Date() },
        loginCodeAttempts: { lt: MAX_LOGIN_CODE_ATTEMPTS },
      },
      data: {
        emailVerified: true,
        loginCodeHash: null,
        loginCodeExpiresAt: null,
        loginCodeAttempts: 0,
        loginCodeSentAt: null,
      },
    });
    if (consumedCode.count !== 1) {
      throw new BadRequestException(
        'Код недействителен или уже использован. Запросите новый.',
      );
    }

    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    return { access_token: await this.jwtService.signAsync(payload) };
  }

  async verifyLogin(dto: VerifyLoginDto) {
    const user = await this.validateEmailCode(dto.email, dto.code);
    if (!user.emailVerified) {
      throw new BadRequestException(
        'Сначала подтвердите почту кодом, отправленным при регистрации.',
      );
    }

    const consumedCode = await this.prisma.user.updateMany({
      where: {
        id: user.id,
        loginCodeHash: user.loginCodeHash,
        loginCodeExpiresAt: { gt: new Date() },
        loginCodeAttempts: { lt: MAX_LOGIN_CODE_ATTEMPTS },
      },
      data: {
        loginCodeHash: null,
        loginCodeExpiresAt: null,
        loginCodeAttempts: 0,
        loginCodeSentAt: null,
      },
    });
    if (consumedCode.count !== 1) {
      throw new BadRequestException(
        'Код недействителен или уже использован. Войдите снова.',
      );
    }

    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    return { access_token: await this.jwtService.signAsync(payload) };
  }

  async getProfile(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('User session is no longer valid');
    }

    return { ...user, sub: user.id };
  }

  async updateProfile(userId: number, dto: UpdateProfileDto) {
    if (
      dto.email === undefined &&
      dto.firstName === undefined &&
      dto.lastName === undefined &&
      dto.phone === undefined
    ) {
      throw new BadRequestException('At least one profile field is required');
    }

    let email: string | undefined;
    let emailChanged = false;
    if (dto.email !== undefined) {
      email = dto.email.trim().toLowerCase();
      const currentUser = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });

      if (!currentUser) {
        throw new UnauthorizedException('User session is no longer valid');
      }

      emailChanged = email !== currentUser.email;
    }

    const firstName = dto.firstName?.trim();
    const lastName = dto.lastName?.trim();
    const phone = dto.phone?.trim();
    if (firstName === '' || lastName === '' || phone === '') {
      throw new BadRequestException('Profile fields cannot be empty');
    }

    let user;
    try {
      user = await this.prisma.user.update({
        where: { id: userId },
        data: {
          ...(email !== undefined
            ? {
                email,
                ...(emailChanged
                  ? {
                      emailVerified: false,
                      emailVerificationTokenHash: null,
                      emailVerificationExpiresAt: null,
                      loginCodeHash: null,
                      loginCodeExpiresAt: null,
                      loginCodeAttempts: 0,
                      loginCodeSentAt: null,
                    }
                  : {}),
              }
            : {}),
          ...(firstName !== undefined ? { firstName } : {}),
          ...(lastName !== undefined ? { lastName } : {}),
          ...(phone !== undefined ? { phone } : {}),
        },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          role: true,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new UnauthorizedException('User session is no longer valid');
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Email is already registered');
      }

      throw error;
    }

    return { ...user, sub: user.id };
  }

  private clearLoginCode(userId: number, preserveSendTime = false) {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        loginCodeHash: null,
        loginCodeExpiresAt: null,
        loginCodeAttempts: 0,
        ...(preserveSendTime ? {} : { loginCodeSentAt: null }),
      },
    });
  }

  private async issueEmailCode(userId: number, email: string, now: Date) {
    const code = randomInt(0, 10_000).toString().padStart(4, '0');
    const sentCode = await this.prisma.user.updateMany({
      where: {
        id: userId,
        OR: [
          { loginCodeSentAt: null },
          {
            loginCodeSentAt: {
              lte: new Date(now.getTime() - LOGIN_CODE_RESEND_DELAY_MS),
            },
          },
        ],
      },
      data: {
        loginCodeHash: await bcrypt.hash(code, 10),
        loginCodeExpiresAt: new Date(now.getTime() + LOGIN_CODE_LIFETIME_MS),
        loginCodeAttempts: 0,
        loginCodeSentAt: now,
      },
    });
    if (sentCode.count !== 1) return false;

    try {
      await this.emailService.sendVerificationCode(email, code);
    } catch (error) {
      await this.clearLoginCode(userId);
      throw error;
    }

    return true;
  }

  private async validateEmailCode(email: string, code: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: {
        id: true,
        email: true,
        role: true,
        emailVerified: true,
        loginCodeHash: true,
        loginCodeExpiresAt: true,
        loginCodeAttempts: true,
      },
    });

    if (!user?.loginCodeHash) {
      throw new BadRequestException('Код недействителен или уже использован.');
    }

    if (!user.loginCodeExpiresAt || user.loginCodeExpiresAt <= new Date()) {
      await this.clearLoginCode(user.id);
      throw new BadRequestException('Срок действия кода истёк. Войдите снова.');
    }

    if (user.loginCodeAttempts >= MAX_LOGIN_CODE_ATTEMPTS) {
      await this.clearLoginCode(user.id, true);
      throw new HttpException(
        'Превышено число попыток. Войдите снова через минуту, чтобы получить код.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const codeMatches = await bcrypt.compare(code, user.loginCodeHash);
    if (!codeMatches) {
      const updatedUser = await this.prisma.user.update({
        where: { id: user.id },
        data: { loginCodeAttempts: { increment: 1 } },
        select: { loginCodeAttempts: true },
      });
      if (updatedUser.loginCodeAttempts >= MAX_LOGIN_CODE_ATTEMPTS) {
        await this.clearLoginCode(user.id, true);
        throw new HttpException(
          'Превышено число попыток. Войдите снова через минуту, чтобы получить код.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      throw new BadRequestException('Неверный код подтверждения.');
    }

    return user;
  }
}
