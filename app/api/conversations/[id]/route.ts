import { hasValidSession } from "../../../../lib/auth";
import { deleteConversation, loadMessages, parseConversationId } from "../../../../lib/chat-store";
import { getSupabase } from "../../../../lib/supabase";

// Jedna rozmowa: GET — wiadomości, DELETE — usunięcie rozmowy razem z wiadomościami.

const text = (message: string, status: number) =>
  new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

async function prepare(ctx: { params: Promise<{ id: string }> }) {
  // Najpierw sesja — bez niej 401 i żadnego zapytania do bazy.
  if (!(await hasValidSession())) return { error: text("Brak sesji albo wygasła. Odśwież stronę i wpisz hasło.", 401) };
  const id = parseConversationId((await ctx.params).id);
  if (!id) return { error: text("Nieprawidłowe id rozmowy.", 400) };
  const db = getSupabase();
  if (!db) return { error: text("Baza rozmów nie jest skonfigurowana na serwerze.", 503) };
  return { id, db };
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const p = await prepare(ctx);
  if ("error" in p) return p.error;
  try {
    return Response.json({ conversationId: p.id, messages: await loadMessages(p.db, p.id) });
  } catch (e) {
    console.error("Nie udało się wczytać rozmowy:", e);
    return text("Nie udało się wczytać rozmowy. Spróbuj ponownie za chwilę.", 502);
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const p = await prepare(ctx);
  if ("error" in p) return p.error;
  try {
    const deleted = await deleteConversation(p.db, p.id);
    return deleted ? new Response(null, { status: 204 }) : text("Tej rozmowy już nie ma.", 404);
  } catch (e) {
    console.error("Nie udało się usunąć rozmowy:", e);
    return text("Nie udało się usunąć rozmowy. Spróbuj ponownie za chwilę.", 502);
  }
}
