import { redirect } from "next/navigation";

/**
 * The root route is an entry point only.
 *
 * Authenticated users are redirected to /dashboard by src/proxy.ts.
 * Unauthenticated users are sent to /login here.
 *
 * Keep the Inventory page implementation in:
 *   src/app/inventory/page.tsx
 */
export default function HomePage() {
  redirect("/login");
}
