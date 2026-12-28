const DATA_KEY = 'bengaly:data:v1';
const MAX_BYTES = 20 * 1024 * 1024;
const COLLECTIONS = [
  'users','clients','chantiers','devis','factures','produits','mouvements',
  'fournisseurs','achats','personnel','pointages','paies','depenses','sav',
  'outils','vehicules','agenda','messages','transactions','journal','corbeille'
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function sameSecret(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

function validData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) return false;
  return COLLECTIONS.every((key) => Array.isArray(data[key]));
}

async function readCurrent(env) {
  const raw = await env.BPM_KV.get(DATA_KEY);
  if (!raw) return { version: 0, updatedAt: null, deviceId: null, data: null };
  try {
    const parsed = JSON.parse(raw);
    return {
      version: Number(parsed.version || 0),
      updatedAt: parsed.updatedAt || null,
      deviceId: parsed.deviceId || null,
      data: parsed.data || null
    };
  } catch (e) {
    return { version: 0, updatedAt: null, deviceId: null, data: null };
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return json({
        ok: true,
        kvConfigured: Boolean(env.BPM_KV),
        codeConfigured: Boolean(env.BPM_SYNC_CODE)
      });
    }

    if (url.pathname.startsWith('/api/')) {
      if (!env.BPM_KV || !env.BPM_SYNC_CODE) {
        return json({ error: 'Synchronisation pas encore branchée : KV BPM_KV ou secret BPM_SYNC_CODE manquant' }, 503);
      }

      const auth = request.headers.get('Authorization') || '';
      const code = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!sameSecret(code, env.BPM_SYNC_CODE)) {
        return json({ error: 'Code de synchronisation incorrect' }, 401);
      }

      if (url.pathname === '/api/data' && request.method === 'GET') {
        const current = await readCurrent(env);
        return json(current);
      }

      if (url.pathname === '/api/data' && request.method === 'PUT') {
        const text = await request.text();
        if (new TextEncoder().encode(text).length > MAX_BYTES) {
          return json({ error: 'Données trop grandes pour la synchronisation' }, 413);
        }

        let body;
        try {
          body = JSON.parse(text);
        } catch (e) {
          return json({ error: 'JSON invalide' }, 400);
        }

        if (!validData(body.data)) {
          return json({ error: 'Format des données BPM invalide' }, 400);
        }

        const current = await readCurrent(env);
        const baseVersion = Number(body.baseVersion || 0);
        if (!body.force && baseVersion !== current.version) {
          return json({
            error: 'Conflit de synchronisation',
            version: current.version,
            updatedAt: current.updatedAt,
            deviceId: current.deviceId,
            data: current.data
          }, 409);
        }

        const next = {
          version: current.version + 1,
          updatedAt: new Date().toISOString(),
          deviceId: String(body.deviceId || '').slice(0, 80),
          data: body.data
        };
        await env.BPM_KV.put(DATA_KEY, JSON.stringify(next));
        return json({ ok: true, version: next.version, updatedAt: next.updatedAt });
      }

      return json({ error: 'Route API introuvable' }, 404);
    }

    if (!env.ASSETS) {
      return new Response('Application BPM : fichiers statiques non branchés', { status: 500 });
    }
    return env.ASSETS.fetch(request);
  }
};
