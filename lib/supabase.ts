// Połączenie z bazą Supabase — WYŁĄCZNIE po stronie serwera.
// `server-only`: build Next.js przerwie się błędem, gdyby ten plik trafił do komponentu klienckiego.
// Klucz SUPABASE_SECRET_KEY omija RLS — nigdy NEXT_PUBLIC_, nigdy w przeglądarce.
import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

/** Czy serwer ma ustawione SUPABASE_URL i SUPABASE_SECRET_KEY (bez ujawniania wartości). */
export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SECRET_KEY?.trim());
}

/**
 * Klient Supabase dla serwera albo null, gdy brakuje konfiguracji
 * (wtedy aplikacja działa dalej, tylko bez zapisu rozmów).
 */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  client ??= createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    // Serwer nie loguje użytkowników Supabase — bez zapisu i odświeżania sesji auth.
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return client;
}
