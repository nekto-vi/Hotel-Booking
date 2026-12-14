"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, MailCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/context/AuthContext";

export type EmailCodePurpose = "login" | "registration";

const PENDING_CODE_EMAIL_KEYS: Record<EmailCodePurpose, string> = {
  login: "hotel-booking-pending-login-email",
  registration: "hotel-booking-pending-registration-email",
};

export function EmailCodeVerification({
  purpose,
}: {
  purpose: EmailCodePurpose;
}) {
  const { verifyLogin, verifyRegistration } = useAuth();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const pendingEmailKey = PENDING_CODE_EMAIL_KEYS[purpose];

  useEffect(() => {
    if (!window.sessionStorage.getItem(pendingEmailKey)) {
      router.replace(purpose === "login" ? "/login" : "/register");
    }
  }, [pendingEmailKey, purpose, router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = window.sessionStorage.getItem(pendingEmailKey);
    if (!email || !/^\d{4}$/.test(code)) {
      router.replace(purpose === "login" ? "/login" : "/register");
      return;
    }

    setError("");
    setIsSubmitting(true);
    try {
      if (purpose === "login") {
        await verifyLogin({ email, code });
        router.replace("/");
      } else {
        await verifyRegistration({ email, code });
        router.replace("/");
      }
      window.sessionStorage.removeItem(pendingEmailKey);
    } catch (verificationError) {
      setError(
        verificationError instanceof Error
          ? verificationError.message
          : "Не удалось проверить код. Попробуйте снова.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const isRegistration = purpose === "registration";

  return (
    <main className="flex flex-1 items-center justify-center bg-[#f7f6f2] px-4 py-12 sm:px-6">
      <section className="w-full max-w-lg rounded-3xl border border-slate-200/80 bg-white p-7 shadow-[0_24px_70px_-35px_rgba(15,23,42,0.3)] sm:p-10">
        <span className="flex size-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-800">
          <MailCheck size={27} />
        </span>
        <h1 className="mt-6 font-serif text-3xl font-semibold text-slate-950">
          {isRegistration ? "Подтвердите электронную почту" : "Подтвердите вход"}
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Мы отправили четырёхзначный код на указанный адрес электронной почты.
          Введите его ниже. Код действует 10 минут.
        </p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-5">
          <label className="block">
            <span className="mb-2 block text-sm font-medium text-slate-700">
              Код из письма
            </span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{4}"
              maxLength={4}
              required
              value={code}
              onChange={(event) =>
                setCode(event.target.value.replace(/\D/g, "").slice(0, 4))
              }
              placeholder="0000"
              className="h-14 w-full rounded-xl border border-slate-200 bg-white px-4 text-center font-mono text-2xl tracking-[0.6em] text-slate-900 outline-none transition placeholder:text-slate-300 focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
            />
          </label>

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting || code.length !== 4}
            className="flex h-13 w-full items-center justify-center gap-2 rounded-xl bg-slate-950 px-5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting
              ? "Проверяем код…"
              : isRegistration
                ? "Подтвердить почту"
                : "Подтвердить и войти"}
            {!isSubmitting && <ArrowRight size={17} />}
          </button>
        </form>

        <p className="mt-7 text-center text-sm text-slate-500">
          Не получается?{" "}
          <Link
            href="/login"
            onClick={() =>
              window.sessionStorage.removeItem(pendingEmailKey)
            }
            className="font-semibold text-slate-950 underline decoration-amber-500 decoration-2 underline-offset-4 hover:text-amber-800"
          >
            Вернуться ко входу
          </Link>
        </p>
      </section>
    </main>
  );
}
