import LoginForm from "../login-form";
import ProfileEditor from "./profile-editor";
import { getAuthConfig, hasValidSession } from "../../lib/auth";
import { getSupabase } from "../../lib/supabase";
import { EMPTY_PROFILE, loadProfile, type UserProfile } from "../../lib/user-profile";

// Strona profilu sprawdza sesję przy każdym wejściu (na serwerze); bez sesji — formularz logowania.
export const dynamic = "force-dynamic";

export const metadata = { title: "Profil — Asystentka The Revival Atelier" };

export default async function ProfilePage() {
  const configured = getAuthConfig() !== null;
  const loggedIn = configured && (await hasValidSession());
  if (!loggedIn) return <LoginForm configured={configured} />;

  const db = getSupabase();
  let profile: UserProfile = EMPTY_PROFILE;
  let loadError: string | null = db ? null : "Baza nie jest skonfigurowana na serwerze — profil nie jest zapisywany.";
  if (db) {
    try {
      profile = await loadProfile(db);
    } catch (e) {
      console.error("Nie udało się wczytać profilu:", e);
      loadError = "Nie udało się wczytać profilu z bazy. Odśwież stronę za chwilę.";
    }
  }
  return <ProfileEditor initialProfile={profile} loadError={loadError} />;
}
