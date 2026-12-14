"use client";

import { EmailCodeVerification } from "@/components/EmailCodeVerification";

export default function VerifyLoginPage() {
  return <EmailCodeVerification purpose="login" />;
}
