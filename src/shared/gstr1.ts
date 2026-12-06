// India GSTR-1 structured return builder and GST Offline Tool JSON exporter.
// Shared by backend and frontend (no tjs:* imports, no Intl).
// Tables: 4A (B2B), 5A (B2CL > Rs 1,00,000 inter-state), 6A (Exports),
// 7 (B2CS), 8 (Nil/Exempt), 9B (CDNR/CDNUR), 12 (HSN/SAC summary).
import { EXPORT_PLACE, gstSplit } from './india';

/** Inter-state B2C large invoice threshold (Rs 1,00,000 = 10,000,000 paise, CBIC Notif. 12/2024). */
export const B2CL_THRESHOLD = 10_000_000;

export interface Gstr1LineInput {
  hsn: string | null;
  qtyMilli: number;
  ratePpm: number;
  taxable: number;
  tax: number;
  taxCode: string;
}

export interface Gstr1DocInput {
  docType: 'invoice' | 'credit';
  number: string;
  date: string;
  total: number;
  place: string | null;
  customerGstin: string | null;
  customerName: string;
  exportMode: 'lut' | 'igst' | null;
  origNumber?: string | null;
  origDate?: string | null;
  lines: Gstr1LineInput[];
}

export interface Gstr1Input {
  gstin: string;
  /** Filing period MMYYYY, e.g. '062026'. */
  fp: string;
  homeState: string | null;
  docs: Gstr1DocInput[];
}

const r2 = (paise: number) => Math.round(paise) / 100;
const dmy = (ymd: string) => `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}`;
const ratePct = (ppm: number) => Math.round(ppm / 100) / 100;

function splitTax(tax: number, intra: boolean) {
  if (!intra) return { iamt: tax, camt: 0, samt: 0 };
  const half = Math.round(tax / 2);
  return { iamt: 0, camt: half, samt: tax - half };
}

/** Table 8 supply types: inter- or intra-state, to a registered person or not. */
type NilSupply = 'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C';

/** Rated supplies only: exempt, outside GST and (outside exports) nil-rated lines go in Table 8, not here. */
function groupByRate(lines: Gstr1LineInput[], intra: boolean, isExport: boolean) {
  const map = new Map<number, { rt: number; txval: number; iamt: number; camt: number; samt: number }>();
  for (const l of lines) {
    if (l.taxCode === 'EXE' || l.taxCode === 'NTR' || (l.taxCode === 'ZER' && !isExport)) continue;
    const rt = l.taxCode === 'ZER' ? 0 : ratePct(l.ratePpm);
    const cur = map.get(rt) ?? { rt, txval: 0, iamt: 0, camt: 0, samt: 0 };
    const t = splitTax(l.tax, intra);
    cur.txval += l.taxable;
    cur.iamt += t.iamt;
    cur.camt += t.camt;
    cur.samt += t.samt;
    map.set(rt, cur);
  }
  return [...map.values()].sort((a, b) => a.rt - b.rt);
}

export interface Gstr1Result {
  gstin: string;
  fp: string;
  warnings: string[];
  summary: {
    b2bCount: number;
    b2clCount: number;
    b2csRows: number;
    nilRows: number;
    expCount: number;
    cdnrCount: number;
    cdnurCount: number;
    hsnRows: number;
    taxableTotal: number;
    taxTotal: number;
    nilTotal: number;
    exemptTotal: number;
  };
  /** GST Offline Tool-compatible JSON payload. */
  json: Record<string, unknown>;
}

/** Build structured GSTR-1 tables and GST Offline Tool JSON from sent invoices and credit notes. */
export function buildGstr1(input: Gstr1Input): Gstr1Result {
  const warnings: string[] = [];
  const gstin = (input.gstin || '').replace(/\s/g, '').toUpperCase();
  if (!gstin) warnings.push('Your own GSTIN is missing in Settings.');

  const b2bByCtin = new Map<string, any[]>();
  const b2clByPos = new Map<string, any[]>();
  const b2csMap = new Map<string, { pos: string; sply_ty: 'INTRA' | 'INTER'; rt: number; txval: number; iamt: number; camt: number; samt: number }>();
  const expByTyp = new Map<'WPAY' | 'WOPAY', any[]>();
  const cdnrByCtin = new Map<string, any[]>();
  const cdnur: any[] = [];
  const nilMap = new Map<NilSupply, { nil_amt: number; expt_amt: number }>();
  const hsnMap = new Map<string, { hsn_sc: string; rt: number; qty: number; val: number; txval: number; iamt: number; camt: number; samt: number }>();

  let nilTotal = 0;
  let exemptTotal = 0;
  let taxableTotal = 0;
  let taxTotal = 0;
  let b2bCount = 0;
  let b2clCount = 0;
  let expCount = 0;
  let cdnrCount = 0;

  for (const doc of input.docs) {
    const sign = doc.docType === 'credit' ? -1 : 1;
    const isExport = doc.place === EXPORT_PLACE;
    const pos = isExport ? '' : (doc.place || input.homeState || '');
    const intra = !isExport && gstSplit(pos, input.homeState) === 'intra';
    const ctin = (doc.customerGstin || '').replace(/\s/g, '').toUpperCase();

    const nilKey: NilSupply = `${intra ? 'INTRA' : 'INTR'}${ctin ? 'B2B' : 'B2C'}`;
    for (const l of doc.lines) {
      if (l.taxCode === 'NTR') continue;
      if (l.taxCode === 'EXE' || (l.taxCode === 'ZER' && !isExport)) {
        // Table 8: nil-rated and exempt supplies, by where they went and to whom.
        const n = nilMap.get(nilKey) ?? { nil_amt: 0, expt_amt: 0 };
        if (l.taxCode === 'EXE') {
          exemptTotal += sign * l.taxable;
          n.expt_amt += sign * l.taxable;
        } else {
          nilTotal += sign * l.taxable;
          n.nil_amt += sign * l.taxable;
          if (ctin) warnings.push(`${doc.number}: zero-rated to a GSTIN holder is reported as nil-rated. If it went to an SEZ, report it in Table 6B instead.`);
        }
        nilMap.set(nilKey, n);
      } else {
        taxableTotal += sign * l.taxable;
        taxTotal += sign * l.tax;
      }

      // Table 12 HSN/SAC summary
      const hsn = (l.hsn || '').trim();
      if (!hsn) warnings.push(`${doc.number}: line missing HSN/SAC code.`);
      const rt = l.taxCode === 'GST' ? ratePct(l.ratePpm) : 0;
      const hKey = `${hsn || 'MISSING'}|${rt}`;
      const h = hsnMap.get(hKey) ?? { hsn_sc: hsn || 'MISSING', rt, qty: 0, val: 0, txval: 0, iamt: 0, camt: 0, samt: 0 };
      const t = splitTax(l.tax, intra);
      h.qty += sign * (l.qtyMilli / 1000);
      h.val += sign * (l.taxable + l.tax);
      h.txval += sign * l.taxable;
      h.iamt += sign * t.iamt;
      h.camt += sign * t.camt;
      h.samt += sign * t.samt;
      hsnMap.set(hKey, h);
    }

    const rateItems = groupByRate(doc.lines, intra, isExport);
    if (!rateItems.length) continue;

    if (doc.docType === 'credit') {
      const itms = rateItems.map((it, idx) => ({
        num: (idx + 1) * 100 + Math.round(it.rt),
        itm_det: {
          rt: it.rt,
          txval: r2(it.txval),
          ...(intra ? { camt: r2(it.camt), samt: r2(it.samt) } : { iamt: r2(it.iamt) }),
        },
      }));
      if (ctin) {
        cdnrCount++;
        const list = cdnrByCtin.get(ctin) ?? [];
        list.push({
          ntty: 'C',
          nt_num: doc.number,
          nt_dt: dmy(doc.date),
          val: r2(doc.total),
          pos,
          rchrg: 'N',
          inv_typ: 'R',
          ...(doc.origNumber ? { inum: doc.origNumber } : {}),
          ...(doc.origDate ? { idt: dmy(doc.origDate) } : {}),
          itms,
        });
        cdnrByCtin.set(ctin, list);
      } else if (isExport || (!intra && doc.total > B2CL_THRESHOLD)) {
        cdnur.push({
          typ: isExport ? (doc.exportMode === 'igst' ? 'EXPWP' : 'EXPWOP') : 'B2CL',
          ntty: 'C',
          nt_num: doc.number,
          nt_dt: dmy(doc.date),
          val: r2(doc.total),
          ...(pos ? { pos } : {}),
          itms,
        });
      } else {
        // Small B2C credit notes net directly against B2CS (Table 7).
        for (const it of rateItems) {
          const key = `${pos}|${it.rt}`;
          const cur = b2csMap.get(key) ?? { pos, sply_ty: intra ? 'INTRA' : 'INTER', rt: it.rt, txval: 0, iamt: 0, camt: 0, samt: 0 };
          cur.txval -= it.txval;
          cur.iamt -= it.iamt;
          cur.camt -= it.camt;
          cur.samt -= it.samt;
          b2csMap.set(key, cur);
        }
      }
      continue;
    }

    // Invoices
    if (isExport) {
      expCount++;
      const expTyp = doc.exportMode === 'igst' ? 'WPAY' : 'WOPAY';
      const list = expByTyp.get(expTyp) ?? [];
      list.push({
        inum: doc.number,
        idt: dmy(doc.date),
        val: r2(doc.total),
        itms: rateItems.map((it) => ({
          txval: r2(it.txval),
          rt: expTyp === 'WPAY' ? it.rt : 0,
          iamt: expTyp === 'WPAY' ? r2(it.iamt) : 0,
        })),
      });
      expByTyp.set(expTyp, list);
    } else if (ctin) {
      b2bCount++;
      const list = b2bByCtin.get(ctin) ?? [];
      list.push({
        inum: doc.number,
        idt: dmy(doc.date),
        val: r2(doc.total),
        pos,
        rchrg: 'N',
        inv_typ: 'R',
        itms: rateItems.map((it, idx) => ({
          num: (idx + 1) * 100 + Math.round(it.rt),
          itm_det: {
            rt: it.rt,
            txval: r2(it.txval),
            ...(intra ? { camt: r2(it.camt), samt: r2(it.samt) } : { iamt: r2(it.iamt) }),
          },
        })),
      });
      b2bByCtin.set(ctin, list);
    } else if (!intra && doc.total > B2CL_THRESHOLD) {
      b2clCount++;
      const list = b2clByPos.get(pos) ?? [];
      list.push({
        inum: doc.number,
        idt: dmy(doc.date),
        val: r2(doc.total),
        itms: rateItems.map((it, idx) => ({
          num: (idx + 1) * 100 + Math.round(it.rt),
          itm_det: { rt: it.rt, txval: r2(it.txval), iamt: r2(it.iamt) },
        })),
      });
      b2clByPos.set(pos, list);
    } else {
      for (const it of rateItems) {
        const key = `${pos}|${it.rt}`;
        const cur = b2csMap.get(key) ?? { pos, sply_ty: intra ? 'INTRA' : 'INTER', rt: it.rt, txval: 0, iamt: 0, camt: 0, samt: 0 };
        cur.txval += it.txval;
        cur.iamt += it.iamt;
        cur.camt += it.camt;
        cur.samt += it.samt;
        b2csMap.set(key, cur);
      }
    }
  }

  const b2b = [...b2bByCtin.entries()].map(([ctin, inv]) => ({ ctin, inv }));
  const b2cl = [...b2clByPos.entries()].map(([pos, inv]) => ({ pos, inv }));
  const b2cs = [...b2csMap.values()].map((r) => ({
    sply_ty: r.sply_ty,
    pos: r.pos,
    typ: 'OE',
    rt: r.rt,
    txval: r2(r.txval),
    ...(r.sply_ty === 'INTRA' ? { camt: r2(r.camt), samt: r2(r.samt) } : { iamt: r2(r.iamt) }),
  }));
  const exp = [...expByTyp.entries()].map(([exp_typ, inv]) => ({ exp_typ, inv }));
  const cdnr = [...cdnrByCtin.entries()].map(([ctin, nt]) => ({ ctin, nt }));
  const nil = [...nilMap.entries()].map(([sply_ty, n]) => ({ sply_ty, nil_amt: r2(n.nil_amt), expt_amt: r2(n.expt_amt), ngsup_amt: 0 }));
  const hsnData = [...hsnMap.values()].map((h, i) => ({
    num: i + 1,
    hsn_sc: h.hsn_sc,
    uqc: 'OTH',
    qty: Math.round(h.qty * 100) / 100,
    rt: h.rt,
    val: r2(h.val),
    txval: r2(h.txval),
    iamt: r2(h.iamt),
    camt: r2(h.camt),
    samt: r2(h.samt),
  }));

  const json: Record<string, unknown> = {
    gstin,
    fp: input.fp,
    version: 'GST3.0.4',
    hash: 'hash',
    ...(b2b.length ? { b2b } : {}),
    ...(b2cl.length ? { b2cl } : {}),
    ...(b2cs.length ? { b2cs } : {}),
    ...(exp.length ? { exp } : {}),
    ...(cdnr.length ? { cdnr } : {}),
    ...(cdnur.length ? { cdnur } : {}),
    ...(nil.length ? { nil: { inv: nil } } : {}),
    ...(hsnData.length ? { hsn: { data: hsnData } } : {}),
  };

  return {
    gstin,
    fp: input.fp,
    warnings: [...new Set(warnings)],
    summary: {
      b2bCount,
      b2clCount,
      b2csRows: b2cs.length,
      nilRows: nil.length,
      expCount,
      cdnrCount,
      cdnurCount: cdnur.length,
      hsnRows: hsnData.length,
      taxableTotal,
      taxTotal,
      nilTotal,
      exemptTotal,
    },
    json,
  };
}
