import { describe, expect, it } from 'vitest';
import {
  getCompoundByName,
  getCompoundDescription,
  getCompoundProperties,
  getCompoundSynonyms,
  InputError,
  normalizeCids,
  normalizeFormula,
  searchByFormula,
} from '../src/core.js';
import worker, { normalizeProtocolVersion } from '../src/worker.js';
import type { FetchText } from '../src/types.js';

const SAMPLE_PROPS = JSON.stringify({
  PropertyTable: {
    Properties: [
      {
        CID: 2244,
        MolecularFormula: 'C9H8O4',
        MolecularWeight: '180.16',
        ConnectivitySMILES: 'CC(=O)OC1=CC=CC=C1C(=O)O',
        InChIKey: 'BSYNRYMUTXBXSQ-UHFFFAOYSA-N',
        IUPACName: '2-acetyloxybenzoic acid',
        XLogP: 1.2,
        TPSA: 63.6,
        HBondDonorCount: 1,
        HBondAcceptorCount: 4,
        RotatableBondCount: 3,
      },
    ],
  },
});

const SAMPLE_SYNONYMS = JSON.stringify({
  InformationList: {
    Information: [
      {
        CID: 2244,
        Synonym: ['aspirin', 'ACETYLSALICYLIC ACID', '50-78-2', '2-Acetoxybenzoic acid'],
      },
    ],
  },
});

const SAMPLE_FORMULA_CIDS = JSON.stringify({
  IdentifierList: { CID: [2244, 689043] },
});

const SAMPLE_DESC = JSON.stringify({
  InformationList: {
    Information: [
      { CID: 2244, Title: 'Aspirin' },
      {
        CID: 2244,
        Description: 'Aspirin is a salicylate analgesic and anti-inflammatory drug.',
        DescriptionSourceName: 'PubChem',
        DescriptionURL: 'https://pubchem.ncbi.nlm.nih.gov/compound/2244',
      },
    ],
  },
});

const mockFetch = (responder: (url: string) => string): FetchText => async (url) => responder(url);

describe('pubchem-chemical-compounds-mcp core', () => {
  it('normalizes single, comma-separated, and array CIDs and rejects invalid input', () => {
    expect(normalizeCids(2244)).toEqual([2244]);
    expect(normalizeCids('2244, 2519, 2244')).toEqual([2244, 2519]);
    expect(normalizeCids([2244, '3672'])).toEqual([2244, 3672]);
    expect(() => normalizeCids('abc')).toThrow(InputError);
    expect(() => normalizeCids(0)).toThrow(InputError);
  });

  it('validates molecular formula format', () => {
    expect(normalizeFormula(' C9H8O4 ')).toBe('C9H8O4');
    expect(() => normalizeFormula('C9 H8!')).toThrow(InputError);
  });

  it('getCompoundByName maps ConnectivitySMILES fallback and descriptors', async () => {
    let seenUrl = '';
    const res = await getCompoundByName(
      mockFetch((u) => {
        seenUrl = u;
        return SAMPLE_PROPS;
      }),
      { name: 'aspirin' }
    );
    expect(seenUrl).toContain('/compound/name/aspirin/property/');
    expect(res.compound.cid).toBe(2244);
    expect(res.compound.smiles).toBe('CC(=O)OC1=CC=CC=C1C(=O)O');
    expect(res.compound.molecular_formula).toBe('C9H8O4');
  });

  it('getCompoundProperties fetches custom properties for multiple CIDs', async () => {
    let seenUrl = '';
    const res = await getCompoundProperties(
      mockFetch((u) => {
        seenUrl = u;
        return SAMPLE_PROPS;
      }),
      { cid: [2244, 2519], properties: ['MolecularFormula', 'MolecularWeight', 'XLogP'] }
    );
    expect(seenUrl).toContain('/compound/cid/2244,2519/property/MolecularFormula,MolecularWeight,XLogP/JSON');
    expect(res.compounds).toHaveLength(1);
  });

  it('getCompoundSynonyms respects limit and supports CID or name', async () => {
    const res = await getCompoundSynonyms(mockFetch(() => SAMPLE_SYNONYMS), { cid: 2244, limit: 2 });
    expect(res.cid).toBe(2244);
    expect(res.total_synonyms).toBe(4);
    expect(res.synonyms).toEqual(['aspirin', 'ACETYLSALICYLIC ACID']);
    await expect(getCompoundSynonyms(mockFetch(() => SAMPLE_SYNONYMS), {})).rejects.toThrow(InputError);
  });

  it('searchByFormula queries fastformula CIDs and enriches with properties', async () => {
    const urls: string[] = [];
    const res = await searchByFormula(
      mockFetch((u) => {
        urls.push(u);
        return u.includes('/fastformula/') ? SAMPLE_FORMULA_CIDS : SAMPLE_PROPS;
      }),
      { formula: 'C9H8O4', limit: 2 }
    );
    expect(urls[0]).toContain('/fastformula/C9H8O4/cids/JSON?MaxRecords=2');
    expect(urls[1]).toContain('/compound/cid/2244,689043/property/');
    expect(res.cids).toEqual([2244, 689043]);
    expect(res.compounds[0].cid).toBe(2244);
  });

  it('getCompoundDescription extracts title and curated descriptions', async () => {
    const res = await getCompoundDescription(mockFetch(() => SAMPLE_DESC), { name: 'aspirin' });
    expect(res.cid).toBe(2244);
    expect(res.title).toBe('Aspirin');
    expect(res.descriptions).toHaveLength(1);
    expect(res.descriptions[0].source).toBe('PubChem');
  });
});

describe('pubchem-chemical-compounds-mcp worker', () => {
  it('returns healthy JSON on /health and HTML on /', async () => {
    const health = await worker.fetch(new Request('https://example.test/health'));
    expect(health.status).toBe(200);
    const body = (await health.json()) as { ok: boolean; name: string };
    expect(body.ok).toBe(true);
    expect(body.name).toBe('pubchem-chemical-compounds-mcp');

    const root = await worker.fetch(new Request('https://example.test/'));
    expect(root.status).toBe(200);
    expect(await root.text()).toContain('pubchem-chemical-compounds-mcp');
  });

  it('downgrades future protocol header 2026-07-28 to SDK version', () => {
    const req = new Request('https://example.test/mcp', {
      method: 'POST',
      headers: { 'mcp-protocol-version': '2026-07-28' },
    });
    const norm = normalizeProtocolVersion(req);
    expect(norm.headers.get('mcp-protocol-version')).not.toBe('2026-07-28');
  });

  it('handles initialize and tools/list over Streamable HTTP', async () => {
    const initRes = await worker.fetch(
      new Request('https://example.test/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2026-07-28', capabilities: {}, clientInfo: { name: 'vitest', version: '1.0' } },
        }),
      })
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as any;
    expect(initJson.result.serverInfo.name).toBe('pubchem-chemical-compounds-mcp');

    const listRes = await worker.fetch(
      new Request('https://example.test/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as any;
    expect(listJson.result.tools).toHaveLength(5);
    for (const tool of listJson.result.tools) {
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.destructiveHint).toBe(false);
    }
  });

  it('rejects non-POST requests on /mcp with 405', async () => {
    const res = await worker.fetch(new Request('https://example.test/mcp', { method: 'GET' }));
    expect(res.status).toBe(405);
  });
});
