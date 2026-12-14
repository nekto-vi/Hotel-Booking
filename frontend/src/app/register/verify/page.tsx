"use client";

import { EmailCodeVerification } from "@/components/EmailCodeVerification";

export default function VerifyRegistrationPage() {
  return <EmailCodeVerification purpose="registration" />;
}
