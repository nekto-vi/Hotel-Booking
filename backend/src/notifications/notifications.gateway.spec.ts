import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { Role } from '@prisma/client';
import type { Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from './notifications.gateway';

describe('NotificationsGateway', () => {
  let gateway: NotificationsGateway;
  const jwtService = { verifyAsync: jest.fn() };
  const prisma = { user: { findUnique: jest.fn() } };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsGateway,
        { provide: JwtService, useValue: jwtService },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    gateway = module.get<NotificationsGateway>(NotificationsGateway);
    jest.clearAllMocks();
  });

  function createSocket(token: string | undefined) {
    const join = jest.fn();
    const disconnect = jest.fn();
    const socket = {
      handshake: { auth: token ? { token } : {} },
      join,
      disconnect,
    } as unknown as Socket;
    return { socket, join, disconnect };
  }

  it('joins verified administrators to their user room and the admins room', async () => {
    const { socket, join, disconnect } = createSocket('valid-token');
    jwtService.verifyAsync.mockResolvedValue({ sub: 7 });
    prisma.user.findUnique.mockResolvedValue({
      id: 7,
      role: Role.ADMIN,
      emailVerified: true,
    });

    await gateway.handleConnection(socket);

    expect(join).toHaveBeenCalledWith('user:7');
    expect(join).toHaveBeenCalledWith('admins');
    expect(disconnect).not.toHaveBeenCalled();
  });

  it('disconnects clients without a token', async () => {
    const { socket, disconnect } = createSocket(undefined);

    await gateway.handleConnection(socket);

    expect(disconnect).toHaveBeenCalledWith(true);
    expect(jwtService.verifyAsync).not.toHaveBeenCalled();
  });

  it('disconnects users whose email is not verified', async () => {
    const { socket, join, disconnect } = createSocket('valid-token');
    jwtService.verifyAsync.mockResolvedValue({ sub: 7 });
    prisma.user.findUnique.mockResolvedValue({
      id: 7,
      role: Role.USER,
      emailVerified: false,
    });

    await gateway.handleConnection(socket);

    expect(disconnect).toHaveBeenCalledWith(true);
    expect(join).not.toHaveBeenCalled();
  });

  it('joins a verified guest only to their personal room', async () => {
    const { socket, join, disconnect } = createSocket('valid-token');
    jwtService.verifyAsync.mockResolvedValue({ sub: 8 });
    prisma.user.findUnique.mockResolvedValue({
      id: 8,
      role: Role.USER,
      emailVerified: true,
    });

    await gateway.handleConnection(socket);

    expect(join).toHaveBeenCalledWith('user:8');
    expect(join).not.toHaveBeenCalledWith('admins');
    expect(disconnect).not.toHaveBeenCalled();
  });
});
