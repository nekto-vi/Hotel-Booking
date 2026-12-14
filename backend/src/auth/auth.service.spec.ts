import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { EmailService } from './email.service';

describe('AuthService', () => {
  let service: AuthService;
  let emailService: { sendVerificationCode: jest.Mock };
  let jwtService: { signAsync: jest.Mock };
  let prisma: {
    user: {
      create: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
  };

  beforeEach(async () => {
    emailService = {
      sendVerificationCode: jest.fn().mockResolvedValue(undefined),
    };
    jwtService = { signAsync: jest.fn().mockResolvedValue('signed-jwt') };
    prisma = {
      user: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwtService },
        { provide: EmailService, useValue: emailService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('creates an inactive account and sends a verification code', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 8 });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.register({
        email: '  Guest@Example.com ',
        password: 'secure-password',
        firstName: 'Ada',
        lastName: 'Lovelace',
        phone: '+375 29 123-45-67',
      }),
    ).resolves.toMatchObject({
      message: expect.stringContaining('Код подтверждения отправлен'),
    });

    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'guest@example.com',
          emailVerified: false,
        }),
      }),
    );
    const [email, code] = emailService.sendVerificationCode.mock.calls[0];
    expect(email).toBe('guest@example.com');
    expect(code).toMatch(/^\d{4}$/);
  });

  it('resends a registration code for an existing unverified account', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      emailVerified: false,
      passwordHash: await bcrypt.hash('secure-password', 4),
    });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.register({
        email: 'guest@example.com',
        password: 'secure-password',
        firstName: 'Ada',
        lastName: 'Lovelace',
        phone: '+375 29 123-45-67',
      }),
    ).resolves.toMatchObject({
      message: expect.stringContaining('Код подтверждения отправлен'),
    });
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(emailService.sendVerificationCode).toHaveBeenCalledWith(
      'guest@example.com',
      expect.stringMatching(/^\d{4}$/),
    );
  });

  it('sends a four-digit code after valid credentials', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      email: 'guest@example.com',
      passwordHash: await bcrypt.hash('secure-password', 4),
      emailVerified: true,
    });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.login({
        email: ' Guest@Example.com ',
        password: 'secure-password',
      }),
    ).resolves.toMatchObject({
      message: expect.stringContaining('guest@example.com'),
    });
    const [email, code] = emailService.sendVerificationCode.mock.calls[0];
    expect(email).toBe('guest@example.com');
    expect(code).toMatch(/^\d{4}$/);
    expect(prisma.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 8,
          OR: expect.any(Array),
        }),
        data: expect.objectContaining({
          loginCodeHash: expect.any(String),
          loginCodeExpiresAt: expect.any(Date),
          loginCodeAttempts: 0,
          loginCodeSentAt: expect.any(Date),
        }),
      }),
    );
    const storedHash = prisma.user.updateMany.mock.calls[0][0].data
      .loginCodeHash as string;
    await expect(bcrypt.compare(code, storedHash)).resolves.toBe(true);
    expect(jwtService.signAsync).not.toHaveBeenCalled();
  });

  it('sends a registration code when an unverified account signs in', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      email: 'guest@example.com',
      passwordHash: await bcrypt.hash('secure-password', 4),
      emailVerified: false,
    });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.login({
        email: 'guest@example.com',
        password: 'secure-password',
      }),
    ).resolves.toMatchObject({ emailVerificationRequired: true });
    expect(emailService.sendVerificationCode).toHaveBeenCalledWith(
      'guest@example.com',
      expect.stringMatching(/^\d{4}$/),
    );
  });

  it('verifies a registration code without issuing a JWT', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      email: 'guest@example.com',
      role: 'CLIENT',
      emailVerified: false,
      loginCodeHash: await bcrypt.hash('0123', 4),
      loginCodeExpiresAt: new Date(Date.now() + 60_000),
      loginCodeAttempts: 0,
    });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.verifyRegistration({
        email: 'guest@example.com',
        code: '0123',
      }),
    ).resolves.toEqual({ access_token: 'signed-jwt' });
    expect(prisma.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          emailVerified: false,
          loginCodeHash: expect.any(String),
        }),
        data: expect.objectContaining({
          emailVerified: true,
          loginCodeHash: null,
        }),
      }),
    );
    expect(jwtService.signAsync).toHaveBeenCalledWith({
      sub: 8,
      email: 'guest@example.com',
      role: 'CLIENT',
    });
  });

  it('does not send a code when the password is incorrect', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      email: 'guest@example.com',
      passwordHash: await bcrypt.hash('secure-password', 4),
    });

    await expect(
      service.login({
        email: 'guest@example.com',
        password: 'wrong-password',
      }),
    ).rejects.toThrow('Invalid email or password');
    expect(emailService.sendVerificationCode).not.toHaveBeenCalled();
  });

  it('limits code resends to one per minute', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      email: 'guest@example.com',
      passwordHash: await bcrypt.hash('secure-password', 4),
    });
    prisma.user.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.login({
        email: 'guest@example.com',
        password: 'secure-password',
      }),
    ).rejects.toThrow('Новый код можно запросить через минуту');
    expect(emailService.sendVerificationCode).not.toHaveBeenCalled();
  });

  it('consumes a valid code and issues a JWT', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      email: 'guest@example.com',
      role: 'CLIENT',
      emailVerified: true,
      loginCodeHash: await bcrypt.hash('0123', 4),
      loginCodeExpiresAt: new Date(Date.now() + 60_000),
      loginCodeAttempts: 0,
    });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.verifyLogin({ email: ' Guest@Example.com ', code: '0123' }),
    ).resolves.toEqual({ access_token: 'signed-jwt' });
    expect(prisma.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 8,
          loginCodeAttempts: { lt: 5 },
        }),
        data: expect.objectContaining({
          loginCodeHash: null,
          loginCodeExpiresAt: null,
          loginCodeAttempts: 0,
          loginCodeSentAt: null,
        }),
      }),
    );
    expect(jwtService.signAsync).toHaveBeenCalledWith({
      sub: 8,
      email: 'guest@example.com',
      role: 'CLIENT',
    });
  });

  it('counts incorrect code attempts and does not issue a JWT', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      email: 'guest@example.com',
      role: 'CLIENT',
      emailVerified: true,
      loginCodeHash: await bcrypt.hash('0123', 4),
      loginCodeExpiresAt: new Date(Date.now() + 60_000),
      loginCodeAttempts: 0,
    });
    prisma.user.update.mockResolvedValue({ loginCodeAttempts: 1 });

    await expect(
      service.verifyLogin({ email: 'guest@example.com', code: '9999' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 8 },
        data: { loginCodeAttempts: { increment: 1 } },
      }),
    );
    expect(jwtService.signAsync).not.toHaveBeenCalled();
  });

  it('rejects expired codes and clears them', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      loginCodeHash: await bcrypt.hash('0123', 4),
      loginCodeExpiresAt: new Date(Date.now() - 1_000),
      loginCodeAttempts: 0,
    });
    prisma.user.update.mockResolvedValue({ id: 8 });

    await expect(
      service.verifyLogin({ email: 'guest@example.com', code: '0123' }),
    ).rejects.toThrow('Срок действия кода истёк');
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          loginCodeHash: null,
          loginCodeExpiresAt: null,
        }),
      }),
    );
  });

  it('locks code verification after five attempts', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      loginCodeHash: await bcrypt.hash('0123', 4),
      loginCodeExpiresAt: new Date(Date.now() + 60_000),
      loginCodeAttempts: 5,
    });
    prisma.user.update.mockResolvedValue({ id: 8 });

    await expect(
      service.verifyLogin({ email: 'guest@example.com', code: '0123' }),
    ).rejects.toThrow('Превышено число попыток');
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          loginCodeHash: null,
          loginCodeExpiresAt: null,
        }),
      }),
    );
  });

  it('returns the editable profile fields for the authenticated user', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 7,
      email: 'guest@example.com',
      firstName: 'Ada',
      lastName: 'Lovelace',
      phone: '+375 29 123-45-67',
      role: 'CLIENT',
    });

    await expect(service.getProfile(7)).resolves.toMatchObject({
      sub: 7,
      email: 'guest@example.com',
      firstName: 'Ada',
      lastName: 'Lovelace',
      phone: '+375 29 123-45-67',
    });
  });

  it('updates and returns the authenticated user profile', async () => {
    prisma.user.update.mockResolvedValue({
      id: 7,
      email: 'guest@example.com',
      firstName: 'Grace',
      lastName: 'Hopper',
      phone: '+375 29 123-45-67',
      role: 'CLIENT',
    });

    await expect(
      service.updateProfile(7, { firstName: ' Grace ' }),
    ).resolves.toMatchObject({
      sub: 7,
      firstName: 'Grace',
      lastName: 'Hopper',
    });
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7 },
        data: { firstName: 'Grace' },
      }),
    );
  });

  it('requires a new login code when the profile email changes', async () => {
    prisma.user.findUnique.mockResolvedValue({
      email: 'old@example.com',
    });
    prisma.user.update.mockResolvedValue({
      id: 7,
      email: 'new@example.com',
      firstName: 'Ada',
      lastName: 'Lovelace',
      phone: '+375 29 123-45-67',
      role: 'CLIENT',
    });

    await service.updateProfile(7, { email: 'New@Example.com' });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7 },
        data: expect.objectContaining({
          email: 'new@example.com',
          emailVerified: false,
          loginCodeHash: null,
          loginCodeExpiresAt: null,
        }),
      }),
    );
    expect(emailService.sendVerificationCode).not.toHaveBeenCalled();
  });
});
