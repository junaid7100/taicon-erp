import { forbidden } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import ImportClient from "./ImportClient";

// Historical import — Chief Admin only (spec §18/§20). The role check
// is server-side, like every import API route: other roles get a 403
// for the page itself, not just a hidden link.
export default async function ImportPage() {
  const user = await getSessionUser();
  if (!user || user.role !== "CHIEF_ADMIN") forbidden();
  return <ImportClient />;
}
