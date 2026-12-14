"use client";

import { BarChart3, Download, RefreshCw, TrendingUp } from "lucide-react";
import { useEffect, useState } from "react";
import { apiGet } from "@/lib/api";

type BookingStatus = "CONFIRMED" | "CHECKED_IN" | "CHECKED_OUT" | "CANCELLED";
type PeriodView = "weekdays" | "months" | "seasons";

interface AnalyticsData {
  summary: {
    bookingCount: number;
    activeBookingCount: number;
    cancellationCount: number;
    cancellationRate: number;
    revenue: number;
    averageBookingValue: number;
    averageStayNights: number;
    averageLeadDays: number;
    occupancyRate: number;
    revenuePerAvailableRoom: number;
  };
  activeRoomCount: number;
  periodDayCount: number;
  daily: Array<{
    date: string;
    occupiedRooms: number;
    freeRooms: number;
    occupancyRate: number;
    revenue: number;
  }>;
  mealPlans: Array<{
    mealPlan: string;
    label: string;
    count: number;
    percentage: number;
  }>;
  categories: Array<{ name: string; count: number }>;
  rooms: Array<{
    roomNumber: string;
    categoryName: string;
    count: number;
  }>;
  periods: Record<
    PeriodView,
    Array<{
      key: string;
      label: string;
      days: number;
      occupiedRoomNights: number;
      availableRoomNights: number;
      occupancyRate: number;
      revenue: number;
    }>
  >;
}

const bookingStatuses: Array<{ value: BookingStatus; label: string }> = [
  { value: "CONFIRMED", label: "Подтверждено" },
  { value: "CHECKED_IN", label: "Заселён" },
  { value: "CHECKED_OUT", label: "Выселен" },
  { value: "CANCELLED", label: "Отменено" },
];

const periodViews: Array<{ value: PeriodView; label: string }> = [
  { value: "weekdays", label: "Дни недели" },
  { value: "months", label: "Месяцы" },
  { value: "seasons", label: "Сезоны" },
];

function localDateOffset(offset: number) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const localDate = new Date(
    date.getTime() - date.getTimezoneOffset() * 60_000,
  );
  return localDate.toISOString().slice(0, 10);
}

function formatMoney(value: number) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "BYN",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatDay(value: string) {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00.000Z`));
}

function escapeXml(value: string) {
  return value.replace(/[<>&'"]/g, (character) => {
    const entities: Record<string, string> = {
      "<": "&lt;",
      ">": "&gt;",
      "&": "&amp;",
      "'": "&apos;",
      '"': "&quot;",
    };
    return entities[character];
  });
}

function downloadAnalyticsReport(
  data: AnalyticsData,
  dateFrom: string,
  dateTo: string,
  statuses: BookingStatus[],
  periodView: PeriodView,
) {
  const width = 1200;
  const margin = 56;
  const gap = 16;
  const parts: string[] = [];
  let cursor = 42;
  const text = (
    x: number,
    y: number,
    value: string,
    size = 14,
    color = "#334155",
    weight = 400,
    anchor: "start" | "middle" | "end" = "start",
  ) => {
    parts.push(
      `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${color}">${escapeXml(value)}</text>`,
    );
  };
  const rect = (
    x: number,
    y: number,
    w: number,
    h: number,
    fill: string,
    stroke = "none",
    radius = 12,
  ) => {
    parts.push(
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" stroke="${stroke}"/>`,
    );
  };
  const line = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string,
  ) =>
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}"/>`,
    );

  const selectedStatusLabels = bookingStatuses
    .filter(({ value }) => statuses.includes(value))
    .map(({ label }) => label);
  const selectedPeriodLabel =
    periodViews.find(({ value }) => value === periodView)?.label ?? "";

  text(
    margin,
    cursor + 22,
    "Отчёт по аналитике бронирований",
    28,
    "#0f172a",
    700,
  );
  cursor += 48;
  text(
    margin,
    cursor,
    `Период: ${formatDay(dateFrom)} — ${formatDay(dateTo)}`,
    15,
    "#475569",
    600,
  );
  cursor += 25;
  text(
    margin,
    cursor,
    `Статусы: ${selectedStatusLabels.join(", ")}`,
    12,
    "#64748b",
  );
  cursor += 28;

  const metricCards = [
    [
      "Загрузка номеров",
      `${data.summary.occupancyRate}%`,
      `${data.activeRoomCount} активных номеров`,
    ],
    [
      "Расчётная выручка",
      formatMoney(data.summary.revenue),
      "Без отменённых броней",
    ],
    [
      "Доход на доступный номер",
      formatMoney(data.summary.revenuePerAvailableRoom),
      "За номеро-ночь",
    ],
    [
      "Доля отмен",
      `${data.summary.cancellationRate}%`,
      `${data.summary.cancellationCount} отмен`,
    ],
    [
      "Бронирований",
      String(data.summary.bookingCount),
      `${data.summary.activeBookingCount} не отменено`,
    ],
    [
      "Средняя сумма брони",
      formatMoney(data.summary.averageBookingValue),
      "Неотменённые брони",
    ],
    [
      "Средняя длительность",
      `${data.summary.averageStayNights} ночи`,
      "Ночей на бронирование",
    ],
    ["Срок до заезда", `${data.summary.averageLeadDays} дн.`, "В среднем"],
  ];
  const cardWidth = (width - margin * 2 - gap * 3) / 4;
  const cardHeight = 92;
  metricCards.forEach(([label, value, detail], index) => {
    const row = Math.floor(index / 4);
    const column = index % 4;
    const x = margin + column * (cardWidth + gap);
    const y = cursor + row * (cardHeight + 12);
    rect(x, y, cardWidth, cardHeight, "#ffffff", "#e2e8f0");
    text(x + 16, y + 24, label, 12, "#64748b", 600);
    text(x + 16, y + 55, value, 21, "#0f172a", 700);
    text(x + 16, y + 76, detail, 11, "#94a3b8");
  });
  cursor += cardHeight * 2 + 12 + 24;

  const dailyPanelHeight = 310;
  rect(
    margin,
    cursor,
    width - margin * 2,
    dailyPanelHeight,
    "#ffffff",
    "#e2e8f0",
  );
  text(margin + 20, cursor + 30, "Загрузка по дням", 17, "#0f172a", 700);
  text(margin + 20, cursor + 51, "Доля занятых номеров, %", 12, "#64748b");
  const plotX = margin + 62;
  const plotY = cursor + 74;
  const plotWidth = width - margin * 2 - 94;
  const plotHeight = 174;
  for (let percentage = 0; percentage <= 100; percentage += 25) {
    const y = plotY + plotHeight - (percentage / 100) * plotHeight;
    line(plotX, y, plotX + plotWidth, y, "#e2e8f0");
    text(plotX - 12, y + 4, String(percentage), 10, "#94a3b8", 400, "end");
  }
  const points = data.daily.map((day, index) => {
    const x =
      data.daily.length === 1
        ? plotX + plotWidth / 2
        : plotX + (index / (data.daily.length - 1)) * plotWidth;
    const y =
      plotY +
      plotHeight -
      (Math.min(day.occupancyRate, 100) / 100) * plotHeight;
    return { x, y };
  });
  if (points.length) {
    const linePath = points
      .map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y}`)
      .join(" ");
    const areaPath = `${linePath} L${points[points.length - 1].x},${plotY + plotHeight} L${points[0].x},${plotY + plotHeight} Z`;
    parts.push(`<path d="${areaPath}" fill="#f59e0b" fill-opacity="0.14"/>`);
    parts.push(
      `<path d="${linePath}" fill="none" stroke="#d97706" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`,
    );
    if (points.length === 1) {
      parts.push(
        `<circle cx="${points[0].x}" cy="${points[0].y}" r="5" fill="#d97706"/>`,
      );
    }
  } else {
    text(
      plotX + plotWidth / 2,
      plotY + plotHeight / 2,
      "Нет данных",
      13,
      "#94a3b8",
      400,
      "middle",
    );
  }
  text(plotX, plotY + plotHeight + 24, formatDay(dateFrom), 11, "#64748b");
  text(
    plotX + plotWidth,
    plotY + plotHeight + 24,
    formatDay(dateTo),
    11,
    "#64748b",
    400,
    "end",
  );
  cursor += dailyPanelHeight + 22;

  const periodData = data.periods[periodView];
  const periodPanelHeight = Math.max(150, 78 + periodData.length * 30);
  rect(
    margin,
    cursor,
    width - margin * 2,
    periodPanelHeight,
    "#ffffff",
    "#e2e8f0",
  );
  text(
    margin + 20,
    cursor + 30,
    `Загрузка и выручка: ${selectedPeriodLabel.toLowerCase()}`,
    17,
    "#0f172a",
    700,
  );
  if (periodData.length) {
    const barX = margin + 250;
    const barWidth = 490;
    periodData.forEach((period, index) => {
      const y = cursor + 70 + index * 30;
      text(margin + 20, y + 13, period.label, 12, "#475569", 600);
      rect(barX, y + 2, barWidth, 12, "#f1f5f9", "none", 6);
      rect(
        barX,
        y + 2,
        (barWidth * Math.min(period.occupancyRate, 100)) / 100,
        12,
        "#f59e0b",
        "none",
        6,
      );
      text(
        barX + barWidth + 18,
        y + 13,
        `${period.occupancyRate}%`,
        12,
        "#475569",
        600,
      );
      text(
        width - margin - 18,
        y + 13,
        formatMoney(period.revenue),
        12,
        "#047857",
        600,
        "end",
      );
    });
  } else {
    text(
      margin + 20,
      cursor + 70,
      "Нет данных за выбранный период.",
      12,
      "#64748b",
    );
  }
  cursor += periodPanelHeight + 22;

  const categoryItems = data.categories.slice(0, 8).map((item) => ({
    label: item.name,
    value: item.count,
    detail: String(item.count),
  }));
  const breakdownPanels = [
    {
      title: "Тарифы питания",
      items: data.mealPlans.map((item) => ({
        label: item.label,
        value: item.count,
        detail: `${item.count} · ${item.percentage}%`,
      })),
    },
    {
      title: "Категории номеров",
      items: categoryItems,
    },
    {
      title: "Популярные номера",
      items: data.rooms.slice(0, 8).map((item) => ({
        label: `№ ${item.roomNumber} · ${item.categoryName}`,
        value: item.count,
        detail: String(item.count),
      })),
    },
  ];
  const breakdownRows = Math.max(
    1,
    ...breakdownPanels.map((panel) => panel.items.length),
  );
  const breakdownHeight = 68 + breakdownRows * 31;
  const panelWidth = (width - margin * 2 - gap * 2) / 3;
  breakdownPanels.forEach((panel, panelIndex) => {
    const x = margin + panelIndex * (panelWidth + gap);
    rect(x, cursor, panelWidth, breakdownHeight, "#ffffff", "#e2e8f0");
    text(x + 16, cursor + 28, panel.title, 15, "#0f172a", 700);
    const maxValue = Math.max(1, ...panel.items.map((item) => item.value));
    panel.items.forEach((item, index) => {
      const rowY = cursor + 58 + index * 31;
      const displayLabel =
        item.label.length > 18 ? `${item.label.slice(0, 17)}…` : item.label;
      text(x + 15, rowY + 10, displayLabel, 10, "#475569", 500);
      rect(x + 146, rowY + 2, 112, 8, "#f1f5f9", "none", 4);
      rect(
        x + 146,
        rowY + 2,
        (112 * item.value) / maxValue,
        8,
        "#0f766e",
        "none",
        4,
      );
      text(
        x + panelWidth - 14,
        rowY + 10,
        item.detail,
        10,
        "#334155",
        600,
        "end",
      );
    });
    if (!panel.items.length) {
      text(x + 16, cursor + 58, "Нет данных", 12, "#94a3b8");
    }
  });
  cursor += breakdownHeight + 20;

  text(
    margin,
    cursor,
    "Отменённые брони не входят в загрузку и выручку. Выручка расчётная и не является суммой фактических платежей.",
    11,
    "#64748b",
  );
  const height = cursor + 38;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#f8fafc"/>${parts.join("")}</svg>`;
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `booking-analytics-${dateFrom}-${dateTo}.svg`;
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-950">
        {value}
      </p>
      {detail && <p className="mt-1 text-xs text-slate-400">{detail}</p>}
    </article>
  );
}

export default function AnalyticsTab() {
  const [dateFrom, setDateFrom] = useState(() => localDateOffset(-29));
  const [dateTo, setDateTo] = useState(() => localDateOffset(0));
  const [statuses, setStatuses] = useState<BookingStatus[]>(
    bookingStatuses.map(({ value }) => value),
  );
  const [periodView, setPeriodView] = useState<PeriodView>("weekdays");
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [reloadCounter, setReloadCounter] = useState(0);

  const statusesKey = statuses.join(",");

  useEffect(() => {
    let isCurrentRequest = true;
    const query = new URLSearchParams({
      dateFrom,
      dateTo,
      statuses: statusesKey,
    });

    void Promise.resolve().then(() => {
      if (!isCurrentRequest) return;
      setIsLoading(true);
      setError("");
      setData(null);

      void apiGet<AnalyticsData>(
        `/bookings/admin/analytics?${query.toString()}`,
      )
        .then((result) => {
          if (isCurrentRequest) setData(result);
        })
        .catch((requestError: unknown) => {
          if (isCurrentRequest) {
            setError(
              requestError instanceof Error
                ? requestError.message
                : "Не удалось загрузить аналитику.",
            );
          }
        })
        .finally(() => {
          if (isCurrentRequest) setIsLoading(false);
        });
    });

    return () => {
      isCurrentRequest = false;
    };
  }, [dateFrom, dateTo, statusesKey, reloadCounter]);

  function toggleStatus(status: BookingStatus) {
    setStatuses((current) => {
      if (current.includes(status)) {
        return current.length > 1
          ? current.filter((value) => value !== status)
          : current;
      }
      return [...current, status];
    });
  }

  const summary = data?.summary;
  const periods = data?.periods[periodView] ?? [];
  const maxPeriodRevenue = Math.max(
    1,
    ...periods.map((period) => period.revenue),
  );

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-serif text-2xl font-semibold text-slate-950">
              Аналитика бронирований
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Загрузка номерного фонда, тарифы и выручка за выбранный период.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                if (!data) return;
                setDownloadError("");
                try {
                  downloadAnalyticsReport(
                    data,
                    dateFrom,
                    dateTo,
                    statuses,
                    periodView,
                  );
                } catch (downloadFailure: unknown) {
                  setDownloadError(
                    downloadFailure instanceof Error
                      ? downloadFailure.message
                      : "Не удалось сформировать файл отчёта.",
                  );
                }
              }}
              disabled={!data || isLoading}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-slate-950 px-3 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download size={15} />
              Скачать отчёт SVG
            </button>
            <button
              type="button"
              onClick={() => setReloadCounter((count) => count + 1)}
              disabled={isLoading}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw
                size={15}
                className={isLoading ? "animate-spin" : ""}
              />
              Обновить
            </button>
          </div>
        </div>

        <div className="mt-5 grid gap-4 lg:grid-cols-[auto_auto_1fr]">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              С даты
            </span>
            <input
              type="date"
              value={dateFrom}
              onChange={(event) => setDateFrom(event.target.value)}
              className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              По дату
            </span>
            <input
              type="date"
              value={dateTo}
              onChange={(event) => setDateTo(event.target.value)}
              className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
            />
          </label>
          <fieldset>
            <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Статусы бронирования
            </legend>
            <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 px-3 py-2">
              {bookingStatuses.map(({ value, label }) => (
                <label
                  key={value}
                  className="inline-flex items-center gap-2 text-xs text-slate-600"
                >
                  <input
                    type="checkbox"
                    checked={statuses.includes(value)}
                    disabled={statuses.length === 1 && statuses.includes(value)}
                    onChange={() => toggleStatus(value)}
                    className="size-4 rounded border-slate-300 accent-amber-600"
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <p className="mt-3 text-xs leading-5 text-slate-400">
          В выборку входят бронирования, проживание по которым пересекается с
          выбранным периодом; день выезда не считается занятой ночью. Отменённые
          брони не входят в занятость и выручку. Доля отмен считается по всем
          статусам за период. Выручка расчётная, по суммам бронирований, а не по
          фактическим платежам.
        </p>
      </section>

      {downloadError && (
        <p
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-700"
        >
          {downloadError}
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-700"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReloadCounter((count) => count + 1)}
            className="shrink-0 rounded-lg p-1 hover:bg-rose-100"
            aria-label="Повторить загрузку аналитики"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      )}

      {isLoading && !data ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-5 py-16 text-center text-sm text-slate-500">
          Загружаем статистику…
        </div>
      ) : summary && data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric
              label="Загрузка номеров"
              value={`${summary.occupancyRate}%`}
              detail={`${data.activeRoomCount} активных номеров · ${data.periodDayCount} дней`}
            />
            <Metric
              label="Расчётная выручка"
              value={formatMoney(summary.revenue)}
              detail="Отменённые брони исключены"
            />
            <Metric
              label="Доход на доступный номер"
              value={formatMoney(summary.revenuePerAvailableRoom)}
              detail="За одну доступную номеро-ночь"
            />
            <Metric
              label="Средняя длительность"
              value={`${summary.averageStayNights} ночи`}
              detail="По неотменённым бронированиям"
            />
            <Metric
              label="Бронирований"
              value={String(summary.bookingCount)}
              detail={`${summary.activeBookingCount} не отменено`}
            />
            <Metric
              label="Доля отмен"
              value={`${summary.cancellationRate}%`}
              detail={`${summary.cancellationCount} отмен`}
            />
            <Metric
              label="Средняя сумма брони"
              value={formatMoney(summary.averageBookingValue)}
              detail="По неотменённым бронированиям"
            />
            <Metric
              label="Срок до заезда"
              value={`${summary.averageLeadDays} дн.`}
              detail="Среднее время от создания до заезда"
            />
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-950">
                  <TrendingUp size={19} className="text-amber-700" />
                  Загрузка и выручка по периодам
                </h3>
                <p className="mt-1 text-sm text-slate-500">
                  Загрузка рассчитана по занятым номеро-ночам.
                </p>
              </div>
              <div className="flex rounded-xl bg-slate-100 p-1">
                {periodViews.map(({ value, label }) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setPeriodView(value)}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${
                      periodView === value
                        ? "bg-white text-slate-950 shadow-sm"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {periods.length ? (
              <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {periods.map((period) => (
                  <article
                    key={period.key}
                    className="rounded-xl border border-slate-100 bg-slate-50/70 p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <h4 className="font-semibold text-slate-800">
                        {period.label}
                      </h4>
                      <span className="text-xs text-slate-400">
                        {period.days} дн.
                      </span>
                    </div>
                    <div className="mt-4">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500">Загрузка</span>
                        <span className="font-semibold text-slate-700">
                          {period.occupancyRate}%
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-200">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{
                            width: `${Math.min(period.occupancyRate, 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                    <div className="mt-4">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500">Выручка</span>
                        <span className="font-semibold text-slate-700">
                          {formatMoney(period.revenue)}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-200">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{
                            width: `${Math.min(
                              (period.revenue / maxPeriodRevenue) * 100,
                              100,
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <p className="mt-6 rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
                За этот период данных нет.
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4 sm:px-6">
              <BarChart3 size={18} className="text-amber-700" />
              <div>
                <h3 className="font-semibold text-slate-950">
                  Занятость по дням
                </h3>
                <p className="text-xs text-slate-500">
                  Свободные номера и загрузка по каждому дню.
                </p>
              </div>
            </div>
            {data.daily.length ? (
              <div className="max-h-[28rem] overflow-auto">
                <table className="w-full min-w-[620px] border-collapse text-left text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Дата</th>
                      <th className="px-5 py-3 font-semibold">Занято</th>
                      <th className="px-5 py-3 font-semibold">Свободно</th>
                      <th className="px-5 py-3 font-semibold">Загрузка</th>
                      <th className="px-5 py-3 text-right font-semibold">
                        Выручка
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.daily.map((day) => (
                      <tr key={day.date} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-medium text-slate-800">
                          {formatDay(day.date)}
                        </td>
                        <td className="px-5 py-3 text-slate-600">
                          {day.occupiedRooms}
                        </td>
                        <td className="px-5 py-3 text-slate-600">
                          {day.freeRooms}
                        </td>
                        <td className="px-5 py-3">
                          <span className="inline-flex min-w-14 justify-center rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
                            {day.occupancyRate}%
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right font-medium text-slate-700">
                          {formatMoney(day.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-5 py-10 text-center text-sm text-slate-500">
                За этот период бронирований нет.
              </p>
            )}
          </section>

          <div className="grid gap-6 xl:grid-cols-3">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="font-semibold text-slate-950">Тарифы питания</h3>
              <p className="mt-1 text-sm text-slate-500">
                Среди неотменённых бронирований
              </p>
              <div className="mt-5 space-y-4">
                {data.mealPlans.map((plan) => (
                  <div key={plan.mealPlan}>
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="text-slate-600">{plan.label}</span>
                      <span className="font-semibold text-slate-800">
                        {plan.count} · {plan.percentage}%
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-amber-500"
                        style={{ width: `${plan.percentage}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <RankingPanel
              title="Популярные категории"
              emptyText="Нет бронирований по выбранным фильтрам."
              items={data.categories.map((category) => ({
                key: category.name,
                label: category.name,
                count: category.count,
              }))}
            />
            <RankingPanel
              title="Популярные номера"
              emptyText="Нет бронирований по выбранным фильтрам."
              items={data.rooms.slice(0, 8).map((room) => ({
                key: room.roomNumber,
                label: `№ ${room.roomNumber} · ${room.categoryName}`,
                count: room.count,
              }))}
            />
          </div>
        </>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white px-5 py-16 text-center text-sm text-slate-500">
          Нет данных для отображения.
        </div>
      )}
    </div>
  );
}

function RankingPanel({
  title,
  emptyText,
  items,
}: {
  title: string;
  emptyText: string;
  items: Array<{ key: string; label: string; count: number }>;
}) {
  const maxCount = Math.max(1, ...items.map((item) => item.count));

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 className="font-semibold text-slate-950">{title}</h3>
      {items.length ? (
        <div className="mt-5 space-y-4">
          {items.map((item) => (
            <div key={item.key}>
              <div className="flex justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-slate-600">
                  {item.label}
                </span>
                <span className="shrink-0 font-semibold text-slate-800">
                  {item.count}
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-slate-800"
                  style={{ width: `${(item.count / maxCount) * 100}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-5 text-sm text-slate-500">{emptyText}</p>
      )}
    </section>
  );
}
