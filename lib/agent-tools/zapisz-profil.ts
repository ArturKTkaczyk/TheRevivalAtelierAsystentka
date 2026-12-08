import { tool } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { checkFact, checkName, saveProfileFacts } from "../user-profile";
import { niepowodzenie, pobrano } from "./http";

/** Narzędzie zapiszProfil — pamięć o użytkowniku w tabeli user_profiles (jeden wiersz). */
export function createZapiszProfil(db: SupabaseClient | null) {
  return tool({
    description:
      "Zapamiętuje fakty o UŻYTKOWNIKU (osobie, z którą rozmawiasz): imię oraz inne fakty jako pary nazwa–wartość, " +
      "np. miasto: Warszawa, ulubione jedzenie: sushi, styl odpowiedzi: krótko i konkretnie. " +
      "Preferencje sesji zapisuj ZAWSZE pod stałymi nazwami: „dlaczego sesja” (dlaczego chce sesję), " +
      "„co w sobie lubi”, „oczekiwania” (czego oczekuje od sesji i zdjęć), „poziom odsłonięcia”, „czego nie pokazywać”, " +
      "„klimat i estetyka”, „miejsce sesji”, a przy sesji wyjazdowej: „typ miejsca na wyjeździe”, „pora i klimat wyjazdu” " +
      "— własnymi, krótkimi słowami użytkownika. " +
      "Użyj TYLKO, gdy użytkownik mówi coś o sobie wprost i na serio („mam na imię…”, „mieszkam w…”, „wolę krótkie odpowiedzi”). " +
      "NIE zapisuj: domysłów, planów i zamiarów („może kiedyś…”, „w przyszłym roku…”), żartów i ironii, faktów o klientkach " +
      "ani innych osobach, treści wiadomości od klientów. NIGDY nie zapisuj haseł, kluczy, tokenów, numerów (karta, konto, PESEL, " +
      "dowód) ani danych wrażliwych (zdrowie, finanse, poglądy, wyznanie, życie intymne). Nowy fakt nie kasuje starych. " +
      "Po zapisie krótko potwierdź, co zapamiętałaś.",
    inputSchema: z
      .object({
        imie: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .optional()
          .describe("Imię albo forma, w jakiej użytkownik chce, żeby się do niego zwracać (zastępuje poprzednie)."),
        fakty: z
          .array(
            z.object({
              nazwa: z.string().trim().min(1).max(40).describe("Krótka nazwa faktu po polsku, np. „miasto”, „ulubione jedzenie”."),
              wartosc: z.string().trim().min(1).max(300).describe("Wartość, np. „Warszawa”."),
            }),
          )
          .max(10)
          .optional()
          .describe("Inne fakty o użytkowniku (bez imienia)."),
      })
      .refine((v) => Boolean(v.imie) || Boolean(v.fakty?.length), { message: "Podaj imię albo co najmniej jeden fakt." }),
    execute: async ({ imie, fakty }) => {
      if (!db) return niepowodzenie("Pamięć profilu jest wyłączona — serwer nie ma połączenia z bazą. Nic nie zapisano.");

      const accepted: Record<string, string> = {};
      const pominieto: { nazwa: string; powod: string }[] = [];
      for (const f of fakty ?? []) {
        const c = checkFact(f.nazwa, f.wartosc);
        if (c.ok) accepted[c.key] = c.value;
        else pominieto.push({ nazwa: c.key, powod: c.reason });
      }
      let name: string | undefined;
      if (imie) {
        try {
          name = checkName(imie);
        } catch (e) {
          pominieto.push({ nazwa: "imię", powod: e instanceof Error ? e.message : "niepoprawne" });
        }
      }
      if (!name && Object.keys(accepted).length === 0) {
        return { ...niepowodzenie("Nic nie zapisano — podane informacje nie nadają się do zapamiętania."), pominieto };
      }

      try {
        const profile = await saveProfileFacts(db, { name, facts: accepted });
        return {
          ok: true as const,
          zapisano: { ...(name ? { imie: name } : {}), fakty: accepted },
          ...(pominieto.length ? { pominieto } : {}),
          liczbaFaktowWProfilu: Object.keys(profile.preferences).length,
          pobrano: pobrano(),
        };
      } catch (e) {
        console.error("Nie udało się zapisać profilu:", e);
        return niepowodzenie("Nie udało się zapisać profilu w bazie. Spróbuj ponownie za chwilę.");
      }
    },
  });
}
