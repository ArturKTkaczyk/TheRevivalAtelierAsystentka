import { z } from "zod";
import { hasValidSession } from "../../../lib/auth";
import { getSupabase } from "../../../lib/supabase";
import {
  clearProfile,
  deleteProfileFact,
  loadProfile,
  ProfileInputError,
  setProfileName,
  updateProfileFact,
} from "../../../lib/user-profile";

// Profil użytkownika (jeden wiersz w user_profiles):
// GET — odczyt, PATCH — poprawka imienia lub jednego faktu / usunięcie faktu, DELETE — wyczyszczenie całego profilu.

const text = (message: string, status: number) =>
  new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

async function prepare() {
  // Najpierw sesja — bez niej 401 i żadnego zapytania do bazy.
  if (!(await hasValidSession())) return { error: text("Brak sesji albo wygasła. Odśwież stronę i wpisz hasło.", 401) };
  const db = getSupabase();
  if (!db) return { error: text("Baza nie jest skonfigurowana na serwerze.", 503) };
  return { db };
}

function failure(e: unknown, what: string) {
  if (e instanceof ProfileInputError) return text(e.message, 400);
  console.error(`Profil — ${what}:`, e);
  return text(`Nie udało się ${what}. Spróbuj ponownie za chwilę.`, 502);
}

export async function GET() {
  const p = await prepare();
  if ("error" in p) return p.error;
  try {
    return Response.json(await loadProfile(p.db));
  } catch (e) {
    return failure(e, "wczytać profilu");
  }
}

const PatchBody = z.union([
  z.object({ name: z.string().max(200).nullable() }).strict(),
  z
    .object({
      fact: z.object({ key: z.string().min(1).max(100), newKey: z.string().max(100).optional(), value: z.string().max(400) }),
    })
    .strict(),
  z.object({ deleteFact: z.string().min(1).max(100) }).strict(),
]);

export async function PATCH(req: Request) {
  const p = await prepare();
  if ("error" in p) return p.error;
  let body: z.infer<typeof PatchBody>;
  try {
    body = PatchBody.parse(await req.json());
  } catch {
    return text("Nieprawidłowe dane zmiany profilu.", 400);
  }
  try {
    if ("name" in body) return Response.json(await setProfileName(p.db, body.name));
    if ("fact" in body) {
      const { key, newKey, value } = body.fact;
      return Response.json(await updateProfileFact(p.db, key, { newKey: newKey?.trim() ? newKey : undefined, value }));
    }
    return Response.json(await deleteProfileFact(p.db, body.deleteFact));
  } catch (e) {
    return failure(e, "zapisać zmiany");
  }
}

export async function DELETE() {
  const p = await prepare();
  if ("error" in p) return p.error;
  try {
    return Response.json(await clearProfile(p.db));
  } catch (e) {
    return failure(e, "wyczyścić profilu");
  }
}
