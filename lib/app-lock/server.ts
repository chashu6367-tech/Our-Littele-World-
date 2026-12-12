import "server-only";
import { NextResponse } from "next/server";
import { createClient as createAnonClient } from "@supabase/supabase-js";
import { supabaseEnv } from "@/lib/supabase/env";
export { verifySameOrigin } from "./origin";

export function noStoreJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function verifySupabasePassword(email: string, password: string): Promise<boolean> {
  if (!email || !password) return false;
  const { url, key } = supabaseEnv();
  const ephemeral = createAnonClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await ephemeral.auth.signInWithPassword({ email, password });
  return !error && !!data.user;
}
