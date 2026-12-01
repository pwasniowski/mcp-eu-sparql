#!/usr/bin/env node
// Offline testy dopasowania GDPRhub (tytuly / kategorie) - zero sieci.
// Kontekst: indeks pelnotekstowy gdprhub.eu jest pusty (2026-12: "Schrems" -> 0),
// wiec search_gdprhub opiera sie na dopasowaniu tytulow stron i kategoriach.
import assert from "node:assert/strict";
import {
    articleCategoryPrefix,
    authorityCandidates,
    matchTitles,
    normalize,
    queryTokens,
} from "../dist/gdprhub.js";

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

const TITLES = [
    "CJEU - C-362/14 - Schrems I",
    "CJEU - C-311/18 - Facebook Ireland and Schrems",
    "CJEU - C-446/21 - Schrems (Communication of data to the general public)",
    "UODO (Poland) - DKN.5131.27.2023",
    "Article 33 GDPR",
    "CE - 433555",
    "Datatilsynet (Norway) - 20/02136",
];

test("normalize: diakrytyki i wielkosc liter", () => {
    assert.equal(normalize("Łódź Ärzte"), "lodz arzte");
});

test("queryTokens: stopwords odpadaja", () => {
    assert.deepEqual(queryTokens("the Schrems case"), ["schrems"]);
});

test("matchTitles: 'Schrems' -> wszystkie 3 sprawy Schrems, krotszy tytul wyzej", () => {
    const r = matchTitles(TITLES, "Schrems", 10);
    assert.equal(r.length, 3);
    assert.equal(r[0].title, "CJEU - C-362/14 - Schrems I");
    assert.ok(r.every((x) => !x.partial));
});

test("matchTitles: sygnatura C-311/18", () => {
    const r = matchTitles(TITLES, "C-311/18", 10);
    assert.equal(r[0].title, "CJEU - C-311/18 - Facebook Ireland and Schrems");
});

test("matchTitles: liczba jako cale slowo ('33' nie trafia w '433555')", () => {
    const r = matchTitles(TITLES, "Article 33 notification", 10);
    assert.ok(!r.some((x) => x.title === "CE - 433555"));
    assert.ok(r.every((x) => x.partial));
});

test("articleCategoryPrefix: Article/art./artykul", () => {
    assert.equal(articleCategoryPrefix("Article 33 notification"), "Article 33");
    assert.equal(articleCategoryPrefix("art. 6 RODO"), "Article 6");
    assert.equal(articleCategoryPrefix("artykuł 17"), "Article 17");
    assert.equal(articleCategoryPrefix("Schrems"), null);
});

test("authorityCandidates: skroty organow", () => {
    assert.deepEqual(authorityCandidates("UODO fine CCTV"), ["UODO", "CCTV"]);
    assert.deepEqual(authorityCandidates("GDPR Article 5"), []);
});

console.log(`\nOK gdprhub - ${passed} testow przeszlo.`);
