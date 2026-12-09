import XLSX from 'xlsx';
const wb = XLSX.readFile('C:/Users/Hp/Desktop/Fiches-Emargement-18-31-Oct-2026/Emargement-18-31-Oct-2026-par-entite.xlsx');
console.log('SHEETS:', JSON.stringify(wb.SheetNames));
for (const s of wb.SheetNames.slice(0, 10)) {
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[s], { header: 1 });
  console.log('=== ' + s + ' rows=' + rows.length);
  rows.slice(0, 12).forEach((r) => console.log(JSON.stringify(r)));
}
