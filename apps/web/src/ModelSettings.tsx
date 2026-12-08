import React, {useEffect, useState} from 'react';
import {Check, Copy, ExternalLink, Trash2, X} from 'lucide-react';

type Settings = {
  provider: string;
  model: string;
  baseUrl?: string;
  mode?: 'catalog' | 'custom';
  api?: string;
  contextWindow?: number;
  maxTokens?: number;
};
type Model = {id: string; name: string; contextWindow: number; maxTokens: number; available: boolean};
type Connection = {id: string; baseUrl: string; api: string; configured: boolean; models: Model[]};
type Catalog = {
  chatgpt: {id: string; configured: boolean; models: Model[]};
  connections: Connection[];
  error?: string;
};
const CHATGPT = 'openai-codex';
type AuthEvent = {
  type: string;
  url?: string;
  instructions?: string;
  userCode?: string;
  verificationUri?: string;
  message?: string;
  links?: {url: string; label?: string}[];
};
type Login = {
  id: string;
  provider: string;
  status: string;
  error?: string;
  events: AuthEvent[];
  prompt?: {
    id: string;
    type: string;
    message: string;
    placeholder?: string;
    options?: {id: string; label: string; description?: string}[];
  };
};

async function request(path: string, body?: unknown) {
  const response = await fetch('/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? '请求失败');
  return data;
}

function AuthLink({url, label}: {url?: string; label: string}) {
  try {
    const parsed = new URL(url ?? '');
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    return (
      <a href={parsed.href} target="_blank" rel="noopener noreferrer">
        {label} <ExternalLink size={12} />
      </a>
    );
  } catch {
    return null;
  }
}

export function ModelSettings({
  current,
  onClose,
  onSaved,
}: {
  current: Settings;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'catalog' | 'custom'>(
    current.provider && current.provider !== CHATGPT ? 'custom' : 'catalog'
  );
  const [provider, setProvider] = useState(current.provider === CHATGPT ? '' : current.provider ?? '');
  const [model, setModel] = useState(current.model ?? '');
  const [baseUrl, setBaseUrl] = useState(current.baseUrl ?? '');
  const [api, setApi] = useState(current.api ?? 'openai-completions');
  const [key, setKey] = useState('');
  const [connected, setConnected] = useState(false);
  const [login, setLogin] = useState<Login | null>(null);
  const [answer, setAnswer] = useState('');
  const [discovered, setDiscovered] = useState<{id: string; name: string; contextWindow?: number; maxTokens?: number}[]>([]);
  const [notice, setNotice] = useState('');
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const loggingIn = login?.status === 'running';
  const disabled = busy || loading || loggingIn;
  const savedConnection = catalog?.connections.find(connection => connection.id === provider);
  const usingSaved =
    !!savedConnection?.configured && savedConnection.baseUrl === baseUrl && savedConnection.api === api && !key;
  const selectedModel = mode === 'catalog' ? catalog?.chatgpt.models.find(m => m.id === model) : undefined;
  const report = (e: unknown) => setError(e instanceof Error ? e.message : '请求失败');

  async function reload() {
    const data = await request('/models');
    setCatalog(data);
    if (data.error) setError('部分模型配置未加载，请检查本地 models.json');
  }

  useEffect(() => {
    let cancelled = false;
    void Promise.all([request('/models'), request('/auth/login')])
      .then(([data, pending]) => {
        if (cancelled) return;
        setCatalog(data);
        if (data.error) setError('部分模型配置未加载，请检查本地 models.json');
        const existing = data.connections.find((c: Connection) => c.id === current.provider);
        if (existing) {
          setBaseUrl(current.baseUrl ?? existing.baseUrl);
          setApi(current.api ?? existing.api);
        }
        if (pending?.status === 'running') {
          setLogin(pending);
          setMode('catalog');
        }
      })
      .catch(e => {
        if (!cancelled) report(e);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!login || login.status !== 'running') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await request('/auth/login/' + login.id);
        if (cancelled) return;
        setLogin(next);
        if (next.status === 'running') timer = setTimeout(poll, 750);
        else {
          setAnswer('');
          await reload();
        }
      } catch (e) {
        if (!cancelled) {
          report(e);
          timer = setTimeout(poll, 2000);
        }
      }
    };
    timer = setTimeout(poll, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [login?.id, login?.status]);

  useEffect(() => {
    setAnswer('');
  }, [login?.prompt?.id]);

  useEffect(() => {
    setNotice('');
    setDiscovered([]);
    setConnected(false);
    setConfirmRemove(null);
    if (mode === 'custom') {
      setModel(
        current.provider === provider && current.baseUrl === baseUrl && current.api === api && !key
          ? current.model
          : ''
      );
    }
  }, [mode, provider, baseUrl, api, key]);

  useEffect(() => {
    setNotice('');
  }, [model]);

  function draft() {
    return mode === 'custom'
      ? {provider: provider.trim(), model: model.trim(), mode, baseUrl: baseUrl.trim(), api, apiKey: key || undefined}
      : {provider: CHATGPT, model, mode};
  }

  function chooseConnection(id: string) {
    const c = catalog?.connections.find(c => c.id === id);
    setProvider(c?.id ?? '');
    setBaseUrl(c?.baseUrl ?? '');
    setApi(c?.api ?? 'openai-completions');
    setKey('');
    setModel('');
    setConnected(false);
    setDiscovered([]);
    setConfirmRemove(null);
  }

  async function act(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    await act(async () => {
      const settings = draft();
      if (mode === 'catalog' || (usingSaved && savedConnection?.models.some(entry => entry.id === model))) {
        await request('/models/select', {provider: settings.provider, model: settings.model});
      } else {
        const response = await fetch('/api/settings', {
          method: 'PUT',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(settings),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message ?? '保存失败');
      }
      setKey('');
      onSaved();
      onClose();
    });
  }

  async function removeConnection(id: string) {
    await act(async () => {
      const response = await fetch('/api/models/connections/' + encodeURIComponent(id), {method: 'DELETE'});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? '删除失败');
      setConfirmRemove(null);
      if (id === CHATGPT) {
        setLogin(null);
        setModel('');
      } else chooseConnection('');
      await reload();
      onSaved();
    });
  }

  async function dismiss() {
    if (busy) return;
    await act(async () => {
      if (loggingIn) await request('/auth/login/' + login!.id + '/cancel', {});
      onClose();
    });
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        void dismiss();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, loggingIn, login?.id]);

  const canSave =
    !disabled &&
    !!model &&
    (mode === 'catalog'
      ? !!selectedModel && !!catalog?.chatgpt.configured
      : (usingSaved && !!savedConnection?.models.some(m => m.id === model)) ||
        (connected && discovered.some(m => m.id === model)));

  return (
    <div
      className="modal-backdrop"
      onMouseDown={e => {
        if (e.target === e.currentTarget && !busy) void dismiss();
      }}
    >
      <section role="dialog" aria-modal="true" aria-labelledby="settings-title" className="modal">
        <div className="modal-header">
          <div>
            <h2 id="settings-title">模型与连接</h2>
            <p>使用 ChatGPT 订阅账号或第三方兼容接口，凭据通过 Windows DPAPI 加密保存在本机。</p>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭设置" disabled={busy} onClick={() => void dismiss()}>
            <X size={18} />
          </button>
        </div>

        <div
          className="segmented-control"
          style={{'--seg-count': 2, '--seg-index': mode === 'catalog' ? 0 : 1} as React.CSSProperties}
        >
          <span className="segmented-thumb" aria-hidden="true" />
          <button
            type="button"
            className="segmented-btn"
            disabled={disabled}
            aria-pressed={mode === 'catalog'}
            onClick={() => {
              setMode('catalog');
              setModel(current.provider === CHATGPT ? current.model : '');
              setError('');
              setConfirmRemove(null);
            }}
          >
            ChatGPT 订阅
          </button>
          <button
            type="button"
            className="segmented-btn"
            disabled={disabled}
            aria-pressed={mode === 'custom'}
            onClick={() => {
              setMode('custom');
              setModel('');
              setLogin(null);
              setError('');
              setConfirmRemove(null);
            }}
          >
            第三方兼容接口
          </button>
        </div>

        {error && (
          <div className="settings-error" role="alert">
            {error}
          </div>
        )}

        {mode === 'catalog' ? (
          <>
            <div className="settings-card">
              <div className="settings-row-between">
                <span className="local-pill">
                  <span className={'status-dot ' + (catalog?.chatgpt.configured ? '' : 'neutral')} />
                  <span>{catalog?.chatgpt.configured ? 'ChatGPT 账号已连接' : '尚未登录 ChatGPT'}</span>
                </span>
                <div className="settings-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={disabled}
                    onClick={() =>
                      void act(async () => {
                        setLogin(await request('/auth/login', {provider: CHATGPT, type: 'oauth'}));
                      })
                    }
                  >
                    {catalog?.chatgpt.configured ? '重新登录' : '登录 ChatGPT'}
                  </button>
                  {catalog?.chatgpt.configured &&
                    (confirmRemove === CHATGPT ? (
                      <>
                        <button
                          type="button"
                          className="session-confirm-btn"
                          disabled={disabled}
                          onClick={() => void removeConnection(CHATGPT)}
                        >
                          确认退出并删除
                        </button>
                        <button
                          type="button"
                          className="session-cancel-btn"
                          disabled={disabled}
                          onClick={() => setConfirmRemove(null)}
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="icon-btn"
                        title="删除 ChatGPT 配置"
                        aria-label="删除 ChatGPT 配置"
                        disabled={disabled}
                        onClick={() => setConfirmRemove(CHATGPT)}
                      >
                        <Trash2 size={15} />
                      </button>
                    ))}
                </div>
              </div>
              <p className="field-hint">可用模型列表与调用额度由所连接的 ChatGPT 账号决定。</p>
            </div>

            {login && (
              <div className="login-panel" role="status">
                <strong>
                  {login.status === 'running'
                    ? '正在连接账号…'
                    : login.status === 'completed'
                      ? '账号已连接'
                      : login.status === 'cancelled'
                        ? '登录已取消'
                        : '登录未完成'}
                </strong>
                {login.error && <p className="field-hint">{login.error}</p>}
                {login.events.map((event, i) => (
                  <div key={i} style={{marginTop: 8}}>
                    {event.type === 'auth_url' ? (
                      <>
                        <AuthLink url={event.url} label="打开授权页面" />
                        {event.instructions && <p className="field-hint">{event.instructions}</p>}
                      </>
                    ) : event.type === 'device_code' ? (
                      <>
                        <div style={{display: 'flex', alignItems: 'center', gap: 8, margin: '6px 0'}}>
                          <span>设备授权码：</span>
                          <code className="device-code">{event.userCode}</code>
                          {event.userCode && (
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{padding: '4px 9px', fontSize: 12}}
                              onClick={() => {
                                void navigator.clipboard?.writeText(event.userCode!);
                                setCopiedCode(true);
                                setTimeout(() => setCopiedCode(false), 1500);
                              }}
                            >
                              {copiedCode ? <Check size={12} /> : <Copy size={12} />}
                            </button>
                          )}
                        </div>
                        <AuthLink url={event.verificationUri} label="打开设备授权页面" />
                      </>
                    ) : (
                      <>
                        <p className="field-hint">{event.message}</p>
                        {event.links?.map(link => (
                          <AuthLink key={link.url} url={link.url} label={link.label ?? '查看说明'} />
                        ))}
                      </>
                    )}
                  </div>
                ))}
                {loggingIn && login.prompt && (
                  <form
                    className="field-group"
                    onSubmit={e => {
                      e.preventDefault();
                      void act(async () => {
                        await request('/auth/login/' + login.id + '/answer', {
                          promptId: login.prompt!.id,
                          value: answer,
                        });
                        setAnswer('');
                        setLogin(await request('/auth/login/' + login.id));
                      });
                    }}
                  >
                    <label className="apple-field">
                      <span>{login.prompt.message}</span>
                      {login.prompt.type === 'select' ? (
                        <select aria-label="认证选项" value={answer} onChange={e => setAnswer(e.target.value)}>
                          <option value="">请选择</option>
                          {login.prompt.options?.map(option => (
                            <option key={option.id} value={option.id}>
                              {option.label}
                              {option.description ? ' · ' + option.description : ''}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          aria-label="认证信息"
                          type={login.prompt.type === 'secret' || login.prompt.type === 'manual_code' ? 'password' : 'text'}
                          autoComplete="off"
                          placeholder={login.prompt.placeholder}
                          value={answer}
                          onChange={e => setAnswer(e.target.value)}
                        />
                      )}
                    </label>
                    <div className="settings-actions">
                      <button className="btn-primary" disabled={busy || !answer.trim()} type="submit">
                        继续认证
                      </button>
                    </div>
                  </form>
                )}
                {loggingIn && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{marginTop: 10}}
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await request('/auth/login/' + login.id + '/cancel', {});
                      })
                    }
                  >
                    取消登录
                  </button>
                )}
                {login.status === 'completed' && <p className="field-hint">可点击下方「获取模型目录」刷新可用模型。</p>}
              </div>
            )}

            <div className="field-group">
              <label className="apple-field">
                <span>选择模型</span>
                <select
                  aria-label="ChatGPT 模型"
                  disabled={disabled}
                  value={model}
                  onChange={e => setModel(e.target.value)}
                >
                  <option value="">请选择模型</option>
                  {catalog?.chatgpt.models.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name || m.id}
                      {m.name !== m.id ? ' · ' + m.id : ''}
                    </option>
                  ))}
                </select>
              </label>

              {selectedModel && (
                <p className="field-hint tabular-nums">
                  上下文窗口 {selectedModel.contextWindow.toLocaleString()} tokens · 最大输出{' '}
                  {selectedModel.maxTokens.toLocaleString()} tokens
                </p>
              )}

              <div className="settings-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={disabled}
                  onClick={() =>
                    void act(async () => {
                      setCatalog(await request('/models/refresh', {provider: CHATGPT}));
                      setNotice('ChatGPT 模型目录已更新');
                    })
                  }
                >
                  获取模型目录
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={disabled || !model || !catalog?.chatgpt.configured}
                  onClick={() =>
                    void act(async () => {
                      setNotice('');
                      const result = await request('/models/test', draft());
                      setNotice(`连接成功 · ${result.model} · ${result.latencyMs} ms`);
                    })
                  }
                >
                  测试连通
                </button>
              </div>
              <p className="field-hint">测试 ChatGPT 会发送一条极短探测请求，不读取任何 Word 文档内容。</p>
            </div>
          </>
        ) : (
          <div className="field-group">
            {!!catalog?.connections.length && (
              <div className="settings-card" style={{marginTop: 0}}>
                <div className="settings-row-between">
                  <label className="apple-field" style={{flex: 1}}>
                    <span>已保存的连接</span>
                    <select
                      aria-label="已保存的连接"
                      disabled={disabled}
                      value={catalog.connections.some(c => c.id === provider) ? provider : ''}
                      onChange={e => chooseConnection(e.target.value)}
                    >
                      <option value="">＋ 新建第三方连接</option>
                      {catalog.connections.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.id}（{c.baseUrl}）
                        </option>
                      ))}
                    </select>
                  </label>
                  {savedConnection && (
                    <div className="settings-actions" style={{marginTop: 20}}>
                      {confirmRemove === savedConnection.id ? (
                        <>
                          <button
                            type="button"
                            className="session-confirm-btn"
                            disabled={disabled}
                            onClick={() => void removeConnection(savedConnection.id)}
                          >
                            确认删除
                          </button>
                          <button
                            type="button"
                            className="session-cancel-btn"
                            disabled={disabled}
                            onClick={() => setConfirmRemove(null)}
                          >
                            取消
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={disabled}
                          onClick={() => setConfirmRemove(savedConnection.id)}
                        >
                          删除此连接
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            <fieldset disabled={disabled} className="connection-fields">
              <label className="apple-field">
                <span>连接名称</span>
                <input
                  value={provider}
                  onChange={e => setProvider(e.target.value)}
                  placeholder="例如 deepseek / openrouter / local-vllm"
                />
              </label>

              <label className="apple-field">
                <span>接口基础地址（Base URL）</span>
                <input
                  value={baseUrl}
                  onChange={e => setBaseUrl(e.target.value)}
                  placeholder="https://api.example.com/v1"
                />
                <small className="field-hint">保留服务商要求的 `/v1` 等版本前缀，不要包含 `/chat/completions` 或 `/models`。</small>
              </label>

              <label className="apple-field">
                <span>接口协议</span>
                <select value={api} onChange={e => setApi(e.target.value)}>
                  <option value="openai-completions">OpenAI Chat Completions</option>
                  <option value="openai-responses">OpenAI Responses</option>
                  <option value="anthropic-messages">Anthropic Messages</option>
                </select>
              </label>

              <label className="apple-field">
                <span>API Key</span>
                <input
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={e => setKey(e.target.value)}
                  placeholder={usingSaved ? '已保存本机加密密钥（留空则沿用）' : '输入接口密钥'}
                />
              </label>
            </fieldset>

            <div className="settings-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={disabled || !provider.trim() || !baseUrl.trim()}
                onClick={() =>
                  void act(async () => {
                    setConnected(false);
                    setDiscovered([]);
                    setModel('');
                    setNotice('');
                    const result = await request('/models/test', draft());
                    setConnected(true);
                    setNotice(`连接成功 · ${result.latencyMs} ms，请继续获取模型目录`);
                  })
                }
              >
                {connected ? <Check size={13} style={{marginRight: 4}} /> : null}
                1. 测试连通
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={disabled || !connected}
                onClick={() =>
                  void act(async () => {
                    setDiscovered([]);
                    setModel('');
                    const data = await request('/models/discover', draft());
                    setDiscovered(data.models);
                    setNotice(
                      data.models.length
                        ? `已获取 ${data.models.length} 个模型，请在下方选择模型`
                        : '供应商未返回可用于文档助手的聊天模型'
                    );
                  })
                }
              >
                {discovered.length > 0 ? <Check size={13} style={{marginRight: 4}} /> : null}
                2. 获取模型目录
              </button>
            </div>

            {(usingSaved || discovered.length > 0) && (
              <label className="apple-field">
                <span>选择模型</span>
                <select
                  aria-label="接口返回的模型"
                  disabled={disabled}
                  value={model}
                  onChange={e => setModel(e.target.value)}
                >
                  <option value="">请选择模型</option>
                  {(discovered.length ? discovered : savedConnection?.models ?? []).map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {discovered.find(m => m.id === model) && (
              <p className="field-hint tabular-nums">
                {(() => {
                  const m = discovered.find(m => m.id === model)!;
                  return (
                    [
                      m.contextWindow ? `上下文 ${m.contextWindow.toLocaleString()} tokens` : '',
                      m.maxTokens ? `最大输出 ${m.maxTokens.toLocaleString()} tokens` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || '使用接口默认模型配置'
                  );
                })()}
                。未提供的参数自动采用 pi 默认值。
              </p>
            )}
          </div>
        )}

        {notice && (
          <div className="connection-notice" role="status">
            {notice}
          </div>
        )}

        <footer className="modal-footer">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void dismiss()}>
            取消
          </button>
          <button type="button" className="btn-primary" disabled={!canSave} onClick={() => void save()}>
            {busy ? '正在保存…' : '保存模型选择'}
          </button>
        </footer>
      </section>
    </div>
  );
}
