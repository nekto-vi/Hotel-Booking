import {
  BookingMealPlan,
  BookingStatus,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'node:crypto';

const prisma = new PrismaClient();
const millisecondsPerDay = 24 * 60 * 60 * 1000;

function addDays(date: Date, days: number) {
  return new Date(date.getTime() + days * millisecondsPerDay);
}

function getBookingStatus(
  index: number,
  checkIn: Date,
  checkOut: Date,
  today: Date,
): BookingStatus {
  if (index % 8 === 0) return BookingStatus.CANCELLED;
  if (checkOut <= today) return BookingStatus.CHECKED_OUT;
  if (checkIn <= today) return BookingStatus.CHECKED_IN;
  return BookingStatus.CONFIRMED;
}

async function seedAnalyticsBookings() {
  const rooms = await prisma.room.findMany({
    where: { isAvailable: true },
    select: {
      id: true,
      roomNumber: true,
      capacity: true,
      pricePerNight: true,
    },
    orderBy: { roomNumber: 'asc' },
  });

  if (rooms.length === 0) {
    throw new Error(
      'Cannot seed analytics bookings: no available rooms exist in the database.',
    );
  }

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const searchStart = addDays(today, -240);
  const searchEnd = addDays(today, 246);
  const [reservations, existingDemoBookings] = await Promise.all([
    prisma.booking.findMany({
      where: {
        status: { not: BookingStatus.CANCELLED },
        checkIn: { lt: searchEnd },
        checkOut: { gt: searchStart },
      },
      select: { roomId: true, checkIn: true, checkOut: true },
    }),
    prisma.booking.findMany({
      where: { comment: { startsWith: 'TEST_ANALYTICS_DEMO_' } },
      select: { comment: true },
    }),
  ]);
  const existingMarkers = new Set(
    existingDemoBookings
      .map((booking) => booking.comment)
      .filter((comment): comment is string => comment !== null),
  );
  const mealPlans = Object.values(BookingMealPlan);
  const mealPlanRates: Record<BookingMealPlan, number> = {
    NO_MEALS: 0,
    BREAKFAST_BUFFET: 25,
    BREAKFAST_AND_DINNER: 50,
    ALL_INCLUSIVE: 80,
  };
  const placeholderPasswordHash = await bcrypt.hash(
    randomBytes(32).toString('hex'),
    10,
  );
  let createdCount = 0;
  let skippedCount = 0;

  for (let index = 0; index < 50; index += 1) {
    const sequence = String(index + 1).padStart(3, '0');
    const marker = `TEST_ANALYTICS_DEMO_${sequence}`;
    if (existingMarkers.has(marker)) {
      skippedCount += 1;
      continue;
    }

    const desiredOffset =
      index === 25 ? -1 : -180 + Math.round((index * 360) / 49);
    const nights = 1 + (index % 6);
    const orderedRooms = rooms.map(
      (_, roomOffset) => rooms[(index + roomOffset) % rooms.length],
    );
    let slot:
      | {
          room: (typeof rooms)[number];
          checkIn: Date;
          checkOut: Date;
        }
      | undefined;

    search: for (let shift = 0; shift <= 60; shift += 1) {
      const offsets =
        shift === 0
          ? [desiredOffset]
          : [desiredOffset + shift, desiredOffset - shift];
      for (const offset of offsets) {
        const checkIn = addDays(today, offset);
        const checkOut = addDays(checkIn, nights);
        for (const room of orderedRooms) {
          const overlaps = reservations.some(
            (reservation) =>
              reservation.roomId === room.id &&
              reservation.checkIn < checkOut &&
              reservation.checkOut > checkIn,
          );
          if (!overlaps) {
            slot = { room, checkIn, checkOut };
            break search;
          }
        }
      }
    }

    if (!slot) {
      throw new Error(
        `Cannot find an available room for analytics demo booking ${sequence}.`,
      );
    }

    const email = `analytics-demo-${sequence}@example.test`;
    const createdAt = addDays(slot.checkIn, -(1 + (index % 30)));
    createdAt.setUTCHours(12, 0, 0, 0);
    const user = await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        email,
        passwordHash: placeholderPasswordHash,
        firstName: `Тестовый гость ${sequence}`,
        lastName: 'Аналитика',
        phone: `00000000${sequence}`,
        emailVerified: false,
        createdAt,
      },
    });

    const mealPlan = mealPlans[index % mealPlans.length];
    const mealGuests = 1 + (index % slot.room.capacity);
    const totalPrice = new Prisma.Decimal(slot.room.pricePerNight.toString())
      .add(new Prisma.Decimal(mealPlanRates[mealPlan]).mul(mealGuests))
      .mul(nights)
      .toDecimalPlaces(2);
    const status = getBookingStatus(index, slot.checkIn, slot.checkOut, today);

    await prisma.booking.create({
      data: {
        userId: user.id,
        roomId: slot.room.id,
        checkIn: slot.checkIn,
        checkOut: slot.checkOut,
        totalPrice,
        mealPlan,
        mealGuests,
        status,
        comment: marker,
        createdAt,
      },
    });

    if (status !== BookingStatus.CANCELLED) {
      reservations.push({
        roomId: slot.room.id,
        checkIn: slot.checkIn,
        checkOut: slot.checkOut,
      });
    }
    existingMarkers.add(marker);
    createdCount += 1;
  }

  console.log(
    `Analytics demo data: ${createdCount} bookings created, ${skippedCount} already present.`,
  );
}

async function main() {
  // 1. Создаем категории
  const catStandard = await prisma.category.upsert({
    where: { name: 'Стандарт' },
    update: {},
    create: {
      name: 'Стандарт',
      description: 'Уютный однокомнатный номер со всеми удобствами',
    },
  });

  const catDeluxe = await prisma.category.upsert({
    where: { name: 'Делюкс' },
    update: {},
    create: {
      name: 'Делюкс',
      description: 'Просторный улучшенный номер с панорамным видом',
    },
  });

  const catSuite = await prisma.category.upsert({
    where: { name: 'Люкс' },
    update: {},
    create: {
      name: 'Люкс',
      description: 'Двухкомнатные апартаменты премиум-класса',
    },
  });

  // 2. Создаем удобства
  const wifi = await prisma.amenity.upsert({
    where: { name: 'Бесплатный Wi-Fi' },
    update: {},
    create: { name: 'Бесплатный Wi-Fi', icon: 'Wifi' },
  });
  const tv = await prisma.amenity.upsert({
    where: { name: 'Smart TV' },
    update: {},
    create: { name: 'Smart TV', icon: 'Tv' },
  });
  const ac = await prisma.amenity.upsert({
    where: { name: 'Кондиционер' },
    update: {},
    create: { name: 'Кондиционер', icon: 'Wind' },
  });
  const bar = await prisma.amenity.upsert({
    where: { name: 'Мини-бар' },
    update: {},
    create: { name: 'Мини-бар', icon: 'Coffee' },
  });

  // 3. Создаем номера с красивыми фотографиями Unsplash
  const roomsData = [
    {
      roomNumber: '101',
      categoryId: catStandard.id,
      capacity: 2,
      pricePerNight: 120,
      images:
        'https://images.unsplash.com/photo-1611892440504-42a792e24d32?auto=format&fit=crop&w=800&q=80',
    },
    {
      roomNumber: '102',
      categoryId: catStandard.id,
      capacity: 1,
      pricePerNight: 95,
      images:
        'https://images.unsplash.com/photo-1590490360182-c33d57733427?auto=format&fit=crop&w=800&q=80',
    },
    {
      roomNumber: '201',
      categoryId: catDeluxe.id,
      capacity: 2,
      pricePerNight: 210,
      images:
        'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?auto=format&fit=crop&w=800&q=80',
    },
    {
      roomNumber: '301',
      categoryId: catSuite.id,
      capacity: 4,
      pricePerNight: 380,
      images:
        'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?auto=format&fit=crop&w=800&q=80',
    },
  ];

  for (const r of roomsData) {
    const room = await prisma.room.upsert({
      where: { roomNumber: r.roomNumber },
      update: {},
      create: {
        roomNumber: r.roomNumber,
        categoryId: r.categoryId,
        capacity: r.capacity,
        pricePerNight: r.pricePerNight,
        images: r.images,
      },
    });

    // привязываем Wi-Fi и TV к каждому
    await prisma.roomAmenity.upsert({
      where: { roomId_amenityId: { roomId: room.id, amenityId: wifi.id } },
      update: {},
      create: { roomId: room.id, amenityId: wifi.id },
    });
    await prisma.roomAmenity.upsert({
      where: { roomId_amenityId: { roomId: room.id, amenityId: tv.id } },
      update: {},
      create: { roomId: room.id, amenityId: tv.id },
    });
  }

  await seedAnalyticsBookings();
  console.log(
    'Seed успешно выполнен: добавлены категории, номера и демо-брони!',
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => await prisma.$disconnect());
