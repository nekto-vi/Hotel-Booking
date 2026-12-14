import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { BookingMealPlan, BookingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { BookingsService } from './bookings.service';

describe('BookingsService', () => {
  let service: BookingsService;
  const transaction = {
    room: { findUnique: jest.fn() },
    booking: { findFirst: jest.fn(), create: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn(),
    room: { findMany: jest.fn() },
    booking: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };
  const notificationsGateway = {
    notifyAdmins: jest.fn(),
    notifyUser: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookingsService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsGateway, useValue: notificationsGateway },
      ],
    }).compile();

    service = module.get<BookingsService>(BookingsService);
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(
      (callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('creates a confirmed booking and calculates its total price', async () => {
    transaction.room.findUnique.mockResolvedValue({
      id: 8,
      isAvailable: true,
      pricePerNight: new Prisma.Decimal('125.50'),
    });
    transaction.booking.findFirst.mockResolvedValue(null);
    transaction.booking.create.mockResolvedValue({ id: 11 });

    await expect(
      service.createBooking(4, {
        roomId: 8,
        checkIn: '2026-12-10',
        checkOut: '2026-12-13',
        mealPlan: BookingMealPlan.NO_MEALS,
        mealGuests: 1,
        totalPrice: 1,
      }),
    ).resolves.toEqual({ id: 11 });

    expect(transaction.booking.findFirst).toHaveBeenCalledWith({
      where: {
        roomId: 8,
        status: { not: BookingStatus.CANCELLED },
        checkIn: { lt: new Date('2026-12-13T00:00:00.000Z') },
        checkOut: { gt: new Date('2026-12-10T00:00:00.000Z') },
      },
      select: { id: true },
    });
    expect(transaction.booking.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 4,
          roomId: 8,
          checkIn: new Date('2026-12-10T00:00:00.000Z'),
          checkOut: new Date('2026-12-13T00:00:00.000Z'),
          totalPrice: new Prisma.Decimal('376.50'),
          mealPlan: BookingMealPlan.NO_MEALS,
          mealGuests: 1,
          status: BookingStatus.CONFIRMED,
        }),
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
    expect(notificationsGateway.notifyAdmins).toHaveBeenCalledWith({
      type: 'booking.created',
      bookingId: 11,
      message: 'Новое бронирование №11',
    });
  });

  it('rejects a booking when the room has an overlapping reservation', async () => {
    transaction.room.findUnique.mockResolvedValue({
      id: 8,
      isAvailable: true,
      pricePerNight: new Prisma.Decimal('125.50'),
    });
    transaction.booking.findFirst.mockResolvedValue({ id: 10 });

    await expect(
      service.createBooking(4, {
        roomId: 8,
        checkIn: '2026-12-10',
        checkOut: '2026-12-13',
        mealPlan: BookingMealPlan.NO_MEALS,
        mealGuests: 1,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(transaction.booking.create).not.toHaveBeenCalled();
  });

  it('calculates buffet breakfast per guest instead of trusting client total', async () => {
    transaction.room.findUnique.mockResolvedValue({
      id: 8,
      capacity: 3,
      isAvailable: true,
      pricePerNight: new Prisma.Decimal('100.00'),
    });
    transaction.booking.findFirst.mockResolvedValue(null);
    transaction.booking.create.mockResolvedValue({ id: 12 });

    await service.createBooking(4, {
      roomId: 8,
      checkIn: '2026-12-10',
      checkOut: '2026-12-12',
      mealPlan: BookingMealPlan.BREAKFAST_BUFFET,
      mealGuests: 2,
      totalPrice: 1,
    });

    expect(transaction.booking.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          totalPrice: new Prisma.Decimal('300.00'),
          mealPlan: BookingMealPlan.BREAKFAST_BUFFET,
          mealGuests: 2,
        }),
      }),
    );
  });

  it('calculates every meal plan per guest and per night', async () => {
    transaction.room.findUnique.mockResolvedValue({
      id: 8,
      capacity: 4,
      isAvailable: true,
      pricePerNight: new Prisma.Decimal('100.00'),
    });
    transaction.booking.findFirst.mockResolvedValue(null);
    transaction.booking.create.mockResolvedValue({ id: 13 });

    await service.createBooking(4, {
      roomId: 8,
      checkIn: '2026-12-10',
      checkOut: '2026-12-11',
      mealPlan: BookingMealPlan.ALL_INCLUSIVE,
      mealGuests: 4,
      totalPrice: 1,
    });

    expect(transaction.booking.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          totalPrice: new Prisma.Decimal('420.00'),
          mealPlan: BookingMealPlan.ALL_INCLUSIVE,
          mealGuests: 4,
        }),
      }),
    );
  });

  it('calculates occupancy, revenue, cancellations, and booking breakdowns', async () => {
    prisma.room.findMany.mockResolvedValue([{ id: 1 }, { id: 2 }]);
    prisma.booking.findMany.mockResolvedValue([
      {
        id: 1,
        roomId: 1,
        checkIn: new Date('2026-03-01T00:00:00.000Z'),
        checkOut: new Date('2026-03-03T00:00:00.000Z'),
        createdAt: new Date('2026-02-20T00:00:00.000Z'),
        totalPrice: new Prisma.Decimal('200'),
        mealPlan: BookingMealPlan.NO_MEALS,
        status: BookingStatus.CONFIRMED,
        room: {
          roomNumber: '101',
          category: { name: 'Стандарт' },
        },
      },
      {
        id: 2,
        roomId: 2,
        checkIn: new Date('2026-03-02T00:00:00.000Z'),
        checkOut: new Date('2026-03-04T00:00:00.000Z'),
        createdAt: new Date('2026-02-25T00:00:00.000Z'),
        totalPrice: new Prisma.Decimal('300'),
        mealPlan: BookingMealPlan.BREAKFAST_AND_DINNER,
        status: BookingStatus.CHECKED_IN,
        room: {
          roomNumber: '202',
          category: { name: 'Люкс' },
        },
      },
      {
        id: 3,
        roomId: 1,
        checkIn: new Date('2026-03-02T00:00:00.000Z'),
        checkOut: new Date('2026-03-03T00:00:00.000Z'),
        createdAt: new Date('2026-02-28T00:00:00.000Z'),
        totalPrice: new Prisma.Decimal('100'),
        mealPlan: BookingMealPlan.ALL_INCLUSIVE,
        status: BookingStatus.CANCELLED,
        room: {
          roomNumber: '101',
          category: { name: 'Стандарт' },
        },
      },
    ]);

    const result = await service.getAnalytics({
      dateFrom: '2026-03-01',
      dateTo: '2026-03-03',
    });

    expect(result.summary).toEqual({
      bookingCount: 3,
      activeBookingCount: 2,
      cancellationCount: 1,
      cancellationRate: 33.3,
      revenue: 500,
      averageBookingValue: 250,
      averageStayNights: 2,
      averageLeadDays: 7,
      occupancyRate: 66.7,
      revenuePerAvailableRoom: 83.33,
    });
    expect(result.daily).toEqual([
      {
        date: '2026-03-01',
        occupiedRooms: 1,
        freeRooms: 1,
        occupancyRate: 50,
        revenue: 100,
      },
      {
        date: '2026-03-02',
        occupiedRooms: 2,
        freeRooms: 0,
        occupancyRate: 100,
        revenue: 250,
      },
      {
        date: '2026-03-03',
        occupiedRooms: 1,
        freeRooms: 1,
        occupancyRate: 50,
        revenue: 150,
      },
    ]);
    expect(result.mealPlans).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          mealPlan: BookingMealPlan.NO_MEALS,
          count: 1,
          percentage: 50,
        }),
        expect.objectContaining({
          mealPlan: BookingMealPlan.BREAKFAST_AND_DINNER,
          count: 1,
          percentage: 50,
        }),
        expect.objectContaining({
          mealPlan: BookingMealPlan.ALL_INCLUSIVE,
          count: 0,
          percentage: 0,
        }),
      ]),
    );
    expect(result.categories).toEqual([
      { name: 'Стандарт', count: 1 },
      { name: 'Люкс', count: 1 },
    ]);
    expect(result.rooms).toEqual([
      { roomNumber: '101', categoryName: 'Стандарт', count: 1 },
      { roomNumber: '202', categoryName: 'Люкс', count: 1 },
    ]);
    expect(result.periods.months).toEqual([
      expect.objectContaining({
        key: '2026-03',
        days: 3,
        occupiedRoomNights: 4,
        availableRoomNights: 6,
        occupancyRate: 66.7,
        revenue: 500,
      }),
    ]);
  });

  it('applies status filters to booking metrics while excluding cancelled revenue', async () => {
    prisma.room.findMany.mockResolvedValue([{ id: 1 }]);
    prisma.booking.findMany.mockResolvedValue([
      {
        id: 1,
        roomId: 1,
        checkIn: new Date('2026-03-01T00:00:00.000Z'),
        checkOut: new Date('2026-03-02T00:00:00.000Z'),
        createdAt: new Date('2026-02-20T00:00:00.000Z'),
        totalPrice: new Prisma.Decimal('200'),
        mealPlan: BookingMealPlan.NO_MEALS,
        status: BookingStatus.CONFIRMED,
        room: {
          roomNumber: '101',
          category: { name: 'Стандарт' },
        },
      },
      {
        id: 2,
        roomId: 1,
        checkIn: new Date('2026-03-01T00:00:00.000Z'),
        checkOut: new Date('2026-03-02T00:00:00.000Z'),
        createdAt: new Date('2026-02-25T00:00:00.000Z'),
        totalPrice: new Prisma.Decimal('100'),
        mealPlan: BookingMealPlan.ALL_INCLUSIVE,
        status: BookingStatus.CANCELLED,
        room: {
          roomNumber: '101',
          category: { name: 'Стандарт' },
        },
      },
    ]);

    const result = await service.getAnalytics({
      dateFrom: '2026-03-01',
      dateTo: '2026-03-01',
      statuses: 'CANCELLED',
    });

    expect(result.summary).toMatchObject({
      bookingCount: 1,
      activeBookingCount: 0,
      cancellationCount: 1,
      revenue: 0,
      averageBookingValue: 0,
      occupancyRate: 0,
    });
    expect(result.daily[0]).toMatchObject({
      occupiedRooms: 0,
      freeRooms: 1,
      revenue: 0,
    });
  });

  it('distributes booking revenue in cents without losing value across nights', async () => {
    prisma.room.findMany.mockResolvedValue([{ id: 1 }]);
    prisma.booking.findMany.mockResolvedValue([
      {
        id: 1,
        roomId: 1,
        checkIn: new Date('2026-03-01T00:00:00.000Z'),
        checkOut: new Date('2026-03-04T00:00:00.000Z'),
        createdAt: new Date('2026-02-20T00:00:00.000Z'),
        totalPrice: new Prisma.Decimal('100'),
        mealPlan: BookingMealPlan.NO_MEALS,
        status: BookingStatus.CONFIRMED,
        room: {
          roomNumber: '101',
          category: { name: 'Стандарт' },
        },
      },
    ]);

    const result = await service.getAnalytics({
      dateFrom: '2026-03-01',
      dateTo: '2026-03-03',
    });

    expect(result.daily.map((day) => day.revenue)).toEqual([
      33.34, 33.33, 33.33,
    ]);
    expect(result.summary.revenue).toBe(100);
  });

  it('rejects invalid analytics date ranges and booking statuses', async () => {
    await expect(
      service.getAnalytics({
        dateFrom: '2026-03-02',
        dateTo: '2026-03-01',
      }),
    ).rejects.toThrow('dateFrom must be on or before dateTo');
    await expect(
      service.getAnalytics({
        dateFrom: '2026-02-30',
        dateTo: '2026-03-01',
      }),
    ).rejects.toThrow('Date filters must be valid calendar dates');
    await expect(
      service.getAnalytics({
        dateFrom: '2026-03-01',
        dateTo: '2026-03-01',
        statuses: 'NOT_A_STATUS',
      }),
    ).rejects.toThrow('One or more booking statuses are invalid');
    expect(prisma.booking.findMany).not.toHaveBeenCalled();
  });
});
