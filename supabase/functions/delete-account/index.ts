import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization");

  if (!url || !anonKey || !serviceRoleKey || !authorization) {
    return new Response(JSON.stringify({ error: "Server configuration or authorization missing." }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();

  if (userError || !userData.user) {
    return new Response(JSON.stringify({ error: "Validna prijava je obavezna." }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const userId = userData.user.id;

  async function collectFiles(prefix: string): Promise<string[]> {
    const { data, error } = await admin.storage.from("member-media").list(prefix, {
      limit: 1000,
      sortBy: { column: "name", order: "asc" }
    });
    if (error) throw error;

    const paths: string[] = [];
    for (const item of data || []) {
      const path = prefix ? prefix + "/" + item.name : item.name;
      if (item.id) paths.push(path);
      else paths.push(...await collectFiles(path));
    }
    return paths;
  }

  try {
    const files = await collectFiles(userId);
    for (let i = 0; i < files.length; i += 100) {
      const { error } = await admin.storage.from("member-media").remove(files.slice(i, i + 100));
      if (error) throw error;
    }

    async function deleteRows(table: string, column: string) {
      const { error } = await admin.from(table).delete().eq(column, userId);
      if (error && error.code !== "42P01" && error.code !== "PGRST205") throw error;
    }

    // Remove the member's authored content before deleting the Auth identity.
    // Missing optional feature tables are skipped; other database errors stop deletion.
    await deleteRows("garage_photos", "user_id");
    await deleteRows("garage_cars", "user_id");
    await deleteRows("social_post_likes", "user_id");
    await deleteRows("social_post_comments", "user_id");
    await deleteRows("social_posts", "user_id");
    await deleteRows("chat_messages", "user_id");
    await deleteRows("event_attendees", "user_id");
    await deleteRows("events", "organizer_id");
    await deleteRows("live_locations", "user_id");
    await deleteRows("cars", "user_id");
    await deleteRows("profiles", "id");
    await deleteRows("notifications", "user_id");
    await deleteRows("notifications", "actor_id");
    await deleteRows("blocked_users", "blocker_id");
    await deleteRows("blocked_users", "blocked_user_id");
    await deleteRows("user_reports", "reporter_id");
    await deleteRows("user_reports", "reported_user_id");

    const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
    if (deleteError) throw deleteError;

    return new Response(JSON.stringify({ success: true, message: "Nalog i povezani podaci su obrisani." }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  } catch (error) {
    console.error("delete-account failed:", error);
    return new Response(JSON.stringify({ error: "Brisanje nije završeno. Pokušaj ponovo ili kontaktiraj podršku." }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
});
