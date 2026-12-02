# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) +
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.1] - 2026-12-02

### Naprawione
- Pelny tekst odpowiedzi jest teraz takze w `structuredContent.text`. Claude Code pokazuje modelowi tylko `structuredContent`, gdy jest obecne - tekst z `content` (np. sklad zarzadu, tresc przepisu, uzasadnienie) do niego nie docieral (zgloszone 2026-12-02).

## [1.3.0] - 2026-12-01

Fork `pwasniowski/mcp-eu-sparql`, paczka `@legal-link/mcp-eu-sparql`. Zmiana kontraktu
`search_by_date_range` (nowy parametr) i opisu `search_gdprhub` - descriptor lock zaktualizowany.

### Fixed

- **`search_gdprhub` zwracal 0 wynikow nawet dla "Schrems"** (przyklad z wlasnego opisu).
  Przyczyna po stronie GDPRhub: API MediaWiki (`/api.php`) dziala, ale indeks pelnotekstowy
  wiki jest praktycznie pusty (`list=search`: "Schrems" -> 0, "data" -> 1 na ~5300 artykulow).
  301 na `https://gdprhub.eu/` to tylko przekierowanie strony glownej na
  `/index.php/Welcome_to_GDPRhub`. Naprawa: pelny tekst + fallback na dopasowanie TYTULOW
  stron (lista tytulow z `list=allpages`, cache 6 h w pamieci procesu - to indeks do
  wyszukiwania, nie cache wynikow) + KATEGORIE (`Article N GDPR`, `UODO (Poland)`), opis strony
  z `pageprops.description` (zamiast surowego wikitekstu). Citation ma pole `match`.
- **`search_by_date_range`: duplikaty i brak tytulow.** Sprostowania maja w Cellar typ aktu
  (np. REG) ORAZ CORRIGENDUM -> dwa wiersze na CELEX. Wiersze sa teraz scalane po CELEX
  (`dedupeRows`), sprostowania domyslnie pomijane (`include_corrigenda=true` je dolacza,
  oznaczone "CORRIGENDUM (sprostowanie do aktu typu ...)"), wyniki bez CELEX odrzucane.
  Tytul: jezyk `lang` -> angielski -> dowolny jezyk (drugi przebieg), fallback oznaczony
  w tekscie i w `title_language`. `document_type=REG/DIR/DEC` obejmuje akty wykonawcze
  i delegowane (`*_IMPL`, `*_DEL`).
- **`search_cjeu` z `query` byl niedeterministyczny**: `FILTER(CONTAINS(...))` to pelny skan,
  Virtuoso po 30 s zwracal HTTP 206 z NIEPELNYM wynikiem ("Mahagében" raz trafial, raz 0).
  Teraz indeks `bif:contains` zaweza kandydatow (<1 s), CONTAINS zostaje jako dokladny filtr.
  Sygnatury spraw (`C-80/11`, `T-354/24`) sa rozwiazywane wprost na CELEX (tytuly Cellar
  pisza je z U+2011, wiec CONTAINS nie trafial nigdy).
- Odpowiedz 206/`S1TAT` (wynik niepelny) jest wykrywana i sygnalizowana (`incomplete: true`
  + ostrzezenie w tekscie) zamiast udawac kompletny wynik.
- `search_by_celex` dla CELEX przypietego do kilku works (np. `62011CJ0080`, lang=DEU) zwracal
  wiersz bez tytulu (LIMIT 1 na losowym work). Lookup CELEX/ECLI przez typowany literal
  `xsd:string` (indeks, ~0,7 s zamiast skanu). `search_cjeu_by_ecli` bez duplikatow.
- URL EUR-Lex w tekscie odpowiada `lang` (wczesniej zawsze PL).

### Changed

- Paczka `@legal-link/mcp-eu-sparql`, repozytorium `github.com/pwasniowski/mcp-eu-sparql`
  (package.json, server.json, glama.json, Dockerfile buduje z GitHuba). README: instalacja
  `npx -y github:pwasniowski/mcp-eu-sparql` + konfiguracja Claude Desktop.
- `release.yml`: tylko reczne uruchomienie (workflow_dispatch); brak sekretu `NPM_TOKEN` =
  publikacja npm pominieta z komunikatem, nie blad; rejestr MCP tylko na zadanie.
- Zaleznosci: `npm audit fix` (hono/@hono/node-server, body-parser, cross-spawn, fast-uri) -> 0.

### Added

- Testy offline: deduplikacja/sprostowania/fallback tytulow/bif:contains/sygnatury
  (`test/offline.mjs`), dopasowanie GDPRhub (`test/gdprhub.mjs`, w `npm test`); smoke LIVE
  rozszerzony o zakres dat, "Mahagében", "C-80/11" i tytul DEU.

## [1.2.1] - 2026-10-13

Aktualizacja zaleznosci (bezpieczenstwo) i bramki przed publikacja. Bez zmian w kodzie serwera i w
kontrakcie narzedzi (descriptor lock bez zmian; zywy smoke 5/5 narzedzi na EUR-Lex i GDPRhub).

### Security

- `npm audit`: 9 doradztw (1 krytyczne, 4 wysokie, 2 srednie, 2 niskie) -> 0. Zadna paczka nie doszla
  ani nie zniknela (porownanie zbiorow z lockfile'a); runtime: `@modelcontextprotocol/sdk` 1.29.0 ->
  1.32.1 (i jego zaleznosci HTTP: hono, `@hono/node-server` 1.x -> 2.x zgodnie z deklaracja SDK,
  proxy-addr, qs, ip-address, body-parser, fast-uri); dev: esbuild 0.28.0 -> 0.28.2.
- Ekspozycja przed poprawka (zderzone z kodem): serwer uzywa wylacznie `StdioServerTransport` -
  zaleznosci transportow HTTP SDK nie sa ladowane; doradztwo SDK dotyczy KLIENTA OAuth; esbuild to
  narzedzie deweloperskie (dev server). Realna ekspozycja bliska zera - aktualizacja, bo tania.
- `release.yml`: krok czekajacy na widocznosc wersji na npm przed rejestracja w MCP Registry
  (wyscig zmierzony przy mcp-krs 1.1.2).

### Added

- `release.yml`: krok "Run gates before publishing" (`npm test` = drift + offline, descriptor lock, bramka paczki) - do tej pory wydanie szlo `npm ci -> build -> publish` bez zadnego testu.
- `ci.yml`: `npm test` (drift + offline nie byly uruchamiane w CI) i bramka paczki.
- Bramka paczki `npm run test:package` (`npm pack --dry-run --json`; wymagane pliki wyprowadzone z `bin`/`main` + przechodnich `require`/`import` w `dist/`, pusta lista = BLOKADA; wzorzec soba-labs/krs-mcp #7) + kontrola pozytywna `npm run test:package-gate`. Mutant (usuniety `dist/queries.js`) -> BLOKADA, exit 1.

## [1.2.0] — 2026-07-08

Widen-round: pelne orzecznictwo CJEU przez istniejacy klient Cellar SPARQL + GDPRhub (decyzje krajowych DPA). **Backward-compatible**.

### Added

- `search_cjeu_by_ecli(ecli, lang?)` — lookup orzeczenia CJEU po ECLI (np. `ECLI:EU:C:2020:559` = Schrems II → CELEX `62018CJ0311`). ECLI w Cellar to literal `xsd:string` — matchowanie przez `STR()`.
- `search_cjeu`: nowe parametry `query` (keyword w tytule, case-insensitive — tytul CJEU zawiera strony, sygnature i slowa kluczowe) i `document_type` (JUDG / ORDER / OPIN_AG). Domyslnie obejmuje wszystkie trzy typy — w tym **opinie rzecznikow generalnych (OPIN_AG, 14 480 works), wczesniej niedostepne**.
- `search_gdprhub(query, limit?)` — pelnotekstowe wyszukiwanie w GDPRhub (gdprhub.eu, MediaWiki API, projekt noyb): decyzje krajowych DPA z calej UE + komentarze do artykulow RODO. Licencja tresci **CC BY-NC-SA 4.0** — flagowana w polu `license` kazdej citation i w INSTRUCTIONS.
- Pole `ecli` w `structuredContent.citations` (case-law) — takze w `search_by_celex`.
- Walidacja dat w `search_cjeu` (`invalid_date` zamiast cichego bledu SPARQL).
- Testy: `npm run test:offline` (fixtures z prawdziwych odpowiedzi live 2026-07-08, zero sieci) + `npm run smoke` (live, wszystkie 5 tooli). Query buildery i parsery wydzielone do `src/queries.ts` / `src/format.ts` (importowalne w testach).

### Fixed

- **Cichy no-op ORDER**: `search_cjeu` filtrowalo postanowienia po URI `.../ORDER_CJ`, ktory w Cellar ma **0 works** — poprawny URI to `.../ORDER` (8 362 works, zweryfikowane SPARQL COUNT 2026-07-08). Przed 1.2.0 `search_cjeu` zwracalo wylacznie wyroki.
- Wersja serwera w konstruktorze `Server` zsynchronizowana z package.json.

### Corpus totals (SPARQL COUNT, sektor-6 CELEX, 2026-07-08)

JUDG 34 261 / ORDER 8 362 / OPIN_AG 14 480 = **57 103 orzeczen i opinii CJEU**; 67 654 works z ECLI.

## [1.1.0] — 2026-05-25

Retrofit do kanonu MCP MateMatic (pattern z dograh-hq/dograh v1.31.0, BSD-2). **Backward-compatible**.

### Added

- `instructions` w konstruktorze Server (procedural orchestration: kolejnosc wywolan, CELEX kluczowy, wielojezycznosc 24 PL/ENG/FRA/DEU, stateless bez cache, iteracja po bledach).
- `ToolAnnotations` per tool (`readOnlyHint`, `openWorldHint=true` bo SPARQL endpoint live).
- Strukturalne `ErrorCode`: `missing_arg`, `invalid_date`, `upstream_error`, `empty_result`. Format `[code] tekst` + `structuredContent.error_code`.
- Walidacja formatu YYYY-MM-DD i kolejnosci dat (`invalid_date`) przed wyslaniem SPARQL.
- Drift test (`npm run drift`).

## [1.0.0] — 2026-05-20

Initial public release.

EU legislation + CJEU case law via Publications Office SPARQL (EUR-Lex / Cellar). 3 tools: search_by_celex / search_by_date_range / search_cjeu.

### Highlights

- Node 18+ stdio MCP server, single `dist/index.js` entry.
- LIVE smoke-tested on real data.
- `structuredContent.citations` consumed by [Patron](https://github.com/matematicsolutions/patron)
  and any other MCP-aware legal agent.
- MIT license, 500 ms request throttle, zero secrets required.

[1.0.0]: https://github.com/matematicsolutions/mcp-eu-sparql/releases/tag/v1.0.0
