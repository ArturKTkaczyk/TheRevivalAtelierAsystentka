import Chat from "./chat";
import LoginForm from "./login-form";
import { getAuthConfig, hasValidSession } from "../lib/auth";
import { listConversations, loadLatestConversation, type ConversationSummary } from "../lib/chat-store";
import { getSupabase } from "../lib/supabase";
import { loadProfile } from "../lib/user-profile";

// Strona sprawdza sesję przy każdym wejściu (na serwerze).
export const dynamic = "force-dynamic";

export default async function Home() {
  const configured = getAuthConfig() !== null;
  const loggedIn = configured && (await hasValidSession());
  if (!loggedIn) return <LoginForm configured={configured} />;

  // Dopiero po sprawdzeniu sesji: ostatnia rozmowa z bazy (jeśli baza jest skonfigurowana i działa).
  let latest: Awaited<ReturnType<typeof loadLatestConversation>> = null;
  let conversations: ConversationSummary[] = [];
  let profileName: string | null = null;
  const db = getSupabase();
  if (db) {
    try {
      [latest, conversations] = await Promise.all([loadLatestConversation(db), listConversations(db)]);
    } catch (e) {
      console.error("Nie udało się wczytać rozmów z bazy:", e);
    }
    try {
      profileName = (await loadProfile(db)).name;
    } catch (e) {
      console.error("Nie udało się wczytać profilu:", e);
    }
  }
  return (
    <Chat
      initialConversationId={latest?.conversationId ?? null}
      initialMessages={latest?.messages ?? []}
      initialConversations={conversations}
      historyEnabled={db !== null}
      profileName={profileName}
    />
  );
}
