import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as nodemailer from 'nodemailer';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  async sendVerificationCode(email: string, code: string) {
    const host = process.env.SMTP_HOST?.trim();
    const from = process.env.SMTP_FROM?.trim();
    const port = Number(process.env.SMTP_PORT || 587);
    const user = process.env.SMTP_USER?.trim();
    const password = process.env.SMTP_PASS;

    if (!host || !from) {
      throw new ServiceUnavailableException('Email delivery is not configured');
    }

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new ServiceUnavailableException('SMTP_PORT is invalid');
    }

    if (Boolean(user) !== Boolean(password)) {
      throw new ServiceUnavailableException(
        'SMTP_USER and SMTP_PASS must be configured together',
      );
    }

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      ...(user && password ? { auth: { user, pass: password } } : {}),
    });

    try {
      await transporter.sendMail({
        from,
        to: email,
        subject: 'Код подтверждения — Hotel',
        text: [
          `Ваш код подтверждения: ${code}`,
          '',
          'Код действует 10 минут. Если вы не запрашивали его, проигнорируйте это письмо.',
        ].join('\n'),
      });
    } catch (error) {
      this.logger.error(
        'Email verification code delivery failed',
        error instanceof Error ? error.stack : undefined,
      );
      throw new BadGatewayException(
        'Не удалось отправить письмо подтверждения. Попробуйте позже.',
      );
    } finally {
      transporter.close();
    }
  }
}
