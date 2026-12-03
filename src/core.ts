// Core PubChem PUG REST API client. Zero runtime dependencies outside Node/Workers.
import type { FetchText } from './types.js';

export const REPO = 'pubchem-chemical-compounds-mcp';
export const API_BASE = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug';
export const BUNDLE_URL = `https://mcp.zovo.one/buy/bundle?src=gh.${REPO}`;
export const CHECK_URL = 'https://www.mcpstamp.com/check/';
export const SERVICES_URL = 'https://www.mcpstamp.com/services/#audit';
export const FREE_SERVERS_URL = 'https://www.mcpstamp.com/free-servers/';

export const DEFAULT_PROPERTIES = [
  'MolecularFormula',
  'MolecularWeight',
  'CanonicalSMILES',
  'InChIKey',
  'IUPACName',
  'XLogP',
  'TPSA',
  'HBondDonorCount',
  'HBondAcceptorCount',
  'RotatableBondCount',
] as const;

export class InputError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'InputError';
  }
}

export interface CompoundRecord {
  cid: number;
  molecular_formula: string | null;
  molecular_weight: string | null;
  smiles: string | null;
  inchi_key: string | null;
  iupac_name: string | null;
  xlogp: number | null;
  tpsa: number | null;
  h_bond_donors: number | null;
  h_bond_acceptors: number | null;
  rotatable_bonds: number | null;
  pubchem_url: string;
  extra?: Record<string, unknown>;
}

function parseJson<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error('upstream returned malformed JSON');
  }
}

export function normalizeCompoundRecord(p: Record<string, any>): CompoundRecord {
  const cid = Number(p.CID);
  const known = new Set([
    'CID',
    'MolecularFormula',
    'MolecularWeight',
    'CanonicalSMILES',
    'ConnectivitySMILES',
    'IsomericSMILES',
    'SMILES',
    'InChIKey',
    'IUPACName',
    'XLogP',
    'TPSA',
    'HBondDonorCount',
    'HBondAcceptorCount',
    'RotatableBondCount',
  ]);
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    if (!known.has(k)) extra[k] = v;
  }
  return {
    cid,
    molecular_formula: p.MolecularFormula ?? null,
    molecular_weight: p.MolecularWeight !== undefined ? String(p.MolecularWeight) : null,
    smiles: p.CanonicalSMILES ?? p.ConnectivitySMILES ?? p.SMILES ?? p.IsomericSMILES ?? null,
    inchi_key: p.InChIKey ?? null,
    iupac_name: p.IUPACName ?? null,
    xlogp: p.XLogP !== undefined ? Number(p.XLogP) : null,
    tpsa: p.TPSA !== undefined ? Number(p.TPSA) : null,
    h_bond_donors: p.HBondDonorCount !== undefined ? Number(p.HBondDonorCount) : null,
    h_bond_acceptors: p.HBondAcceptorCount !== undefined ? Number(p.HBondAcceptorCount) : null,
    rotatable_bonds: p.RotatableBondCount !== undefined ? Number(p.RotatableBondCount) : null,
    pubchem_url: `https://pubchem.ncbi.nlm.nih.gov/compound/${cid}`,
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
  };
}

export function normalizeCids(raw: number | string | Array<number | string>): number[] {
  const items = Array.isArray(raw) ? raw : String(raw).split(',');
  const cids: number[] = [];
  for (const item of items) {
    const s = String(item).trim();
    if (!/^\d+$/.test(s)) throw new InputError(`Invalid PubChem CID "${item}". Must be a positive integer.`);
    const n = Number(s);
    if (n <= 0) throw new InputError(`Invalid PubChem CID "${item}". Must be positive.`);
    if (!cids.includes(n)) cids.push(n);
  }
  if (cids.length === 0 || cids.length > 50) {
    throw new InputError('Provide between 1 and 50 PubChem CIDs.');
  }
  return cids;
}

export function normalizeFormula(raw: string): string {
  const f = raw.trim();
  if (!/^[A-Za-z0-9]+$/.test(f)) {
    throw new InputError(`Invalid molecular formula "${raw}". Example: "C9H8O4" or "C8H10N4O2".`);
  }
  return f;
}

export async function getCompoundByName(
  fetchText: FetchText,
  args: {
    name: string;
  }
) {
  const name = args.name?.trim();
  if (!name) throw new InputError('Compound name is required.');
  const props = DEFAULT_PROPERTIES.join(',');
  const url = `${API_BASE}/compound/name/${encodeURIComponent(name)}/property/${props}/JSON`;
  const raw = await fetchText(url, { cacheTtl: 3600 });
  const data = parseJson<any>(raw);
  const rows = Array.isArray(data.PropertyTable?.Properties) ? data.PropertyTable.Properties : [];
  if (rows.length === 0) throw new InputError(`No PubChem compound found for name "${name}".`);
  const compounds = rows.map(normalizeCompoundRecord);
  const primary = compounds[0];
  return {
    summary: `PubChem CID ${primary.cid} (${name}): formula ${primary.molecular_formula ?? 'n/a'}, MW ${primary.molecular_weight ?? 'n/a'} g/mol, IUPAC ${primary.iupac_name ?? 'n/a'}.`,
    query_name: name,
    compound: primary,
    matches: compounds,
  };
}

export async function getCompoundProperties(
  fetchText: FetchText,
  args: {
    cid: number | string | Array<number | string>;
    properties?: string[];
  }
) {
  const cids = normalizeCids(args.cid);
  const propList =
    args.properties && args.properties.length > 0
      ? args.properties.map((p) => p.trim()).filter((p) => /^[A-Za-z0-9]+$/.test(p))
      : [...DEFAULT_PROPERTIES];
  if (propList.length === 0) throw new InputError('Provide valid alphanumeric PubChem property names.');

  const url = `${API_BASE}/compound/cid/${cids.join(',')}/property/${propList.join(',')}/JSON`;
  const raw = await fetchText(url, { cacheTtl: 3600 });
  const data = parseJson<any>(raw);
  const rows = Array.isArray(data.PropertyTable?.Properties) ? data.PropertyTable.Properties : [];
  const compounds = rows.map(normalizeCompoundRecord);
  return {
    summary: `Retrieved ${propList.length} properties for ${compounds.length} PubChem compound(s) (CIDs: ${cids.join(', ')}).`,
    requested_cids: cids,
    properties_requested: propList,
    compounds,
  };
}

export async function getCompoundSynonyms(
  fetchText: FetchText,
  args: {
    cid?: number | string;
    name?: string;
    limit?: number;
  }
) {
  const limit = args.limit ?? 30;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new InputError('limit must be an integer between 1 and 200.');
  }
  let url: string;
  if (args.cid !== undefined && String(args.cid).trim() !== '') {
    const [cid] = normalizeCids(args.cid);
    url = `${API_BASE}/compound/cid/${cid}/synonyms/JSON`;
  } else if (args.name?.trim()) {
    url = `${API_BASE}/compound/name/${encodeURIComponent(args.name.trim())}/synonyms/JSON`;
  } else {
    throw new InputError('Provide either cid or name.');
  }

  const raw = await fetchText(url, { cacheTtl: 3600 });
  const data = parseJson<any>(raw);
  const info = Array.isArray(data.InformationList?.Information) ? data.InformationList.Information[0] : null;
  if (!info) throw new InputError('No synonyms found for the requested compound.');
  const allSynonyms: string[] = Array.isArray(info.Synonym) ? info.Synonym.map(String) : [];
  const synonyms = allSynonyms.slice(0, limit);
  return {
    summary: `PubChem CID ${info.CID} has ${allSynonyms.length} synonyms (returning first ${synonyms.length}).`,
    cid: Number(info.CID),
    total_synonyms: allSynonyms.length,
    synonyms,
  };
}

export async function searchByFormula(
  fetchText: FetchText,
  args: {
    formula: string;
    limit?: number;
  }
) {
  const formula = normalizeFormula(args.formula);
  const limit = args.limit ?? 10;
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) {
    throw new InputError('limit must be an integer between 1 and 25.');
  }
  const cidsUrl = `${API_BASE}/compound/fastformula/${encodeURIComponent(formula)}/cids/JSON?MaxRecords=${limit}`;
  const rawCids = await fetchText(cidsUrl, { cacheTtl: 1800 });
  const cidsData = parseJson<any>(rawCids);
  const cids: number[] = Array.isArray(cidsData.IdentifierList?.CID)
    ? cidsData.IdentifierList.CID.slice(0, limit).map(Number)
    : [];
  if (cids.length === 0) {
    return {
      summary: `No PubChem compounds found with molecular formula ${formula}.`,
      formula,
      cids: [],
      compounds: [],
    };
  }
  const propsUrl = `${API_BASE}/compound/cid/${cids.join(',')}/property/MolecularFormula,MolecularWeight,CanonicalSMILES,IUPACName/JSON`;
  const rawProps = await fetchText(propsUrl, { cacheTtl: 3600 });
  const propsData = parseJson<any>(rawProps);
  const rows = Array.isArray(propsData.PropertyTable?.Properties) ? propsData.PropertyTable.Properties : [];
  const compounds = rows.map(normalizeCompoundRecord);
  return {
    summary: `Found ${cids.length} PubChem compound(s) with molecular formula ${formula}.`,
    formula,
    cids,
    compounds,
  };
}

export async function getCompoundDescription(
  fetchText: FetchText,
  args: {
    cid?: number | string;
    name?: string;
  }
) {
  let url: string;
  if (args.cid !== undefined && String(args.cid).trim() !== '') {
    const [cid] = normalizeCids(args.cid);
    url = `${API_BASE}/compound/cid/${cid}/description/JSON`;
  } else if (args.name?.trim()) {
    url = `${API_BASE}/compound/name/${encodeURIComponent(args.name.trim())}/description/JSON`;
  } else {
    throw new InputError('Provide either cid or name.');
  }

  const raw = await fetchText(url, { cacheTtl: 3600 });
  const data = parseJson<any>(raw);
  const infos = Array.isArray(data.InformationList?.Information) ? data.InformationList.Information : [];
  if (infos.length === 0) throw new InputError('No PubChem description records found.');

  let title: string | null = null;
  let cid: number | null = null;
  const descriptions: Array<{ description: string; source: string | null; url: string | null }> = [];
  for (const item of infos) {
    if (cid === null && item.CID) cid = Number(item.CID);
    if (!title && item.Title) title = String(item.Title);
    if (item.Description) {
      descriptions.push({
        description: String(item.Description),
        source: item.DescriptionSourceName ? String(item.DescriptionSourceName) : null,
        url: item.DescriptionURL ? String(item.DescriptionURL) : null,
      });
    }
  }

  return {
    summary: `PubChem CID ${cid ?? 'unknown'}${title ? ` (${title})` : ''} has ${descriptions.length} curated description(s).`,
    cid,
    title,
    descriptions,
  };
}
