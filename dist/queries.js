"use strict";
// SPARQL query builders - Publications Office Cellar (ontologia CDM).
// Czyste funkcje (bez I/O) - testowane offline w test/offline.mjs.
Object.defineProperty(exports, "__esModule", { value: true });
exports.CORRIGENDUM_URI = exports.TYPE_FAMILIES = exports.CJEU_TYPES = exports.RESOURCE_TYPES = exports.PREFIXES = void 0;
exports.typeFamilyUris = typeFamilyUris;
exports.titleOptionals = titleOptionals;
exports.rawRowLimit = rawRowLimit;
exports.sparqlEscape = sparqlEscape;
exports.searchByCelexQuery = searchByCelexQuery;
exports.searchByDateRangeQuery = searchByDateRangeQuery;
exports.freeTextExpression = freeTextExpression;
exports.searchCjeuQuery = searchCjeuQuery;
exports.searchCjeuByEcliQuery = searchCjeuByEcliQuery;
exports.anyLanguageTitlesQuery = anyLanguageTitlesQuery;
exports.caseNumberCelexCandidates = caseNumberCelexCandidates;
exports.searchByCelexListQuery = searchByCelexListQuery;
exports.PREFIXES = `
PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
PREFIX dc:  <http://purl.org/dc/elements/1.1/>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
`;
// Mapowanie typu aktu (skrot uzytkownika) -> URI Resource-Type.
// UWAGA feature-002: postanowienia CJEU maja w Cellar typ .../ORDER (8 362 works),
// NIE .../ORDER_CJ (0 works) - stary URI byl cichym no-opem (zero wynikow, zero bledu).
exports.RESOURCE_TYPES = {
    REG: "http://publications.europa.eu/resource/authority/resource-type/REG",
    DIR: "http://publications.europa.eu/resource/authority/resource-type/DIR",
    DEC: "http://publications.europa.eu/resource/authority/resource-type/DEC",
    RECO: "http://publications.europa.eu/resource/authority/resource-type/RECO",
    OPIN: "http://publications.europa.eu/resource/authority/resource-type/OPIN",
    JUDG: "http://publications.europa.eu/resource/authority/resource-type/JUDG",
    ORDER: "http://publications.europa.eu/resource/authority/resource-type/ORDER",
    OPIN_AG: "http://publications.europa.eu/resource/authority/resource-type/OPIN_AG",
};
// Typy case-law CJEU dostepne w search_cjeu (wyrok / postanowienie / opinia AG).
exports.CJEU_TYPES = ["JUDG", "ORDER", "OPIN_AG"];
const RT = "http://publications.europa.eu/resource/authority/resource-type/";
// Rodziny typow dla search_by_date_range. Cellar rozroznia akty wykonawcze i
// delegowane osobnymi typami (REG_IMPL, REG_DEL, ...), wiec filtr "REG" na samym
// .../REG gubil rozporzadzenia wykonawcze/delegowane - a lapal sprostowania, ktore
// Cellar oznacza JEDNOCZESNIE jako REG i CORRIGENDUM (zrodlo duplikatow).
exports.TYPE_FAMILIES = {
    REG: ["REG", "REG_IMPL", "REG_DEL"],
    DIR: ["DIR", "DIR_IMPL", "DIR_DEL"],
    DEC: ["DEC", "DEC_IMPL", "DEC_DEL"],
    RECO: ["RECO"],
    OPIN: ["OPIN"],
};
function typeFamilyUris(short) {
    const fam = exports.TYPE_FAMILIES[short];
    return fam ? fam.map((t) => RT + t) : null;
}
exports.CORRIGENDUM_URI = RT + "CORRIGENDUM";
// Tytul w jezyku `lang` + (gdy lang != ENG) angielski jako fallback (?titleEn).
// Polskie (i inne) tytuly bywaja nieobecne w Cellar - wtedy wynik byl bez tytulu.
function titleOptionals(lang) {
    const safeLang = sparqlEscape(lang);
    const main = `OPTIONAL {
    ?expr cdm:expression_belongs_to_work ?work ;
          cdm:expression_uses_language ?lang ;
          cdm:expression_title ?title .
    ?lang dc:identifier "${safeLang}" .
  }`;
    if (lang === "ENG")
        return main;
    return `${main}
  OPTIONAL {
    ?exprEn cdm:expression_belongs_to_work ?work ;
            cdm:expression_uses_language ?langEn ;
            cdm:expression_title ?titleEn .
    ?langEn dc:identifier "ENG" .
  }`;
}
// Cellar zwraca jeden wiersz na kombinacje (typ x tytul x ...), a jeden CELEX
// bywa przypiety do kilku works - dedup robimy po stronie JS (format.ts
// dedupeRows), wiec SPARQL pobiera zapas wierszy.
function rawRowLimit(limit) {
    return Math.min(250, Math.max(limit * 5, 20));
}
function sparqlEscape(value) {
    // Eskapuj cudzyslowy w SPARQL - tylko " i \ wymagaja escape'u.
    return value.replace(/["\\]/g, "\\$&");
}
function searchByCelexQuery(celex, lang) {
    const safeCelex = sparqlEscape(celex);
    // CELEX w Cellar to literal xsd:string. Typowany literal w VALUES trafia w
    // indeks (~0,7 s); FILTER(STR(?celex) = ...) skanowal (do ~50 s).
    return `${exports.PREFIXES}
SELECT DISTINCT ?work ?celex ?ecli ?date ?type ?title ?titleEn
WHERE {
  VALUES ?celex { "${safeCelex}"^^xsd:string }
  ?work cdm:resource_legal_id_celex ?celex .
  OPTIONAL { ?work cdm:case-law_ecli ?ecli }
  OPTIONAL { ?work cdm:work_date_document ?date }
  OPTIONAL { ?work cdm:work_has_resource-type ?type }
  ${titleOptionals(lang)}
}
LIMIT 50
`;
}
function searchByDateRangeQuery(dateFrom, dateTo, typeUris, lang, limit, includeCorrigenda = false) {
    const safeFrom = sparqlEscape(dateFrom);
    const safeTo = sparqlEscape(dateTo);
    const uris = typeUris === null ? [] : Array.isArray(typeUris) ? typeUris : [typeUris];
    const typeFilter = uris.length
        ? `?work cdm:work_has_resource-type ?ft .
  FILTER(?ft IN (${uris.map((u) => `<${u}>`).join(", ")}))`
        : "";
    // Sprostowania (CORRIGENDUM) maja w Cellar rowniez typ aktu, ktory prostuja
    // (np. REG) - bez tego filtra wracaly jako duplikaty "REG" + "CORRIGENDUM".
    const corrFilter = includeCorrigenda
        ? ""
        : `FILTER NOT EXISTS { ?work cdm:work_has_resource-type <${exports.CORRIGENDUM_URI}> }`;
    // CELEX wymagany: bez niego wynik nie jest cytowalny (projekty "…/…" itp.).
    return `${exports.PREFIXES}
SELECT DISTINCT ?work ?celex ?date ?type ?title ?titleEn
WHERE {
  ${typeFilter}
  ?work cdm:work_date_document ?date .
  FILTER (?date >= "${safeFrom}"^^xsd:date && ?date <= "${safeTo}"^^xsd:date)
  ?work cdm:resource_legal_id_celex ?celex .
  FILTER NOT EXISTS { ?work cdm:do_not_index "true"^^xsd:boolean }
  ${corrFilter}
  OPTIONAL { ?work cdm:work_has_resource-type ?type }
  ${titleOptionals(lang)}
}
ORDER BY DESC(?date) ?celex
LIMIT ${rawRowLimit(limit)}
`;
}
// Wyrazenie dla bif:contains (Virtuoso free-text): slowa >= 3 znaki (litery/
// cyfry) polaczone AND. Inne znaki (cudzyslowy, apostrofy) odpadaja, wiec
// wyrazenie jest bezpieczne w literale SPARQL '...'. null = brak sensownych
// slow -> zostaje sam skan CONTAINS.
function freeTextExpression(keyword) {
    const words = (keyword.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3);
    if (words.length === 0)
        return null;
    return [...new Set(words)].slice(0, 8).map((w) => `"${w}"`).join(" AND ");
}
function searchCjeuQuery(dateFrom, dateTo, documentType, keyword, lang, limit) {
    const safeLang = sparqlEscape(lang);
    const dateFilter = dateFrom && dateTo
        ? `FILTER (?date >= "${sparqlEscape(dateFrom)}"^^xsd:date && ?date <= "${sparqlEscape(dateTo)}"^^xsd:date)`
        : "";
    // Bez document_type: wszystkie 3 typy case-law (JUDG + ORDER + OPIN_AG).
    const typeUris = (documentType ? [documentType] : [...exports.CJEU_TYPES])
        .map((t) => `<${exports.RESOURCE_TYPES[t]}>`)
        .join(", ");
    // Keyword przeszukuje tytul ekspresji (tytul CJEU zawiera strony, sygnature
    // i slowa kluczowe wyroku) - tytul przestaje byc OPTIONAL.
    // Sam FILTER(CONTAINS(...)) to pelny skan tytulow: przy timeout=30 s Virtuoso
    // zwraca HTTP 206 z NIEPELNYM wynikiem ("anytime query"), wiec "Mahagében"
    // raz trafial, raz dawal 0. Indeks pelnotekstowy (bif:contains) zaweza
    // kandydatow w <1 s; CONTAINS zostaje jako dokladny (podciagowy) filtr.
    const ftExpr = keyword ? freeTextExpression(keyword) : null;
    const titleBlock = keyword
        ? `?expr cdm:expression_belongs_to_work ?work ;
        cdm:expression_uses_language ?lang ;
        cdm:expression_title ?title .
  ?lang dc:identifier "${safeLang}" .${ftExpr ? `\n  ?title bif:contains '${ftExpr}' .` : ""}
  FILTER(CONTAINS(LCASE(STR(?title)), "${sparqlEscape(keyword.toLowerCase())}"))`
        : titleOptionals(lang);
    return `${exports.PREFIXES}
SELECT DISTINCT ?work ?celex ?ecli ?date ?type ?title ?titleEn
WHERE {
  ?work cdm:work_has_resource-type ?type .
  FILTER(?type IN (${typeUris}))
  ?work cdm:work_date_document ?date .
  OPTIONAL { ?work cdm:resource_legal_id_celex ?celex }
  OPTIONAL { ?work cdm:case-law_ecli ?ecli }
  ${titleBlock}
  ${dateFilter}
  FILTER NOT EXISTS { ?work cdm:do_not_index "true"^^xsd:boolean }
}
ORDER BY DESC(?date)
LIMIT ${rawRowLimit(limit)}
`;
}
function searchCjeuByEcliQuery(ecli, lang) {
    // ECLI w Cellar to literal typu xsd:string - golym literalem "..." nie
    // zmatchuje (zweryfikowane live 2026-07-08). Typowany literal w VALUES
    // trafia w indeks; STR(?ecli) = "..." w FILTER dzialalo, ale skanowalo.
    const safeEcli = sparqlEscape(ecli);
    const typeUris = exports.CJEU_TYPES.map((t) => `<${exports.RESOURCE_TYPES[t]}>`).join(", ");
    return `${exports.PREFIXES}
SELECT DISTINCT ?work ?celex ?ecli ?date ?type ?title ?titleEn
WHERE {
  VALUES ?ecli { "${safeEcli}"^^xsd:string }
  ?work cdm:case-law_ecli ?ecli .
  ?work cdm:work_has_resource-type ?type .
  FILTER(?type IN (${typeUris}))
  OPTIONAL { ?work cdm:resource_legal_id_celex ?celex }
  OPTIONAL { ?work cdm:work_date_document ?date }
  ${titleOptionals(lang)}
}
LIMIT 50
`;
}
// Drugi przebieg: tytul w DOWOLNYM jezyku dla CELEX-ow, ktore nie maja tytulu
// ani w jezyku zadanym, ani po angielsku (typowe dla sprostowan publikowanych
// tylko w czesci wersji jezykowych).
function anyLanguageTitlesQuery(celexes) {
    const values = celexes.map((c) => `"${sparqlEscape(c)}"^^xsd:string`).join(" ");
    return `${exports.PREFIXES}
SELECT DISTINCT ?celex ?langId ?title
WHERE {
  VALUES ?celex { ${values} }
  ?work cdm:resource_legal_id_celex ?celex .
  ?expr cdm:expression_belongs_to_work ?work ;
        cdm:expression_uses_language ?l ;
        cdm:expression_title ?title .
  ?l dc:identifier ?langId .
}
LIMIT ${Math.min(2000, celexes.length * 30)}
`;
}
// Sygnatura sprawy ("C-80/11", "T-354/24", "C‑311/18" z twardym myslnikiem)
// -> kandydaci CELEX (wyrok / postanowienie / opinia AG). Tytuly w Cellar pisza
// sygnatury z U+2011, wiec CONTAINS("c-80/11") nie trafial nigdy, a skan konczyl
// sie timeoutem. Lookup po CELEX trafia w indeks.
function caseNumberCelexCandidates(query, documentType = null) {
    const m = query
        .trim()
        .match(/^(?:sprawa\s+|case\s+)?([CT])\s*[-\u2010\u2011\u2013]\s*(\d{1,4})\s*\/\s*(\d{2}|\d{4})$/i);
    if (!m)
        return null;
    const court = m[1].toUpperCase();
    const num = m[2].padStart(4, "0");
    let year = m[3];
    if (year.length === 2)
        year = (Number(year) > 50 ? "19" : "20") + year;
    const codes = court === "C"
        ? { JUDG: ["CJ"], ORDER: ["CO"], OPIN_AG: ["CC"] }
        : { JUDG: ["TJ"], ORDER: ["TO"], OPIN_AG: [] };
    const pick = documentType
        ? codes[documentType] ?? []
        : Object.values(codes).flat();
    return pick.map((c) => `6${year}${c}${num}`);
}
function searchByCelexListQuery(celexes, lang) {
    const values = celexes.map((c) => `"${sparqlEscape(c)}"^^xsd:string`).join(" ");
    return `${exports.PREFIXES}
SELECT DISTINCT ?work ?celex ?ecli ?date ?type ?title ?titleEn
WHERE {
  VALUES ?celex { ${values} }
  ?work cdm:resource_legal_id_celex ?celex .
  OPTIONAL { ?work cdm:case-law_ecli ?ecli }
  OPTIONAL { ?work cdm:work_date_document ?date }
  OPTIONAL { ?work cdm:work_has_resource-type ?type }
  ${titleOptionals(lang)}
}
ORDER BY DESC(?date)
LIMIT 200
`;
}
//# sourceMappingURL=queries.js.map