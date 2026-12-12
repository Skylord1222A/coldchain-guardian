export const WELLKNOWN_API_BASE = 'https://wellknown.network/api/v1';
export const WELLKNOWN_DOCS_URL = 'https://wellknown.network/docs/api';
export const WELLKNOWN_MCP_DOCS_URL = 'https://wellknown.network/docs/mcp';
export const WELLKNOWN_QUERY = 'temperature sensor monitoring';

export async function searchRelatedTools(options = {}) {
  const {
    query = WELLKNOWN_QUERY,
    limit = 5,
    fetchImpl = globalThis.fetch,
    timeoutMs = 12000,
  } = options;

  const safeLimit = Math.max(1, Math.min(10, limit));
  const params = new URLSearchParams({
    q: query,
    protocol: 'mcp',
    remote: 'true',
    limit: String(safeLimit),
  });
  const url = `${WELLKNOWN_API_BASE}/search?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (typeof fetchImpl !== 'function') {
      throw new Error('fetch unavailable');
    }

    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': 'coldchain-guardian/1.0',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    if (!Array.isArray(data?.results)) {
      throw new Error('unexpected response shape');
    }

    return {
      ok: true,
      source: 'wellknown.network',
      docs: WELLKNOWN_DOCS_URL,
      query,
      total: Number.isFinite(data.total) ? data.total : data.results.length,
      results: data.results.slice(0, safeLimit).map((result) => ({
        id: result?.id ?? null,
        handle: result?.handle ?? null,
        name: result?.name ?? 'Unnamed record',
        kind: result?.kind ?? null,
        summary: result?.summary ?? '',
        status: result?.status ?? 'unknown',
        statusReason: result?.statusReason ?? null,
        protocols: Array.isArray(result?.protocols) ? result.protocols : [],
        primaryEndpointUrl: result?.primaryEndpointUrl ?? null,
        lastObservedOkAt: result?.lastObservedOkAt ?? null,
        claimVerified: result?.claimVerified === true,
        recordUrl: result?.handle
          ? `https://wellknown.network/agents/${encodeURIComponent(result.handle)}`
          : null,
      })),
    };
  } catch {
    return {
      ok: false,
      source: 'wellknown.network',
      docs: WELLKNOWN_DOCS_URL,
      query,
      total: 0,
      results: [],
      error: 'Wellknown API is unavailable right now.',
    };
  } finally {
    clearTimeout(timer);
  }
}