import { Injectable } from '@nestjs/common';
import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Role } from '@prisma/client';
import type { Server, Socket } from 'socket.io';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import type { BookingNotification } from './booking-notification.interface';

@Injectable()
@WebSocketGateway({
  namespace: '/notifications',
  cors: {
    origin:
      process.env.FRONTEND_URL?.replace(/\/$/, '') || 'http://localhost:3000',
  },
})
export class NotificationsGateway implements OnGatewayConnection {
  @WebSocketServer()
  private server!: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket) {
    const token: unknown = client.handshake.auth?.token;
    if (typeof token !== 'string') {
      client.disconnect(true);
      return;
    }

    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token);
    } catch {
      client.disconnect(true);
      return;
    }

    if (!Number.isInteger(payload.sub) || payload.sub <= 0) {
      client.disconnect(true);
      return;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, role: true, emailVerified: true },
    });

    if (!user || !user.emailVerified) {
      client.disconnect(true);
      return;
    }

    await client.join(`user:${user.id}`);
    if (user.role === Role.ADMIN) {
      await client.join('admins');
    }
  }

  notifyAdmins(notification: BookingNotification) {
    this.server.to('admins').emit('notification', notification);
  }

  notifyUser(userId: number, notification: BookingNotification) {
    this.server.to(`user:${userId}`).emit('notification', notification);
  }
}
