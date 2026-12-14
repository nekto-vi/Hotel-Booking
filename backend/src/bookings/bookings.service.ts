import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BookingMealPlan, BookingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import type { BookingNotification } from '../notifications/booking-notification.interface';
import { CreateBookingDto } from './dto/create-booking.dto';
import { BookingAnalyticsQueryDto } from './dto/booking-analytics-query.dto';
import { UpdateBookingStatusDto } from './dto/update-booking-status.dto';

const millisecondsPerDay = 24 * 60 * 60 * 1000;

const bookingIncludes = {
  room: {
    include: {
      category: true,
      amenities: { include: { amenity: true } },
    },
  },
} satisfies Prisma.BookingInclude;

const bookingAnalyticsIncludes = {
  room: { include: { category: true } },
} satisfies Prisma.BookingInclude;

const bookingWithUserIncludes = {
  user: {
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      phone: true,
    },
  },
  ...bookingIncludes,
} satisfies Prisma.BookingInclude;

type BookingWithRoom = Prisma.BookingGetPayload<{
  include: typeof bookingIncludes;
}>;
type BookingWithUser = Prisma.BookingGetPayload<{
  include: typeof bookingWithUserIncludes;
}>;
const bookingMealPlanLabels: Record<BookingMealPlan, string> = {
  NO_MEALS: 'Без питания',
  BREAKFAST_BUFFET: 'Завтраки',
  BREAKFAST_AND_DINNER: 'Завтрак и ужин',
  ALL_INCLUSIVE: 'Всё включено',
};

const weekdayLabels = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

const bookingStatusLabels: Record<BookingStatus, string> = {
  CONFIRMED: 'подтверждено',
  CHECKED_IN: 'гость заселён',
  CHECKED_OUT: 'гость выселен',
  CANCELLED: 'отменено',
};

function toUtcDate(value: string): Date {
  const date = new Date(value);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function dateOnlyToUtc(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException('Date filters must be valid calendar dates');
  }
  return date;
}

function roundTo(value: number, precision = 1): number {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

function seasonForMonth(month: number): string {
  if (month === 12 || month <= 2) return 'Зима';
  if (month <= 5) return 'Весна';
  if (month <= 8) return 'Лето';
  return 'Осень';
}

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsGateway: NotificationsGateway,
  ) {}

  async createBooking(userId: number, dto: CreateBookingDto) {
    const checkIn = toUtcDate(dto.checkIn);
    const checkOut = toUtcDate(dto.checkOut);
    const nights =
      (checkOut.getTime() - checkIn.getTime()) / millisecondsPerDay;

    if (!Number.isInteger(nights) || nights <= 0) {
      throw new BadRequestException('checkOut must be later than checkIn');
    }

    const mealPlan = dto.mealPlan ?? BookingMealPlan.NO_MEALS;
    const mealGuests = dto.mealGuests ?? 1;

    let createdBooking: BookingWithRoom;
    try {
      createdBooking = await this.prisma.$transaction(
        async (transaction) => {
          const room = await transaction.room.findUnique({
            where: { id: dto.roomId },
          });

          if (!room) {
            throw new NotFoundException(`Room ${dto.roomId} not found`);
          }

          if (!room.isAvailable) {
            throw new ConflictException('Room is not available');
          }

          if (mealGuests > room.capacity) {
            throw new BadRequestException(
              'Meal guest count cannot exceed room capacity',
            );
          }

          const overlappingBooking = await transaction.booking.findFirst({
            where: {
              roomId: dto.roomId,
              status: { not: BookingStatus.CANCELLED },
              checkIn: { lt: checkOut },
              checkOut: { gt: checkIn },
            },
            select: { id: true },
          });

          if (overlappingBooking) {
            throw new ConflictException(
              'Room is already booked for these dates',
            );
          }

          const mealRatePerNight = {
            [BookingMealPlan.NO_MEALS]: new Prisma.Decimal(0),
            [BookingMealPlan.BREAKFAST_BUFFET]: new Prisma.Decimal(25),
            [BookingMealPlan.BREAKFAST_AND_DINNER]: new Prisma.Decimal(50),
            [BookingMealPlan.ALL_INCLUSIVE]: new Prisma.Decimal(80),
          }[mealPlan].mul(mealGuests);
          const nightlyTotal = new Prisma.Decimal(
            room.pricePerNight.toString(),
          ).add(mealRatePerNight);
          const totalPrice = nightlyTotal.mul(nights).toDecimalPlaces(2);

          return transaction.booking.create({
            data: {
              userId,
              roomId: dto.roomId,
              checkIn,
              checkOut,
              totalPrice,
              mealPlan,
              mealGuests,
              status: BookingStatus.CONFIRMED,
            },
            include: bookingIncludes,
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034'
      ) {
        throw new ConflictException('Room is already booked for these dates');
      }

      throw error;
    }

    this.notificationsGateway.notifyAdmins({
      type: 'booking.created',
      bookingId: createdBooking.id,
      message: `Новое бронирование №${createdBooking.id}`,
    });

    return createdBooking;
  }

  getMyBookings(userId: number) {
    return this.prisma.booking.findMany({
      where: { userId },
      include: bookingIncludes,
      orderBy: { createdAt: 'desc' },
    });
  }

  async cancelBooking(userId: number, bookingId: number) {
    const cancelledBooking = await this.prisma.$transaction(
      async (transaction) => {
        const booking = await transaction.booking.findUnique({
          where: { id: bookingId },
          select: { id: true, userId: true, checkIn: true },
        });

        if (!booking || booking.userId !== userId) {
          throw new NotFoundException(`Booking ${bookingId} not found`);
        }

        const today = toUtcDate(new Date().toISOString());
        if (booking.checkIn.getTime() <= today.getTime()) {
          throw new BadRequestException(
            'A booking cannot be cancelled on or after its check-in date',
          );
        }

        return transaction.booking.update({
          where: { id: bookingId },
          data: { status: BookingStatus.CANCELLED },
          include: bookingIncludes,
        });
      },
    );

    const notification: BookingNotification = {
      type: 'booking.cancelled',
      bookingId: cancelledBooking.id,
      message: `Бронирование №${cancelledBooking.id} отменено гостем`,
    };
    this.notificationsGateway.notifyUser(userId, {
      ...notification,
      message: `Бронирование №${cancelledBooking.id} отменено`,
    });
    this.notificationsGateway.notifyAdmins(notification);

    return cancelledBooking;
  }

  getAllBookings() {
    return this.prisma.booking.findMany({
      include: bookingWithUserIncludes,
      orderBy: { createdAt: 'desc' },
    });
  }

  async getAnalytics(query: BookingAnalyticsQueryDto) {
    const start = dateOnlyToUtc(query.dateFrom);
    const end = dateOnlyToUtc(query.dateTo);
    if (start > end) {
      throw new BadRequestException('dateFrom must be on or before dateTo');
    }

    const dayCount =
      Math.floor((end.getTime() - start.getTime()) / millisecondsPerDay) + 1;
    if (dayCount > 366) {
      throw new BadRequestException(
        'The selected period cannot exceed 366 days',
      );
    }

    const endExclusive = new Date(end.getTime() + millisecondsPerDay);
    const allStatuses = Object.values(BookingStatus);
    const statuses = query.statuses?.trim()
      ? [...new Set(query.statuses.split(',').map((status) => status.trim()))]
      : allStatuses;
    if (
      statuses.length === 0 ||
      statuses.some((status) => !allStatuses.includes(status as BookingStatus))
    ) {
      throw new BadRequestException('One or more booking statuses are invalid');
    }
    const selectedStatuses = new Set(statuses as BookingStatus[]);

    const [rooms, overlappingBookings] = await Promise.all([
      this.prisma.room.findMany({
        where: { isAvailable: true },
        select: { id: true },
      }),
      this.prisma.booking.findMany({
        where: {
          checkIn: { lt: endExclusive },
          checkOut: { gt: start },
        },
        include: bookingAnalyticsIncludes,
      }),
    ]);

    const roomIds = new Set(rooms.map((room) => room.id));
    const selectedBookings = overlappingBookings.filter((booking) =>
      selectedStatuses.has(booking.status),
    );
    const activeBookings = selectedBookings.filter(
      (booking) => booking.status !== BookingStatus.CANCELLED,
    );
    const cancelledBookings = overlappingBookings.filter(
      (booking) => booking.status === BookingStatus.CANCELLED,
    );

    const dailyTotals = Array.from({ length: dayCount }, (_, index) => ({
      date: new Date(start.getTime() + index * millisecondsPerDay),
      occupiedRoomIds: new Set<number>(),
      revenue: 0,
    }));

    const dailyIndex = new Map(
      dailyTotals.map((day, index) => [day.date.getTime(), index]),
    );

    for (const booking of activeBookings) {
      const bookingNights = Math.round(
        (booking.checkOut.getTime() - booking.checkIn.getTime()) /
          millisecondsPerDay,
      );
      if (bookingNights <= 0) continue;

      const totalPriceCents = Math.round(
        Number(booking.totalPrice.toString()) * 100,
      );
      const baseNightlyCents = Math.floor(totalPriceCents / bookingNights);
      const remainingCents = totalPriceCents % bookingNights;
      const firstNight = Math.max(booking.checkIn.getTime(), start.getTime());
      const lastNight = Math.min(
        booking.checkOut.getTime(),
        endExclusive.getTime(),
      );

      for (
        let night = firstNight;
        night < lastNight;
        night += millisecondsPerDay
      ) {
        const index = dailyIndex.get(night);
        if (index === undefined) continue;
        const nightOffset = Math.floor(
          (night - booking.checkIn.getTime()) / millisecondsPerDay,
        );
        dailyTotals[index].revenue +=
          (baseNightlyCents + (nightOffset < remainingCents ? 1 : 0)) / 100;
        if (roomIds.has(booking.roomId)) {
          dailyTotals[index].occupiedRoomIds.add(booking.roomId);
        }
      }
    }

    const daily = dailyTotals.map((day) => {
      const occupiedRooms = day.occupiedRoomIds.size;
      return {
        date: day.date.toISOString().slice(0, 10),
        occupiedRooms,
        freeRooms: Math.max(0, rooms.length - occupiedRooms),
        occupancyRate: rooms.length
          ? roundTo((occupiedRooms / rooms.length) * 100)
          : 0,
        revenue: roundTo(day.revenue, 2),
      };
    });

    type PeriodAccumulator = {
      key: string;
      label: string;
      days: number;
      occupiedRoomNights: number;
      revenue: number;
    };
    const periods = {
      weekdays: new Map<number, PeriodAccumulator>(),
      months: new Map<string, PeriodAccumulator>(),
      seasons: new Map<string, PeriodAccumulator>(),
    };

    for (const day of daily) {
      const date = new Date(`${day.date}T00:00:00.000Z`);
      const weekday = date.getUTCDay();
      const year = date.getUTCFullYear();
      const month = date.getUTCMonth();
      const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
      const monthLabel = new Intl.DateTimeFormat('ru-RU', {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(date);
      const season = seasonForMonth(month + 1);
      const groups: Array<
        [Map<string | number, PeriodAccumulator>, string | number, string]
      > = [
        [periods.weekdays, weekday, weekdayLabels[weekday]],
        [periods.months, monthKey, monthLabel],
        [periods.seasons, season, season],
      ];

      for (const [group, key, label] of groups) {
        const accumulator = group.get(key) ?? {
          key: String(key),
          label,
          days: 0,
          occupiedRoomNights: 0,
          revenue: 0,
        };
        accumulator.days += 1;
        accumulator.occupiedRoomNights += day.occupiedRooms;
        accumulator.revenue += day.revenue;
        group.set(key, accumulator);
      }
    }

    const formatPeriods = (group: Map<string | number, PeriodAccumulator>) =>
      [...group.values()].map((period) => {
        const availableRoomNights = rooms.length * period.days;
        return {
          ...period,
          availableRoomNights,
          occupancyRate: availableRoomNights
            ? roundTo((period.occupiedRoomNights / availableRoomNights) * 100)
            : 0,
          revenue: roundTo(period.revenue, 2),
        };
      });

    const mealPlanCounts = Object.values(BookingMealPlan).map((mealPlan) => {
      const count = activeBookings.filter(
        (booking) => booking.mealPlan === mealPlan,
      ).length;
      return {
        mealPlan,
        label: bookingMealPlanLabels[mealPlan],
        count,
        percentage: activeBookings.length
          ? roundTo((count / activeBookings.length) * 100)
          : 0,
      };
    });

    const categoryCounts = new Map<string, number>();
    const roomCounts = new Map<
      string,
      { roomNumber: string; categoryName: string; count: number }
    >();
    for (const booking of activeBookings) {
      categoryCounts.set(
        booking.room.category.name,
        (categoryCounts.get(booking.room.category.name) ?? 0) + 1,
      );
      const roomNumber = booking.room.roomNumber;
      const roomCount = roomCounts.get(roomNumber) ?? {
        roomNumber,
        categoryName: booking.room.category.name,
        count: 0,
      };
      roomCount.count += 1;
      roomCounts.set(roomNumber, roomCount);
    }

    const stayNights = activeBookings.map((booking) =>
      Math.round(
        (booking.checkOut.getTime() - booking.checkIn.getTime()) /
          millisecondsPerDay,
      ),
    );
    const leadTimes = activeBookings.map((booking) =>
      Math.max(
        0,
        Math.round(
          (booking.checkIn.getTime() -
            toUtcDate(booking.createdAt.toISOString()).getTime()) /
            millisecondsPerDay,
        ),
      ),
    );
    const occupiedRoomNights = daily.reduce(
      (total, day) => total + day.occupiedRooms,
      0,
    );
    const availableRoomNights = rooms.length * dayCount;
    const revenue = roundTo(
      daily.reduce((total, day) => total + day.revenue, 0),
      2,
    );
    const average = (values: number[]) =>
      values.length
        ? roundTo(
            values.reduce((total, value) => total + value, 0) / values.length,
          )
        : 0;
    const averageBookingValue = activeBookings.length
      ? roundTo(
          activeBookings.reduce(
            (total, booking) => total + Number(booking.totalPrice.toString()),
            0,
          ) / activeBookings.length,
          2,
        )
      : 0;

    return {
      summary: {
        bookingCount: selectedBookings.length,
        activeBookingCount: activeBookings.length,
        cancellationCount: cancelledBookings.length,
        cancellationRate: overlappingBookings.length
          ? roundTo(
              (cancelledBookings.length / overlappingBookings.length) * 100,
            )
          : 0,
        revenue,
        averageBookingValue,
        averageStayNights: average(stayNights),
        averageLeadDays: average(leadTimes),
        occupancyRate: availableRoomNights
          ? roundTo((occupiedRoomNights / availableRoomNights) * 100)
          : 0,
        revenuePerAvailableRoom: availableRoomNights
          ? roundTo(revenue / availableRoomNights, 2)
          : 0,
      },
      activeRoomCount: rooms.length,
      periodDayCount: dayCount,
      daily,
      mealPlans: mealPlanCounts,
      categories: [...categoryCounts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((left, right) => right.count - left.count),
      rooms: [...roomCounts.values()].sort(
        (left, right) => right.count - left.count,
      ),
      periods: {
        weekdays: formatPeriods(periods.weekdays).sort(
          (left, right) => Number(left.key) - Number(right.key),
        ),
        months: formatPeriods(periods.months),
        seasons: formatPeriods(periods.seasons),
      },
    };
  }

  async updateStatus(bookingId: number, dto: UpdateBookingStatusDto) {
    if (dto.status === BookingStatus.CONFIRMED) {
      throw new BadRequestException(
        'Status can only be changed to CHECKED_IN, CHECKED_OUT, or CANCELLED',
      );
    }

    let updatedBooking: BookingWithUser;
    try {
      updatedBooking = await this.prisma.booking.update({
        where: { id: bookingId },
        data: { status: dto.status },
        include: bookingWithUserIncludes,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException(`Booking ${bookingId} not found`);
      }

      throw error;
    }

    this.notificationsGateway.notifyUser(updatedBooking.user.id, {
      type: 'booking.status_changed',
      bookingId: updatedBooking.id,
      message: `Статус бронирования №${updatedBooking.id}: ${bookingStatusLabels[updatedBooking.status]}`,
    });

    return updatedBooking;
  }
}
