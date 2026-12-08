import { tool } from "ai";
import { z } from "zod";
import { niepowodzenie, pobrano } from "./http";

// Notatki w PAMIĘCI SERWERA: znikają po restarcie, a na hostingu (wiele instancji) mogą się różnić między zapytaniami.
// Na następnej lekcji przeniesiemy je do bazy danych.
type Notatka = { id: number; tresc: string; utworzono: string };
const MAX_NOTATEK = 200;

const store = globalThis as unknown as { __revivalNotatki?: { next: number; items: Notatka[] } };
function notes() {
  store.__revivalNotatki ??= { next: 1, items: [] };
  return store.__revivalNotatki;
}

/** Tylko do testów. */
export function wyczyscNotatki() {
  store.__revivalNotatki = { next: 1, items: [] };
}

const UWAGA = "Notatki są w pamięci serwera — znikną po jego restarcie.";

export const notatki = tool({
  description:
    "Zapisuje notatkę albo pokazuje zapisane notatki (np. ustalenia z klientką, rzeczy do sprawdzenia, pomysły na sesję). " +
    "Użyj akcji „zapisz”, gdy użytkownik prosi o zapamiętanie / zanotowanie czegoś, a „pokaż”, gdy pyta o notatki.",
  inputSchema: z.object({
    akcja: z.enum(["zapisz", "pokaż"]).describe("„zapisz” — dodaj notatkę; „pokaż” — wypisz zapisane notatki."),
    tresc: z.string().trim().min(1).max(2000).optional().describe("Treść notatki (wymagana przy „zapisz”)."),
  }),
  execute: async ({ akcja, tresc }) => {
    const s = notes();
    if (akcja === "zapisz") {
      if (!tresc) return niepowodzenie("Nie podano treści notatki do zapisania.");
      const n: Notatka = { id: s.next++, tresc, utworzono: pobrano() };
      s.items.push(n);
      if (s.items.length > MAX_NOTATEK) s.items.splice(0, s.items.length - MAX_NOTATEK);
      return { ok: true as const, akcja, zapisano: n, liczbaNotatek: s.items.length, uwaga: UWAGA, pobrano: pobrano() };
    }
    return {
      ok: true as const,
      akcja,
      liczbaNotatek: s.items.length,
      notatki: s.items.slice(-50),
      ...(s.items.length > 50 ? { pominieto: s.items.length - 50 } : {}),
      uwaga: UWAGA,
      pobrano: pobrano(),
    };
  },
});
