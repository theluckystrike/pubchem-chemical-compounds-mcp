// Tool registry shared by the stdio and Cloudflare Worker entries.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  getCompoundByName,
  getCompoundDescription,
  getCompoundProperties,
  getCompoundSynonyms,
  InputError,
  REPO,
  searchByFormula,
} from './core.js';
import type { FetchText } from './types.js';

export const VERSION = '1.0.0';

export const META = {
  alias: 'pubchem-chemical-compounds',
  metaDescription:
    'Look up PubChem chemical compounds by name or formula, fetch molecular properties, synonyms, and scientific descriptions over MCP.',
  intro:
    'Live NCBI PubChem chemical compound lookup, physicochemical properties, SMILES/InChIKey identifiers, synonyms, molecular formula search, and descriptions via PUG REST.',
};

export const TOOL_INFO = [
  {
    name: 'get_compound_by_name',
    blurb: 'Look up a PubChem compound by common name, IUPAC name, or trade name and return core molecular properties.',
  },
  {
    name: 'get_compound_properties',
    blurb: 'Fetch physicochemical descriptors (formula, weight, SMILES, InChIKey, XLogP, TPSA, H-bonds) for one or more PubChem CIDs.',
  },
  {
    name: 'get_compound_synonyms',
    blurb: 'Retrieve chemical synonyms, CAS registry numbers, and drug names for a compound by CID or name.',
  },
  {
    name: 'search_by_formula',
    blurb: 'Search PubChem compounds matching a molecular formula such as C9H8O4 and enrich results with IUPAC names and SMILES.',
  },
  {
    name: 'get_compound_description',
    blurb: 'Fetch curated pharmacology, safety, and chemical summary descriptions for a compound by CID or name.',
  },
];

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function ok(data: Record<string, unknown> & { summary: string }) {
  return {
    content: [{ type: 'text' as const, text: `${data.summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function fail(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `${e instanceof InputError ? 'Error' : 'Upstream PubChem API error'}: ${msg}` }],
  };
}

const wrap = <A>(fn: (a: A) => Promise<Record<string, unknown> & { summary: string }>) => async (a: A) => {
  try {
    return ok(await fn(a));
  } catch (e) {
    return fail(e);
  }
};

export function createServer(fetchText: FetchText): McpServer {
  const server = new McpServer({ name: REPO, version: VERSION });

  server.registerTool(
    'get_compound_by_name',
    {
      title: 'Get PubChem compound by name',
      description:
        'Look up a chemical compound in NCBI PubChem by common name, drug name, or IUPAC name and return CID, formula, weight, SMILES, InChIKey, XLogP, and TPSA.',
      inputSchema: {
        name: z.string().min(1).describe('Compound name (e.g. "aspirin", "caffeine", "ibuprofen", "imatinib").'),
      },
      annotations: { title: 'Get PubChem compound by name', ...RO },
    },
    wrap((a: any) => getCompoundByName(fetchText, a))
  );

  server.registerTool(
    'get_compound_properties',
    {
      title: 'Get PubChem compound properties',
      description:
        'Fetch molecular descriptors and physicochemical properties for one or more PubChem Compound IDs (CIDs).',
      inputSchema: {
        cid: z
          .union([z.number().int().positive(), z.string().min(1), z.array(z.union([z.number().int().positive(), z.string().min(1)])).min(1).max(50)])
          .describe('Single PubChem CID (e.g. 2244), comma-separated string, or array of up to 50 CIDs.'),
        properties: z
          .array(z.string().min(2))
          .optional()
          .describe('Optional list of PubChem PUG REST property names (e.g. ["MolecularFormula","MolecularWeight","XLogP"]).'),
      },
      annotations: { title: 'Get PubChem compound properties', ...RO },
    },
    wrap((a: any) => getCompoundProperties(fetchText, a))
  );

  server.registerTool(
    'get_compound_synonyms',
    {
      title: 'Get PubChem compound synonyms',
      description:
        'Retrieve chemical synonyms, CAS registry numbers, UNII codes, and trade names for a PubChem compound by CID or name.',
      inputSchema: {
        cid: z.union([z.number().int().positive(), z.string().min(1)]).optional().describe('PubChem CID (e.g. 2244).'),
        name: z.string().optional().describe('Compound name (e.g. "aspirin") if CID is not provided.'),
        limit: z.number().int().min(1).max(200).optional().describe('Maximum synonyms to return (1-200). Default 30.'),
      },
      annotations: { title: 'Get PubChem compound synonyms', ...RO },
    },
    wrap((a: any) => getCompoundSynonyms(fetchText, a))
  );

  server.registerTool(
    'search_by_formula',
    {
      title: 'Search PubChem compounds by formula',
      description:
        'Search PubChem compounds matching a molecular formula (e.g. "C9H8O4", "C8H10N4O2") and return CIDs with IUPAC names and SMILES.',
      inputSchema: {
        formula: z.string().min(2).describe('Molecular formula without spaces (e.g. "C9H8O4").'),
        limit: z.number().int().min(1).max(25).optional().describe('Maximum matching compounds to return (1-25). Default 10.'),
      },
      annotations: { title: 'Search PubChem compounds by formula', ...RO },
    },
    wrap((a: any) => searchByFormula(fetchText, a))
  );

  server.registerTool(
    'get_compound_description',
    {
      title: 'Get PubChem compound description',
      description:
        'Retrieve curated scientific descriptions, pharmacology notes, and safety summaries for a PubChem compound by CID or name.',
      inputSchema: {
        cid: z.union([z.number().int().positive(), z.string().min(1)]).optional().describe('PubChem CID (e.g. 2244).'),
        name: z.string().optional().describe('Compound name (e.g. "aspirin") if CID is not provided.'),
      },
      annotations: { title: 'Get PubChem compound description', ...RO },
    },
    wrap((a: any) => getCompoundDescription(fetchText, a))
  );

  return server;
}
