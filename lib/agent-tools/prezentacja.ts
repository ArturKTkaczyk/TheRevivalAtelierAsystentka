import { tool } from "ai";
import { z } from "zod";
import { brakKlucza, getJson, komunikatSieci, niepowodzenie, pobrano } from "./http";

// Unsplash: GET https://api.unsplash.com/search/photos, nagłówek Authorization: Client-ID <UNSPLASH_ACCESS_KEY>.
// Wytyczne Unsplash: zdjęcia osadzamy z ich serwera (hotlink) i podpisujemy autora oraz Unsplash.
type UnsplashResp = {
  results?: {
    id: string;
    alt_description?: string | null;
    description?: string | null;
    urls: { regular: string; small: string };
    links: { html: string };
    user: { name: string; links: { html: string } };
  }[];
};

const UTM = "utm_source=revival_atelier_asystentka&utm_medium=referral";

/** Produkty po sesji z oferty atelier (therevivalatelier.com/pl/oferta) + zapytanie po angielsku do Unsplash. */
const PRODUKTY = {
  "album fine-art": { zapytanie: "luxury photo album open pages", oferta: "Album fine-art — dodatek od 1 500 zł; w pakiecie La Couture album lub praca wielkoformatowa." },
  "foliobox z odbitkami": { zapytanie: "photo prints box fine art prints", oferta: "Foliobox z odbitkami — w cenie pakietu La Maison (3 800 zł) i kolekcji Maison." },
  akryl: { zapytanie: "acrylic photo print on wall interior", oferta: "Akryl — dodatek od 1 200 zł." },
  "płótno": { zapytanie: "canvas print interior wall", oferta: "Płótno — dodatek od 1 200 zł." },
  "triplex / passe-partout": { zapytanie: "framed photo triptych passe-partout gallery wall", oferta: "Triplex / passe-partout — dodatek od 600 zł." },
  "praca wielkoformatowa": { zapytanie: "large framed fine art print living room", oferta: "Praca wielkoformatowa — w pakiecie La Couture (6 500 zł) i kolekcji Couture." },
} as const;

export type PrezentacjaOutput =
  | {
      ok: true;
      produkt: string;
      oferta: string;
      zdjecia: { url: string; miniatura: string; opis: string | null; autor: string; autorLink: string; unsplashLink: string }[];
      uwaga: string;
      zrodlo: string;
      pobrano: string;
    }
  | { ok: false; komunikat: string; pobrano: string };

export const prezentacjaProduktu = tool({
  description:
    "Szybka wizualna prezentacja produktu po sesji (album fine-art, foliobox, akryl, płótno, triplex/passe-partout, " +
    "praca wielkoformatowa): zdjęcia poglądowe z Unsplash + informacja z oferty atelier. Użyj, gdy klientka pyta, jak będzie " +
    "wyglądał efekt końcowy, jaki produkt wybrać albo prosi o pokazanie przykładów. Zdjęcia są poglądowe (nie są pracami atelier) " +
    "— zawsze to zaznacz. Klientka zobaczy galerię w czacie.",
  inputSchema: z.object({
    produkt: z.enum(Object.keys(PRODUKTY) as [keyof typeof PRODUKTY, ...(keyof typeof PRODUKTY)[]]).describe("Produkt po sesji."),
    nastroj: z.string().trim().max(80).optional().describe("Opcjonalny klimat wnętrza / kolorystyka po angielsku lub polsku, np. „minimal black and white”."),
    liczbaZdjec: z.number().int().min(1).max(6).default(4).describe("Ile zdjęć poglądowych pokazać (1–6)."),
  }),
  execute: async ({ produkt, nastroj, liczbaZdjec }): Promise<PrezentacjaOutput> => {
    const key = process.env.UNSPLASH_ACCESS_KEY;
    if (!key) return brakKlucza("UNSPLASH_ACCESS_KEY", "prezentacjaProduktu");

    const p = PRODUKTY[produkt];
    const query = [p.zapytanie, nastroj ?? ""].filter(Boolean).join(" ").slice(0, 120);
    const url =
      "https://api.unsplash.com/search/photos?" +
      new URLSearchParams({ query, per_page: String(liczbaZdjec), orientation: "landscape", content_filter: "high" });
    const r = await getJson<UnsplashResp>(url, { headers: { Authorization: `Client-ID ${key}`, "Accept-Version": "v1" } });
    if (!r.ok) return niepowodzenie(komunikatSieci("Unsplash", r));

    const zdjecia = (r.data.results ?? []).slice(0, liczbaZdjec).map((x) => ({
      url: x.urls.regular,
      miniatura: x.urls.small,
      opis: x.alt_description ?? x.description ?? null,
      autor: x.user.name,
      autorLink: `${x.user.links.html}?${UTM}`,
      unsplashLink: `https://unsplash.com/?${UTM}`,
    }));
    if (!zdjecia.length) return niepowodzenie(`Unsplash nie znalazł zdjęć poglądowych dla „${produkt}”. Opisz produkt słowami.`);

    return {
      ok: true,
      produkt,
      oferta: p.oferta,
      zdjecia,
      uwaga: "Zdjęcia poglądowe z Unsplash — pokazują typ produktu, nie są pracami The Revival Atelier.",
      zrodlo: "Unsplash",
      pobrano: pobrano(),
    };
  },
});
