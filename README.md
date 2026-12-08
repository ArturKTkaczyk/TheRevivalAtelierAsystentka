# TheRevivalAtelierAsystentka

Asystentka AI dla The Revival Atelier — atelier fotografii kobiecej (akt, sensual, buduar), Warszawa.
Agentka **Maria-Luiza** przygotowuje szkice odpowiedzi dla klientek: oferta, przebieg sesji, obrazy, analiza plików.

Każda wersja ma swój katalog (`V2`…`V6`) i swoją gałąź w git o tej samej nazwie.

## Uruchomienie (Windows)

```
npm.cmd install
npm.cmd run dev
```

Potem otwórz http://localhost:3000 (nie adres IP — Next.js blokuje wtedy przyciski).
Klucze wpisz do `.env.local` według listy w `.env.example`. Klucza `SUPABASE_SECRET_KEY` nigdy nie poprzedzaj `NEXT_PUBLIC_`.

Testy: `npm.cmd run test:agent`, `test:narzedzia`, `test:analiza`, `test:pamiec`, `test:profil`.

## Historia wersji

- **V4** — nowy wygląd, tryb jasny/ciemny, 11 narzędzi agenta, pętla ReAct (6 kroków).
- **V5** — rozmowy w Supabase (`conversations`, `messages`), historia z tytułami od modelu i usuwaniem;
  pamięć o użytkowniku (`user_profiles`, jeden wiersz), narzędzie `zapiszProfil`, powitanie po imieniu,
  strona `/profile`, preferencje sesji (w tym sesja wyjazdowa L'Atelier Privé).
- **V6** — w przygotowaniu (poniżej).

## V6 — zaczątek

Punkt startowy: kopia działającej V5. Do zrobienia / do decyzji:

- [ ] Cel lekcji V6 — wpisać tutaj.
- [ ] Usunąć stare endpointy `/api/chat`, `/api/analyze`, `/api/image`, `/api/file-analysis` (zastąpione przez `/api/agent`) — po potwierdzeniu, że nic z nich nie korzysta.
- [ ] Sprawdzić zależność `@supabase/server` w `package.json` (nie używana w kodzie).
- [ ] Baza: zabrać rolom `anon` i `authenticated` uprawnienia do tabel (RLS jest włączony, bez polityk).
- [ ] Od lekcji 7: więcej niż jeden użytkownik — profil i rozmowy przypisane do konta, a nie jeden wiersz.
