const CLOUD_CFG_KEY = 'rtmart_bd_github_cloud_v1';
const LOCAL_STATE_KEY = 'rtmart_bd_local_state_v1';

export const DEFAULT_CLOUD_CONFIG = {
  owner: 'weiwu7593-a11y',
  repo: 'rtmart-bd-data',
  path: 'workspace.json',
  branch: 'main',
  token: ''
};

export function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function fromBase64(b64) {
  const binary = atob(String(b64 ?? '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function getCloudConfig() {
  try {
    const raw = localStorage.getItem(CLOUD_CFG_KEY);
    if (!raw) return { ...DEFAULT_CLOUD_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      owner: (parsed?.owner || DEFAULT_CLOUD_CONFIG.owner).trim(),
      repo: (parsed?.repo || DEFAULT_CLOUD_CONFIG.repo).trim(),
      path: (parsed?.path || DEFAULT_CLOUD_CONFIG.path).trim().replace(/^\/+/, ''),
      branch: (parsed?.branch || DEFAULT_CLOUD_CONFIG.branch).trim(),
      token: (parsed?.token || '').trim()
    };
  } catch {
    return { ...DEFAULT_CLOUD_CONFIG };
  }
}

export function setCloudConfig(cfg) {
  const normalized = {
    owner: (cfg?.owner || DEFAULT_CLOUD_CONFIG.owner).trim(),
    repo: (cfg?.repo || DEFAULT_CLOUD_CONFIG.repo).trim(),
    path: (cfg?.path || DEFAULT_CLOUD_CONFIG.path).trim().replace(/^\/+/, ''),
    branch: (cfg?.branch || DEFAULT_CLOUD_CONFIG.branch).trim(),
    token: (cfg?.token || '').trim()
  };
  localStorage.setItem(CLOUD_CFG_KEY, JSON.stringify(normalized));
  return normalized;
}

export function clearCloudConfig() {
  const current = getCloudConfig();
  const cleared = { ...current, token: '' };
  localStorage.setItem(CLOUD_CFG_KEY, JSON.stringify(cleared));
  return cleared;
}

export function hasCloudToken(cfg = getCloudConfig()) {
  return Boolean(cfg.owner && cfg.repo && cfg.path && cfg.branch && cfg.token);
}

function githubUrl(cfg, withRef = false) {
  const encodedPath = cfg.path.split('/').map(encodeURIComponent).join('/');
  const base = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}`;
  return withRef ? `${base}?ref=${encodeURIComponent(cfg.branch)}` : base;
}

function githubHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
}

export async function loadFromGitHub(cfg) {
  const res = await fetch(githubUrl(cfg, true), {
    method: 'GET',
    headers: githubHeaders(cfg.token),
    cache: 'no-store'
  });
  if (res.status === 404) {
    return { revision: 0, sha: null, state: null, updatedAt: null };
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error('GitHub Token 无效或缺少该私有仓库读写权限');
  }
  if (!res.ok) {
    let msg = `GitHub 云端读取失败 (${res.status})`;
    try {
      const err = await res.json();
      if (err?.message) msg = `${msg}：${err.message}`;
    } catch {}
    throw new Error(msg);
  }
  const data = await res.json();
  if (!data?.content) {
    return { revision: 0, sha: data?.sha ?? null, state: null, updatedAt: null };
  }
  let parsed = {};
  try {
    parsed = JSON.parse(fromBase64(data.content));
  } catch {
    throw new Error('云端工作台 JSON 解析失败，请检查数据文件内容');
  }
  return {
    revision: Number.isSafeInteger(parsed?.revision) ? parsed.revision : 0,
    sha: data.sha ?? null,
    state: parsed?.state ?? null,
    updatedAt: parsed?.updatedAt ?? null
  };
}

export async function saveToGitHub(cfg, { revision = 0, sha = null, state, message }) {
  const nextRevision = revision + 1;
  const updatedAt = new Date().toISOString();
  const payload = JSON.stringify({ revision: nextRevision, updatedAt, state }, null, 2);
  const body = {
    message: message || `更新经营工作台数据 (v${nextRevision})`,
    content: toBase64(payload),
    branch: cfg.branch,
    ...(sha ? { sha } : {})
  };
  const res = await fetch(githubUrl(cfg, false), {
    method: 'PUT',
    headers: {
      ...githubHeaders(cfg.token),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  if (res.status === 409) {
    throw new Error('其他设备或页面已保存新版本，请点击同步刷新后重试');
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error('GitHub Token 无效或缺少该私有仓库读写权限');
  }
  if (!res.ok) {
    let msg = `GitHub 云端保存失败 (${res.status})`;
    try {
      const err = await res.json();
      if (err?.message) msg = `${msg}：${err.message}`;
    } catch {}
    throw new Error(msg);
  }
  const result = await res.json();
  return {
    revision: nextRevision,
    sha: result?.content?.sha ?? null,
    updatedAt
  };
}

export function loadLocalWorkspace() {
  try {
    const raw = localStorage.getItem(LOCAL_STATE_KEY);
    if (!raw) return { revision: 0, state: null, updatedAt: null };
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && 'state' in parsed) {
      return {
        revision: Number.isSafeInteger(parsed.revision) ? parsed.revision : 0,
        state: parsed.state ?? null,
        updatedAt: parsed.updatedAt ?? null
      };
    }
    return { revision: 0, state: null, updatedAt: null };
  } catch {
    return { revision: 0, state: null, updatedAt: null };
  }
}

export function saveLocalWorkspace({ revision = 0, state }) {
  const nextRevision = revision + 1;
  const updatedAt = new Date().toISOString();
  localStorage.setItem(LOCAL_STATE_KEY, JSON.stringify({ revision: nextRevision, updatedAt, state }));
  return { revision: nextRevision, updatedAt };
}

export function isWorkerOrigin() {
  if (typeof location === 'undefined') return false;
  if (!location.protocol.startsWith('http')) return false;
  if (location.hostname.endsWith('.github.io')) return false;
  return true;
}

export async function loginWorker(password) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || '访问口令验证失败');
  }
  return true;
}

export async function logoutWorker() {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'same-origin'
  }).catch(() => {});
}

export async function loadInitialWorkspace() {
  const cfg = getCloudConfig();
  if (isWorkerOrigin()) {
    const response = await fetch('/api/state', {
      cache: 'no-store',
      credentials: 'same-origin'
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      return { mode: 'worker-locked', cfg, revision: 0, sha: null, state: null, updatedAt: null };
    }
    if (!response.ok) {
      throw new Error(data?.message || '云端数据读取失败');
    }
    return {
      mode: 'worker',
      cfg,
      revision: data.revision ?? 0,
      sha: null,
      state: data.state ?? null,
      updatedAt: null
    };
  }
  if (hasCloudToken(cfg)) {
    const remote = await loadFromGitHub(cfg);
    return { mode: 'github', cfg, ...remote };
  }
  const local = loadLocalWorkspace();
  return { mode: 'local', cfg, ...local, sha: null };
}

export async function saveWorkspaceState({ mode, cfg, revision, sha, state, message }) {
  if (mode === 'worker-locked') {
    throw new Error('请先输入访问口令登录云端工作台');
  }
  if (mode === 'worker') {
    const response = await fetch('/api/state', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision, state })
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401) {
      throw new Error('登录态已过期，请重新输入访问口令');
    }
    if (!response.ok) throw new Error(result.message || '云端保存失败');
    return { mode: 'worker', revision: result.revision, sha: null, updatedAt: new Date().toISOString() };
  }
  if (mode === 'github') {
    const saved = await saveToGitHub(cfg, { revision, sha, state, message });
    try { saveLocalWorkspace({ revision: saved.revision - 1, state }); } catch {}
    return { mode: 'github', ...saved };
  }
  const local = saveLocalWorkspace({ revision, state });
  return { mode: 'local', ...local, sha: null };
}
