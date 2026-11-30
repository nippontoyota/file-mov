import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { requireStaff } from "@/modules/identity/session";

export default async function Workspace() {
  const headerList = await headers();
  const asRole = headerList.get("x-as-role");
  if (asRole === "cashier") redirect("/cashier?as=cashier");
  if (asRole === "acc") redirect("/accounts?as=acc");
  if (asRole === "bo") redirect("/back-office?as=bo");
  if (asRole === "ins") redirect("/insurance?as=ins");
  if (asRole === "accessories") redirect("/accessories?as=accessories");
  if (asRole === "security") redirect("/security?as=security");
  if (asRole === "admin") redirect("/staff?as=admin");
  if (asRole === "tl") redirect("/bookings?as=tl");
  if (asRole === "sm") redirect("/sales-manager?as=sm");

  const session = await requireStaff();
  const roles = session.memberships.map(m => m.role);
  if (roles.includes("Cashier")) redirect("/cashier?as=cashier");
  if (roles.includes("Accounts")) redirect("/accounts?as=acc");
  if (roles.includes("BO")) redirect("/back-office?as=bo");
  if (roles.includes("Insurance")) redirect("/insurance?as=ins");
  if (roles.includes("Accessories")) redirect("/accessories?as=accessories");
  if (roles.includes("Security")) redirect("/security?as=security");
  if (roles.includes("Admin")) redirect("/staff?as=admin");
  if (roles.includes("TL")) redirect("/bookings?as=tl");
  if (roles.includes("SM")) redirect("/sales-manager?as=sm");

  redirect("/bookings?as=so");
}
