/**
 * @fileoverview Pure CBR parsers (HTML/XML → objects). No req/res, no DOM.
 */

const METAL_CODES: Record<string, string> = { "1": "Au", "2": "Ag", "3": "Pt", "4": "Pd" };

// --- Pure parsers (string → object, no req/res; AGENTS.md §6.2) ---

export function parseCbrKeyRateHtml(html: string): number | null {
  const match = html.match(/<td>\d{2},\d{2}<\/td>/);
  if (!match) return null;
  return parseFloat(match[0].replace(/[^\d.,]/g, "").replace(",", "."));
}

export function parseCbrXml(xml: string, dateStr: string): { date: string; rates: Record<string, number> } {
  const charCodeRe = /<CharCode>(\w+)<\/CharCode>/g;
  const valueRe = /<Value>([\d,]+)<\/Value>/g;
  const nominalRe = /<Nominal>(\d+)<\/Nominal>/g;

  const charCodes: string[] = [];
  const values: string[] = [];
  const nominals: number[] = [];
  let m: RegExpExecArray | null;

  while ((m = charCodeRe.exec(xml)) !== null && m[1] !== undefined) charCodes.push(m[1]);
  while ((m = valueRe.exec(xml)) !== null && m[1] !== undefined) values.push(m[1]);
  while ((m = nominalRe.exec(xml)) !== null && m[1] !== undefined) nominals.push(parseInt(m[1], 10));

  const rates: Record<string, number> = {};
  for (let i = 0; i < charCodes.length; i++) {
    const charCode = charCodes[i];
    const valueStr = values[i];
    const nominal = nominals[i];
    if (charCode === undefined || valueStr === undefined) continue;
    const value = parseFloat(valueStr.replace(",", ".")) / (nominal ?? 1);
    rates[charCode] = value;
  }

  return { date: dateStr, rates };
}

export function parseCbrMetallXml(xml: string): { date: string | null; metals: Record<string, number> } {
  const regex =
    /<Record Date="([^"]+)"\s+Code="(\d+)">\s*<Buy>([\d,]+)<\/Buy>\s*<Sell>([\d,]+)<\/Sell>/g;
  const metals: Record<string, number> = {};
  let match: RegExpExecArray | null;
  let date: string | null = null;

  while ((match = regex.exec(xml)) !== null) {
    const codeKey = match[2];
    const buyVal = match[3];
    const dateVal = match[1];
    if (codeKey === undefined || buyVal === undefined || dateVal === undefined) continue;
    const code = METAL_CODES[codeKey];
    if (!code) continue;
    const buyPrice = parseFloat(buyVal.replace(",", "."));
    if (date === null) date = dateVal;
    metals[code] = buyPrice;
  }

  return { date, metals };
}

