function json(body, status = 200) {
  return Response.json(body, {status, headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/state') {
      const asset = assets[url.pathname];
      if (!asset) return new Response('未找到页面', {status:404});
      return new Response(asset[0], {headers:{
        'Content-Type':asset[1], 'X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
      }});
    }
    const user = request.headers.get('oai-authenticated-user-id');
    if (!user) return json({message:'请通过 Sites 登录后使用。'},401);
    try {
      if (request.method === 'GET') {
        const row = await env.DB.prepare('SELECT revision, payload FROM workspace_state WHERE user_id = ?').bind(user).first();
        return json(row ? {revision:row.revision, state:JSON.parse(row.payload)} : {revision:0,state:null});
      }
      if (request.method !== 'PUT') return json({message:'请求方式无效。'},405);
      if (request.headers.get('Origin') !== url.origin || !request.headers.get('content-type')?.startsWith('application/json')) {
        return json({message:'请从站点页面保存。'},403);
      }
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > 1_800_000) return json({message:'记录超过 1.8 MB，请导出数据并整理历史快照。'},413);
      let input;
      try { input = JSON.parse(raw); } catch { return json({message:'数据格式无效。'},400); }
      const {revision, state} = input ?? {};
      if (!Number.isSafeInteger(revision) || revision < 0 || !state || !['records','cases','mappings','plans','snapshots'].every(k=>Array.isArray(state[k]))) {
        return json({message:'工作台数据格式无效。'},400);
      }
      const payload = JSON.stringify(state);
      const result = revision === 0
        ? await env.DB.prepare('INSERT INTO workspace_state (user_id, revision, payload) VALUES (?, 1, ?) ON CONFLICT DO NOTHING').bind(user,payload).run()
        : await env.DB.prepare('UPDATE workspace_state SET revision = revision + 1, payload = ? WHERE user_id = ? AND revision = ?').bind(payload,user,revision).run();
      if (!result.meta.changes) return json({message:'其他页面已保存新版本。请刷新后重试。'},409);
      return json({revision:revision+1});
    } catch (error) {
      console.error('Workspace storage unavailable', error?.name);
      return json({message:'云端数据暂时无法读写，请稍后重试。'},503);
    }
  }
};
