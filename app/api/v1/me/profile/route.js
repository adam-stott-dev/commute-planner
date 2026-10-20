// Change the signed-in person's home and fuel economy.
import { apiRoute, apiJson, apiError, body, OPTIONS } from "@/lib/server/api.js";
import { profileInput } from "@/lib/server/core.js";

export { OPTIONS };
export const PATCH = apiRoute(async (request, ctx, { local, supabase, user }) => {
  if (local) return apiError(400, "no_database", "No database: your home is kept in this browser.");
  const { values, error } = profileInput(await body(request));
  if (error) return apiError(400, "invalid_parameter", error);
  const { error: dbError } = await supabase.from("profiles").update(values).eq("user_id", user.id);
  if (dbError) throw new Error(dbError.message);
  return apiJson({ saved: true });
}, { auth: "user" });
