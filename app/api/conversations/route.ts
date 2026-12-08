import { hasValidSession } from "../../../lib/auth";
import { listConversations } from "../../../lib/chat-store";
import { getSupabase } from "../../../lib/supabase";

// Lista rozmów do panelu „Historia”.
export async function GET() {
  // Najpierw sesja — bez niej 401 i żadnego zapytania do bazy.
  if (!(await hasValidSession())) {
    return new Response("Brak sesji albo wygasła. Odśwież stronę i wpisz hasło.", { status: 401 });
  }
  const db = getSupabase();
  if (!db) return Response.json({ conversations: [], configured: false });
  try {
    return Response.json({ conversations: await listConversations(db), configured: true });
  } catch (e) {
    console.error("Nie udało się wczytać listy rozmów:", e);
    return new Response("Nie udało się wczytać historii rozmów. Spróbuj ponownie za chwilę.", { status: 502 });
  }
}
