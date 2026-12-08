// Zapis i odczyt rozmów w Supabase (tabele conversations i messages).
// Używany tylko na serwerze: klienta bazy dostaje z lib/supabase.ts (tam jest `server-only`).
// Funkcje przyjmują klienta jako parametr — dzięki temu testy podstawiają atrapę bazy.
import { getToolName, isToolUIPart, type UIMessage } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ConversationId = number;

/** Zamiast obrazów w bazie zapisujemy tylko ten dopisek. */
export const IMAGE_PLACEHOLDER = "[obraz]";
const TITLE_MAX = 80;

/** Id rozmowy z przeglądarki: tylko dodatnia liczba całkowita. */
export function parseConversationId(v: unknown): ConversationId | null {
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Tekst wiadomości do zapisu w bazie.
 * Zdjęcia od użytkownika i obrazy z narzędzi (generujObraz, prezentacjaProduktu) → „[obraz]”, nigdy plik.
 */
export function messageToStoredText(m: UIMessage): string {
  const out: string[] = [];
  for (const p of m.parts) {
    if (p.type === "text") {
      if (p.text.trim()) out.push(p.text.trim());
    } else if (p.type === "file") {
      if (p.mediaType.startsWith("image/")) out.push(IMAGE_PLACEHOLDER);
    } else if (isToolUIPart(p) && p.state === "output-available") {
      const name = getToolName(p);
      const ok = (p.output as { ok?: unknown } | undefined)?.ok === true;
      if (ok && (name === "generujObraz" || name === "prezentacjaProduktu")) out.push(IMAGE_PLACEHOLDER);
    }
  }
  return out.join("\n\n");
}

/** Tytuł rozmowy z pierwszej wiadomości użytkownika. */
export function titleFrom(m: UIMessage | undefined): string {
  const t = (m ? messageToStoredText(m) : "").replace(/\s+/g, " ").trim();
  if (!t) return "Nowa rozmowa";
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t;
}

/** Czy rozmowa o tym id istnieje. */
export async function conversationExists(db: SupabaseClient, id: ConversationId): Promise<boolean> {
  const { data, error } = await db.from("conversations").select("id").eq("id", id).maybeSingle();
  if (error) throw new Error(`Supabase (conversations): ${error.message}`);
  return Boolean(data);
}

/** Nowa rozmowa — zwraca jej id z bazy. */
export async function createConversation(db: SupabaseClient, title: string): Promise<ConversationId> {
  const { data, error } = await db.from("conversations").insert({ title }).select("id").single();
  if (error || !data) throw new Error(`Supabase (conversations): ${error?.message ?? "brak id"}`);
  return Number((data as { id: number | string }).id);
}

/**
 * Zapisuje jedną wymianę: wiadomość użytkownika, potem odpowiedź agenta — w tej kolejności, jednym zapytaniem.
 * Unikalny indeks (conversation_id, ui_id) + ignoreDuplicates: ponowny zapis tej samej wiadomości nic nie zmienia.
 */
export async function saveTurn(
  db: SupabaseClient,
  conversationId: ConversationId,
  turn: { user?: UIMessage; assistant?: UIMessage },
): Promise<number> {
  const rows = [turn.user, turn.assistant]
    .filter((m): m is UIMessage => Boolean(m))
    .map((m) => ({ conversation_id: conversationId, role: m.role, content: messageToStoredText(m), ui_id: m.id }))
    .filter((r) => (r.role === "user" || r.role === "assistant") && r.content.length > 0);
  if (rows.length === 0) return 0;
  const { error } = await db.from("messages").upsert(rows, { onConflict: "conversation_id,ui_id", ignoreDuplicates: true });
  if (error) throw new Error(`Supabase (messages): ${error.message}`);
  return rows.length;
}

/** Wiadomości rozmowy jako UIMessage (sam tekst), w kolejności zapisu. */
export async function loadMessages(db: SupabaseClient, conversationId: ConversationId): Promise<UIMessage[]> {
  const { data, error } = await db
    .from("messages")
    .select("id, ui_id, role, content")
    .eq("conversation_id", conversationId)
    .order("id", { ascending: true });
  if (error) throw new Error(`Supabase (messages): ${error.message}`);
  return ((data ?? []) as { id: number; ui_id: string | null; role: string; content: string | null }[])
    .filter((r) => r.role === "user" || r.role === "assistant")
    .map((r) => ({
      id: r.ui_id ?? `db-${r.id}`,
      role: r.role as "user" | "assistant",
      parts: [{ type: "text" as const, text: r.content ?? "" }],
    }));
}

/** Ostatnia rozmowa (ta z najnowszą wiadomością) albo null, gdy baza jest pusta. */
export async function loadLatestConversation(
  db: SupabaseClient,
): Promise<{ conversationId: ConversationId; messages: UIMessage[] } | null> {
  const { data, error } = await db
    .from("messages")
    .select("conversation_id")
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Supabase (messages): ${error.message}`);
  if (!data) return null;
  const conversationId = Number((data as { conversation_id: number | string }).conversation_id);
  return { conversationId, messages: await loadMessages(db, conversationId) };
}

// ---------- Historia rozmów ----------

export type ConversationSummary = { id: ConversationId; title: string; createdAt: string; messageCount: number };

/** Lista rozmów (najnowsze na górze), tylko te z co najmniej jedną wiadomością. */
export async function listConversations(db: SupabaseClient, limit = 50): Promise<ConversationSummary[]> {
  const { data, error } = await db
    .from("conversations")
    .select("id, title, created_at, messages(count)")
    .order("id", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Supabase (conversations): ${error.message}`);
  return ((data ?? []) as { id: number; title: string | null; created_at: string; messages?: { count: number }[] }[])
    .map((r) => ({
      id: Number(r.id),
      title: r.title?.trim() || "Nowa rozmowa",
      createdAt: r.created_at,
      messageCount: r.messages?.[0]?.count ?? 0,
    }))
    .filter((c) => c.messageCount > 0);
}

/** Zmiana tytułu rozmowy. */
export async function updateConversationTitle(db: SupabaseClient, id: ConversationId, title: string): Promise<void> {
  const { error } = await db.from("conversations").update({ title }).eq("id", id);
  if (error) throw new Error(`Supabase (conversations): ${error.message}`);
}

/**
 * Usuwa rozmowę razem z wiadomościami.
 * Najpierw wiadomości (nie polegamy tylko na ON DELETE CASCADE), potem sama rozmowa.
 * Zwraca false, gdy takiej rozmowy nie było.
 */
export async function deleteConversation(db: SupabaseClient, id: ConversationId): Promise<boolean> {
  const del = await db.from("messages").delete().eq("conversation_id", id);
  if (del.error) throw new Error(`Supabase (messages): ${del.error.message}`);
  const { data, error } = await db.from("conversations").delete().eq("id", id).select("id");
  if (error) throw new Error(`Supabase (conversations): ${error.message}`);
  return Array.isArray(data) && data.length > 0;
}
