import * as fs from "node:fs";
import * as path from "node:path";
import { buildContractDoc, contractFileName, type RhContractView } from "./src/lib/rh-contracts.ts";
import { renderLegalPdf } from "./src/lib/rh-legal.ts";
import type { Employee, Firm } from "./src/data/types.ts";

const OUT = "C:/Users/Hp/Desktop/Belkora-Contrats-Travail-Determine-2026-11-21";
fs.mkdirSync(OUT, { recursive: true });

const firmYoussef: Firm = {
  id: "firm_pep", name: "Pépinière Belkora", legal_form: "Personne physique",
  regime: "SMAG", city: "Marrakech", address: "Douar Tnine, Ourika",
  signatory_name: "Ahmed BELKORA", signatory_role: "Gérant",
  ice: "003100000000042", if_fiscal: "22004510", rc: "12874", rc_city: "Marrakech",
  cnss_affiliation: "1209876", patente: "45611230",
  phone: "+212 5 24 11 11 11", email: "contact@pepinierebelkora.com",
  brand_color: "#2E7D5B", odoo_company_id: 1,
} as Firm;

const firmMbd: Firm = {
  id: "firm_miya", name: "Miya Belkora Design SARL AU", legal_form: "SARL AU",
  share_capital: 100000, regime: "SMIG", city: "Aïn Aouda (Témara)", address: "Douar Chragua, El Menzeh, Aïn Aouda, Témara",
  signatory_name: "Miya BELKORA", signatory_role: "Gérante",
  ice: "002811161000086", if_fiscal: "50276102", rc: "133051", rc_city: "Témara",
  cnss_affiliation: "2615838", patente: "45720012",
  phone: "+212 5 24 00 00 00", email: "contact@miyabelkoradesign.ma",
  logo_path: "/logo-miya.png", odoo_company_id: 2,
} as Firm; // IDs REELS confirmes par l'app deployee (volet Documents, capture 21/11/2026) + liste CNSS 06/08/2026

function emp(firmId: string, i: number, first: string, last: string): Employee {
  return {
    id: `emp-${firmId}-${i}`, firm_id: firmId, matricule: String(i).padStart(3, "0"),
    first_name: first, last_name: last, hire_date: "2026-11-21",
    contract_type: "CDD", position: "Ouvrier de chantier en aménagement paysager",
    base_hourly_rate: 17.92, monthly_hours: 191, dependents: 0,
  } as Employee;
}

type Row = { firm: Firm; first: string; last: string; project: "gotion" | "nador"; prior: boolean; cin?: string; age?: number; birth_date?: string; birth_place?: string; cnss?: string };
const rows: Row[] = [
  { firm: firmYoussef, first: "Brahim", last: "Sahim", project: "nador", prior: true },
  { firm: firmYoussef, first: "Brahim", last: "Gunei", project: "nador", prior: true, age: undefined }, // sheet: "brahim gni", ancien, sans CIN
  { firm: firmYoussef, first: "Rachid", last: "Echelh", project: "nador", prior: true },
  { firm: firmYoussef, first: "Brahim", last: "Swafa", project: "nador", prior: true }, // sheet: "Brahim Swafa", ancien, sans CIN
  { firm: firmYoussef, first: "Aziz", last: "Chlima", project: "nador", prior: true, cin: "XA90590", cnss: "123726071", birth_date: "1990-12-03", age: undefined }, // app deployee, volet Salaries (fait foi, confirme 21/11/2026) : ne le 03/12/1990, CIN XA90590, CNSS 123726071
  { firm: firmYoussef, first: "Karim", last: "Fitah", project: "nador", prior: true, cin: "G711672", age: 28, cnss: "912643942" }, // sheet: "Karim fayth", 22.3 j, SIDI TAIBI + liste CNSS 06/08/2026 ("Karim FAYTEH", meme CIN G711672, N° affilie 912643942)
  { firm: firmYoussef, first: "Jilali", last: "Kharem", project: "nador", prior: true, cin: "AB67153", birth_place: "Sidi Bouknadel (Sale)" }, // CNI Drive "jilali kharim.jpg" : KHAREM Jilali, ne en 1967 (jour/mois illisibles) ; "jilali swafa" G358377 du sheet = autre personne
  { firm: firmYoussef, first: "Othman", last: "Kour", project: "nador", prior: true, cin: "G676848", age: 24, birth_date: "2002-03-11", birth_place: "Sidi Taibi (Kenitra)" }, // CNI Drive "othman kour.jpg" : KOUR Otmane, ne le 11.03.2002 ; le sheet indique G677848 : la photo CNI fait foi
  { firm: firmYoussef, first: "Mohamed", last: "Elabdi", project: "nador", prior: true, cin: "AB344966", age: 45 }, // sheet: "Mohamed el abdi", 10 j, SIDI TAIBI
  { firm: firmYoussef, first: "[Prenom]", last: "Femme-volontaire-Youssef", project: "nador", prior: false },
  { firm: firmMbd, first: "Bouchaib", last: "[NOM]", project: "gotion", prior: false },
  { firm: firmMbd, first: "Badr", last: "Faris", project: "gotion", prior: false },
  { firm: firmMbd, first: "Mohamed", last: "Stiti", project: "gotion", prior: false },
  { firm: firmMbd, first: "Mohamed", last: "Ennassiri", project: "gotion", prior: false },
  { firm: firmMbd, first: "Hassan", last: "Naija", project: "gotion", prior: false },
];

let n = 0;
for (const [i, r] of rows.entries()) {
  const e = emp(r.firm.id, i + 1, r.first, r.last);
  if (r.cin) e.cin = r.cin;
  if (r.cnss) e.cnss_number = r.cnss;
  if (r.birth_date) e.birth_date = r.birth_date;
  if (r.birth_place) e.birth_place = r.birth_place;
  if (r.birth_date || r.birth_place) e.nationality = "Marocaine";
  const view: RhContractView = {
    firm: r.firm, employee: e, model: "travail-determine",
    civility: r.last.startsWith("Femme") ? "Mme" : "M.",
    projectKey: r.project, priorEmployee: r.prior, housing: false, dailyBasket: "27",
    jobTitle: "Ouvrier de chantier en aménagement paysager",
    startDate: "2026-11-21", issueDate: "2026-11-21",
    birthPlace: r.birth_place, nationality: (r.birth_date || r.birth_place) ? "Marocaine" : undefined,
    signatoryName: r.firm.signatory_name, signatoryRole: r.firm.signatory_role,
  };
  const doc = buildContractDoc(view);
  const pdf: any = await renderLegalPdf(r.firm, doc);
  const fname = contractFileName(view);
  const buf = Buffer.from(pdf.output("arraybuffer") as ArrayBuffer);
  fs.writeFileSync(path.join(OUT, fname), buf);
  n++;
  console.log("OK", fname, buf.length, "octets");
}
console.log(`TOTAL ${n} contrats exportés par le moteur de l'app vers ${OUT}`);
