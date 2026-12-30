const test = require("node:test");
const assert = require("node:assert/strict");
const QU = require("../core.js");

const LAT = 45.4642, LON = 9.19;
const m = (nord, est = 0) => ({ lat: LAT + nord / 111320, lon: LON + est / (111320 * Math.cos(LAT * Math.PI / 180)) });
let id = 0;
const punto = (nord, est, tags) => ({ type: "node", id: ++id, ...m(nord, est), tags });
const edificio = (nord, est, lato, tags) => {
  const a = m(nord - lato / 2, est - lato / 2), b = m(nord + lato / 2, est + lato / 2);
  return { type: "way", id: ++id, bounds: { minlat: a.lat, minlon: a.lon, maxlat: b.lat, maxlon: b.lon }, tags };
};
const det = (v) => Object.fromEntries(QU.dettagli(v));
const cerca = (...elements) => QU.analizza({ elements }, LAT, LON, 1000);

test("trova amenity=atm e atm=yes, ignora il resto", () => {
  const r = cerca(punto(0, 0, { amenity: "atm" }), punto(200, 0, { amenity: "bank", atm: "yes", name: "BPER" }),
    punto(400, 0, { shop: "supermarket", atm: "yes", name: "Super" }), punto(600, 0, { amenity: "post_office", atm: "yes" }),
    punto(800, 0, { amenity: "bank", atm: "no", name: "X" }), punto(850, 0, { amenity: "atm", access: "private" }));
  assert.deepEqual(r.map((v) => v.tipo), ["sportello", "banca", "negozio", "posta"]);
});

test("sportello + banca con nomi scritti diversamente: una voce, completata", () => {
  const r = cerca(punto(30, 0, { amenity: "atm", operator: "Intesa Sanpaolo S.p.A.", cash_in: "yes" }),
    edificio(0, 0, 40, { amenity: "bank", atm: "yes", name: "Banca Intesa", opening_hours: "Mo-Fr 08:30-13:30", wheelchair: "yes" }));
  assert.equal(r.length, 1);
  assert.deepEqual(det(r[0]), { Banca: "Intesa Sanpaolo S.p.A.", Orari: "lun-ven 08:30-13:30 (orari della sede)",
    "Versamento contanti": "sì", "Sedia a rotelle": "sì (accesso della sede)" });
});

test("banche diverse vicine non si uniscono", () => {
  assert.equal(cerca(punto(0, 0, { amenity: "atm", operator: "UniCredit" }), punto(3, 0, { amenity: "atm", operator: "BPER Banca" }),
    punto(6, 0, { amenity: "bank", atm: "yes", name: "BNL" })).length, 3);
});

test("la stessa banca a 200 m resta separata", () => {
  assert.equal(cerca(punto(0, 0, { amenity: "atm", operator: "BNL" }), punto(200, 0, { amenity: "bank", atm: "yes", name: "BNL" })).length, 2);
});

test("due sportelli affiancati: una voce con il numero", () => {
  const r = cerca(punto(0, 0, { amenity: "atm", brand: "UniCredit" }), punto(2, 0, { amenity: "atm", operator: "Unicredit Banca" }));
  assert.equal(r.length, 1);
  assert.equal(r[0].quanti, 2);
});

test("sportello senza banca: va alla banca, non al negozio accanto", () => {
  const r = cerca(punto(0, 0, { amenity: "atm" }), punto(5, 0, { shop: "supermarket", atm: "yes", name: "Super" }),
    punto(12, 0, { amenity: "bank", atm: "yes", name: "BPER" }));
  assert.equal(r.length, 2);
  assert.ok(r.some((v) => v.tipo === "sportello" && v.banca === "BPER"));
});

test("Postamat e ufficio postale; punto ed edificio della stessa banca", () => {
  assert.equal(cerca(punto(0, 0, { amenity: "atm", name: "Postamat" }), punto(15, 0, { amenity: "post_office", atm: "yes" })).length, 1);
  assert.equal(cerca(punto(0, 0, { amenity: "bank", atm: "yes", name: "BNL" }), edificio(0, 0, 30, { amenity: "bank", atm: "yes", name: "BNL" })).length, 1);
});

test("dati mancanti: «non indicato»; il nome del negozio non è la banca", () => {
  const n = QU.NON_INDICATO, [r] = cerca(punto(0, 0, { shop: "supermarket", atm: "yes", name: "Super", operator: "Super srl" }));
  assert.deepEqual(QU.dettagli(r).map((d) => d[1]), [n, n, n, n]);
  assert.equal(QU.titolo(r), "Super");
});

test("ordine per distanza, raggio e orari in italiano", () => {
  const r = cerca(punto(900, 0, { amenity: "atm", name: "A" }), punto(100, 0, { amenity: "atm", name: "B" }), punto(1050, 0, { amenity: "atm", name: "C" }));
  assert.deepEqual(r.map((v) => v.banca), ["B", "A"]);
  assert.equal(QU.testoOrari("24/7"), "sempre, 24 ore su 24");
  assert.equal(QU.testoOrari("Mo-Fr 08:20-13:35; Sa,Su off"), "lun-ven 08:20-13:35; sab, dom chiuso");
});

test("bagni: i pubblici da soli, quelli nei locali tra i bar; privati no", () => {
  const r = cerca(punto(0, 0, { amenity: "toilets", fee: "yes", charge: "1 EUR", changing_table: "yes", wheelchair: "yes" }),
    punto(200, 0, { amenity: "cafe", toilets: "yes" }), punto(300, 0, { amenity: "toilets", access: "private" }),
    punto(400, 0, { amenity: "townhall", toilets: "yes", "toilets:access": "yes", name: "Municipio" }));
  assert.deepEqual(r.map(QU.sottotitolo), ["Bagno pubblico", "Bar", "Municipio"]);
  assert.deepEqual(r.map((v) => [v.categoria, det(v).Bagno]), [["bagno", undefined], ["bar", "sì, accesso non indicato"], ["bar", "sì, aperto a tutti"]]);
  assert.deepEqual(det(r[0]), { Costo: "a pagamento (1 EUR)", Orari: "non indicato", "Sedia a rotelle": "sì", Fasciatoio: "sì" });
});

test("bagni uomini/donne e bagno in stazione: una voce sola; la stazione resta anche bancomat", () => {
  const r = cerca(punto(0, 0, { amenity: "toilets", male: "yes" }), punto(6, 0, { amenity: "toilets", female: "yes" }),
    edificio(30, 0, 100, { railway: "station", name: "Stazione", toilets: "yes", atm: "yes" }));
  assert.deepEqual(r.map((v) => v.categoria).sort(), ["bagno", "bancomat"]);
});

test("fontanelle: solo acqua potabile, doppioni entro 5 m, categorie diverse mai unite", () => {
  const r = cerca(punto(0, 0, { amenity: "drinking_water", bottle: "yes" }), punto(2, 0, { man_made: "water_tap", drinking_water: "yes" }),
    punto(1, 0, { amenity: "atm" }), punto(100, 0, { amenity: "fountain" }), punto(200, 0, { amenity: "drinking_water", drinking_water: "no" }),
    punto(300, 0, { natural: "spring", drinking_water: "yes", name: "Fonte" }));
  assert.deepEqual(r.map((v) => v.categoria), ["acqua", "bancomat", "acqua"]);
  assert.equal(det(r[0])["Adatta a riempire bottiglie"], "sì");
  assert.equal(QU.sottotitolo(r[2]), "Sorgente con acqua potabile");
});

test("banche e poste senza indicazione: bancomat probabile, ma non se atm=no o se ce n'è già uno confermato", () => {
  const r = cerca(punto(0, 0, { amenity: "bank", name: "BNL" }), punto(200, 0, { amenity: "post_office" }),
    punto(400, 0, { amenity: "bank", name: "BPER", atm: "no" }), punto(500, 0, { amenity: "bank", name: "Banca d'Italia" }),
    punto(600, 0, { amenity: "bank", name: "UniCredit" }), punto(610, 0, { amenity: "atm", operator: "Unicredit" }),
    punto(800, 0, { amenity: "bank", name: "Banco BPM" }), punto(805, 0, { amenity: "bank", name: "BPM", atm: "yes" }));
  assert.deepEqual(r.map((v) => [v.banca, !!v.probabile]), [["BNL", true], ["Poste Italiane", true], ["Unicredit", false], ["BPM", false]]);
  assert.equal(QU.sottotitolo(r[0]), "Banca · bancomat probabile, non confermato");
});

test("bar: confinanti separati, punto ed edificio uniti, il bagno per clienti diventa un dato del bar", () => {
  const bar = (n, name, altro) => punto(n, 0, { amenity: "bar", name, ...altro });
  const r = cerca(bar(0, "Bar Uno", { toilets: "yes", "toilets:access": "customers" }), bar(8, "Bar Due"), punto(20, 0, { amenity: "toilets" }),
    bar(100, "Privato", { access: "private" }), bar(200, "Bar Tre", { toilets: "yes", "toilets:access": "key" }),
    bar(300, "Caffè Quattro", { opening_hours: "24/7" }), edificio(296, 0, 8, { amenity: "cafe", name: "Quattro", toilets: "yes" }),
    punto(306, 0, { amenity: "toilets", access: "customers", fee: "no" }), punto(500, 0, { amenity: "toilets", access: "customers" }),
    bar(600, "Bar Cinque", { toilets: "no" }));
  assert.deepEqual(r.map((v) => [QU.titolo(v), det(v).Bagno]), [["Bar Uno", "sì, solo clienti"], ["Bar Due", "non indicato"],
    ["Bagno pubblico", undefined], ["Bar Tre", "sì, si chiede la chiave"], ["Caffè Quattro", "sì, solo clienti, gratuito"],
    ["Bagno per i clienti", "sì, solo clienti"], ["Bar Cinque", "no"]]);
  assert.equal(det(r[4]).Orari, "sempre, 24 ore su 24");
});
