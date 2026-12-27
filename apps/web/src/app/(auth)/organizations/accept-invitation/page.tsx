import type { Metadata } from "next";
import { AcceptInvitation } from "@/features/employees/accept-invitation";

export const metadata: Metadata = { title: "Accept invitation", referrer: "no-referrer" };

export default function InvitationPage() {
  return <AcceptInvitation />;
}
