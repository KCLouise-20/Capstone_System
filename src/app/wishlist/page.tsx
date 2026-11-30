import { redirect } from "next/navigation";
import { getCurrentUserProfile } from "@/lib/supabase/queries";

/** Legacy route retained so old bookmarks do not expose the retired voting-based wishlist. */
export default async function LegacyWishListPage() {
  const profile = await getCurrentUserProfile();
  if (profile?.role === "Admin" || profile?.permissions["Review annual supply plans"]) redirect("/annual-planning/review");
  if (profile?.permissions["Manage department requests"]) redirect("/department/annual-planning");
  redirect("/annual-supply-planning");
}
