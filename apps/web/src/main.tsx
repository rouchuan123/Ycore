import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileSearch,
  FileText,
  ListChecks,
  Loader2,
  MessageSquare,
  Monitor,
  Moon,
  PanelLeft,
  Paperclip,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import './style.css';
import {Markdown} from './Markdown';
import {ModelSettings} from './ModelSettings';
import {ContextStats} from './ContextStats';
import {CommandPalette, type CommandOption} from './CommandPalette';
import {ToastViewport, useToasts} from './Toast';

type Requirements = {id: string; name: string};
type Message = {role: string; content: string; download?: {id: string; name: string}};
type Session = {
  id: string;
  title: string;
  editMode?: 'review' | 'direct';
  fullAccess?: boolean;
  documentId?: string;
  documentName?: string;
  lastRun?: {status: string; error?: string};
  requirements?: Requirements;
  messages: Message[];
};
type Document = {
  document_id: string;
  name: string;
  path: string | null;
  saved: boolean;
  read_only: boolean;
  visible?: boolean;
};
type RunEvent = {id: number; type: string; data: any};
type InspectorView = 'selection' | 'body' | 'checks';
type ThemePref = 'system' | 'light' | 'dark';

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch('/api' + path, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || data.message || '请求失败');
  return data;
}

const TOOL_LABELS: Record<string, string> = {
  word_read_format_map: '定位排版范围',
  word_read_format_differences: '查看排版差异',
  word_read_page_numbers: '检查页码',
  word_set_page_numbers: '设置页码',
  word_audit_format: '按规范审查排版',
  word_apply_format_plan: '应用排版差异',
  word_read_structure: '读取文档结构',
  word_prepare_format_batch: '准备批量排版',
  word_inspect_format_batch: '核对批量范围',
  word_apply_format_batch: '批量设置格式',
  word_search_content: '检索文档',
  word_read_section: '读取章节',
  context_plan_review: '规划全文检查',
  context_record_review: '记录章节分析',
  context_review_status: '核对全文覆盖',
  context_task_state: '记录任务进度',
  context_read_evidence: '展开历史证据',
  context_resume_review: '恢复全文检查',
  word_read_page_layout: '读取页面设置',
  word_set_page_margins: '设置页边距',
  word_set_paragraph_spacing: '设置行距与段间距',
  word_read_header_footer: '读取页眉页脚',
  word_set_header_footer: '设置页眉页脚',
  word_insert_image: '插入图片',
  word_list_tables_of_contents: '读取目录',
  word_update_table_of_contents: '更新目录',
  word_edit_table_structure: '增删表格行列',
  word_merge_table_cells: '合并单元格',
  word_replace_text: '替换文字',
  word_insert_text: '插入文字',
  word_delete_range: '删除文字',
  word_find_text: '定位原文',
  word_read_content: '读取正文',
  word_get_document_info: '读取文档状态',
  word_get_selection: '读取当前选区',
  word_apply_style: '应用样式',
  word_set_format: '设置格式',
  word_add_comment: '添加批注',
  word_insert_table: '插入表格',
  word_save_document: '保存文档',
  word_export_pdf: '导出 PDF',
  word_review_revisions: '处理修订',
};

function toolLabel(name: string) {
  return TOOL_LABELS[name] || name;
}

const WELCOME_SUGGESTIONS = [
  {
    title: '提炼当前选区要点',
    hint: '总结 Word 中已选中文本的核心论点与结构',
    prompt: '总结我当前选中的内容，提炼核心论点与待完善之处。',
  },
  {
    title: '梳理整篇文档结构',
    hint: '读取章节标题大纲，检查层次逻辑是否清晰',
    prompt: '梳理这份文档的章节结构，并指出标题层级或逻辑衔接上的问题。',
  },
  {
    title: '润色为严谨学术表达',
    hint: '保留原文事实与限定条件，优化选中段落措辞',
    prompt: '将我当前选中的段落润色为清晰、严谨的学术书面表达，保留原意与数据。',
  },
];

function applyThemeToDom(pref: ThemePref) {
  const dark =
    pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.themePref = pref;
}

function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [active, setActive] = useState<Session | null>(null);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState<any>({});
  const [running, setRunning] = useState(false);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [answer, setAnswer] = useState('');
  const [metrics, setMetrics] = useState<any>(null);
  const [task, setTask] = useState<any>(null);
  const [context, setContext] = useState<any>(null);
  const [contextBusy, setContextBusy] = useState(false);
  const [settings, setSettings] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebar, setSidebar] = useState(() => window.innerWidth > 720);
  const [approval, setApproval] = useState<any>(null);
  const [runId, setRunId] = useState('');
  const [stopping, setStopping] = useState(false);
  const [editMode, setEditMode] = useState<'review' | 'direct'>('review');
  const [fullAccess, setFullAccess] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [refreshingDocs, setRefreshingDocs] = useState(false);
  const [docMenuOpen, setDocMenuOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [activityOpen, setActivityOpen] = useState(true);
  const [copiedMsgIdx, setCopiedMsgIdx] = useState<number | null>(null);
  const [stickToBottom, setStickToBottom] = useState(true);
  const [theme, setTheme] = useState<ThemePref>(() => {
    try {
      return (localStorage.getItem('ycore-theme') as ThemePref) || 'system';
    } catch {
      return 'system';
    }
  });

  const {toasts, push: pushToast, dismiss: dismissToast} = useToasts();

  const stream = useRef<EventSource | null>(null);
  const conversationRef = useRef<HTMLElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const docMenuRef = useRef<HTMLDivElement>(null);
  const lastEvent = useRef(0);
  const recoveryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sending = useRef(false);

  // Sync theme & system media query listener
  useEffect(() => {
    applyThemeToDom(theme);
    try {
      localStorage.setItem('ycore-theme', theme);
    } catch {}
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (theme === 'system') applyThemeToDom('system');
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);

  const cycleTheme = useCallback(() => {
    setTheme(prev => (prev === 'system' ? 'light' : prev === 'light' ? 'dark' : 'system'));
  }, []);

  // Auto-resize composer textarea smoothly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [draft]);

  // Load persisted context metrics & coverage for active session
  useEffect(() => {
    let alive = true;
    setMetrics(null);
    setTask(null);
    if (active?.id) {
      void api('/sessions/' + active.id + '/context-state')
        .then(c => {
          if (alive) {
            setMetrics(c.metrics);
            setTask(c.task);
          }
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [active?.id]);

  // Auto-open activity timeline while running
  useEffect(() => {
    if (running) setActivityOpen(true);
  }, [running]);

  const report = useCallback(
    (e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      pushToast('error', '操作遇到问题', msg);
    },
    [pushToast]
  );

  async function refresh() {
    try {
      const [s, t] = await Promise.all([api('/sessions'), api('/status')]);
      setSessions(s.sessions);
      setStatus(t);
      if (!active && s.sessions.length) await select(s.sessions[0].id);
    } catch (e) {
      report(e);
    }
  }

  async function refreshDocs(notify = false) {
    setRefreshingDocs(true);
    try {
      const d = await api('/documents');
      const list: Document[] = d.documents || [];
      setDocuments(list);
      if (notify) {
        const visibleCount = list.filter(x => x.visible !== false).length;
        pushToast(
          'info',
          '已刷新 Word 文档列表',
          visibleCount ? `当前发现 ${visibleCount} 份打开的文档` : '当前未检测到打开的 Word 文档'
        );
      }
    } catch (e) {
      setDocuments([]);
      if (notify) report(e);
    } finally {
      setTimeout(() => setRefreshingDocs(false), 260);
    }
  }

  async function select(id: string) {
    if (running) return;
    try {
      const s = await api('/sessions/' + id);
      setActive(s);
      setConfirmDeleteId(null);
      setMetrics(null);
      setTask(null);
      setEditMode(s.editMode ?? 'review');
      setFullAccess(s.fullAccess === true);
      setContext(null);
      setEvents([]);
      setAnswer('');
      setApproval(null);
      setStickToBottom(true);
      setError(s.lastRun?.status === 'interrupted' ? s.lastRun.error || '上次任务中断，请检查 Word' : '');
      if (window.innerWidth <= 720) setSidebar(false);
      if (s.activeRun) connect(s.activeRun, s.id);
    } catch (e) {
      report(e);
    }
  }

  async function create() {
    if (running || deleting) return;
    try {
      const s = await api('/sessions', 'POST', {});
      setSessions(v => [s, ...v]);
      setActive(s);
      setConfirmDeleteId(null);
      setEditMode('review');
      setMetrics(null);
      setTask(null);
      setFullAccess(false);
      setContext(null);
      setEvents([]);
      setAnswer('');
      setError('');
      setStickToBottom(true);
      if (window.innerWidth <= 720) setSidebar(false);
      requestAnimationFrame(() => textareaRef.current?.focus());
    } catch (e) {
      report(e);
    }
  }

  async function removeSession(session: Session) {
    if (running || deleting || sending.current) return;
    setDeleting(session.id);
    setConfirmDeleteId(null);
    try {
      await api('/sessions/' + session.id, 'DELETE');
      const remaining = sessions.filter(s => s.id !== session.id);
      setSessions(remaining);
      pushToast('success', '会话已删除', session.title || '新的文档会话');
      if (active?.id === session.id) {
        stream.current?.close();
        stream.current = null;
        if (recoveryTimer.current) clearTimeout(recoveryTimer.current);
        setActive(null);
        setEvents([]);
        setAnswer('');
        setContext(null);
        setApproval(null);
        setDraft('');
        setRunId('');
        setError('');
        if (remaining.length) await select(remaining[0].id);
      }
    } catch (e) {
      report(e);
    } finally {
      setDeleting(null);
    }
  }

  useEffect(() => {
    void refresh();
    void refreshDocs();
    return () => {
      stream.current?.close();
      if (recoveryTimer.current) clearTimeout(recoveryTimer.current);
    };
  }, []);

  // Smart auto-scroll when user hasn't scrolled away
  useEffect(() => {
    if (!stickToBottom) return;
    bottom.current?.scrollIntoView({behavior: running ? 'auto' : 'smooth'});
  }, [answer, events.length, active?.messages.length, stickToBottom, running]);

  function handleConversationScroll() {
    const el = conversationRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setStickToBottom(distanceFromBottom < 72);
  }

  function scrollToBottom() {
    setStickToBottom(true);
    bottom.current?.scrollIntoView({behavior: 'smooth'});
  }

  function connect(id: string, sessionId: string) {
    stream.current?.close();
    if (recoveryTimer.current) clearTimeout(recoveryTimer.current);
    setStopping(false);
    lastEvent.current = 0;
    setRunId(id);
    setRunning(true);
    const source = new EventSource('/api/runs/' + id + '/events');
    stream.current = source;

    source.onmessage = async event => {
      if (stream.current !== source) return;
      const entry: RunEvent = JSON.parse(event.data);
      if (entry.id <= lastEvent.current) return;
      lastEvent.current = entry.id;
      setEvents(v => [...v, entry]);
      if (entry.type === 'run.stopping') setStopping(true);
      if (entry.type === 'context.metrics') setMetrics(entry.data);
      if (entry.type === 'context.task') setTask(entry.data);
      if (entry.type === 'assistant.delta') setAnswer(v => v + entry.data.text);
      if (entry.type === 'approval.requested') setApproval(entry.data);
      if (entry.type === 'approval.resolved') {
        setApproval((current: any) => (current?.id === entry.data.id ? null : current));
      }
      if (['run.completed', 'run.failed', 'run.stopped'].includes(entry.type)) {
        source.close();
        setRunning(false);
        setStopping(false);
        setApproval(null);
        void refreshDocs();
        if (recoveryTimer.current) clearTimeout(recoveryTimer.current);
        if (entry.data.error) setError(entry.data.error);
        try {
          const s = await api('/sessions/' + entry.data.sessionId);
          setActive(s);
          setAnswer('');
          setSessions(v => v.map(x => (x.id === s.id ? s : x)));
        } catch (e) {
          report(e);
        }
      }
    };

    const recover = async () => {
      if (stream.current !== source) return;
      try {
        const recovered = await api('/sessions/' + sessionId);
        if (stream.current !== source) return;
        if (recovered.activeRun === id) {
          recoveryTimer.current = setTimeout(recover, 2000);
          return;
        }
        source.close();
        setRunning(false);
        setStopping(false);
        setApproval(null);
        setAnswer('');
        setActive(recovered);
        setSessions(v => v.map(s => (s.id === sessionId ? recovered : s)));
        setError(recovered.lastRun?.error || '任务连接已恢复，请检查最后结果。');
        void refreshDocs();
      } catch {
        if (stream.current === source) recoveryTimer.current = setTimeout(recover, 2000);
      }
    };

    source.onopen = () => {
      if (recoveryTimer.current) clearTimeout(recoveryTimer.current);
    };
    source.onerror = () => {
      if (stream.current !== source) return;
      setError('进度连接中断，正在检查后台任务状态。');
      if (recoveryTimer.current) clearTimeout(recoveryTimer.current);
      recoveryTimer.current = setTimeout(recover, 1000);
    };
  }

  async function changeRequirements(file?: File) {
    if (running || uploading || deleting || (!active && !file)) return;
    setUploading(true);
    setError('');
    try {
      let current = active;
      if (!current) {
        current = await api('/sessions', 'POST', {});
        setSessions(items => [current!, ...items]);
        setActive(current);
      }
      const path = '/sessions/' + current!.id + '/requirements';
      let requirements: Requirements | undefined;
      if (file) {
        if (file.size > 4 * 1024 * 1024) throw new Error('排版要求文件最多 4 MB');
        const encoded = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error('无法读取文件'));
          reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
          reader.readAsDataURL(file);
        });
        requirements = await api(path, 'PUT', {name: file.name, encoded});
        pushToast('success', '已载入排版要求', file.name);
      } else {
        await api(path, 'DELETE');
        pushToast('info', '已移除排版要求');
      }
      setActive(previous => (previous?.id === current!.id ? {...previous, requirements} : previous));
    } catch (err) {
      report(err);
    } finally {
      setUploading(false);
    }
  }

  async function send(text = draft, formatRequested = false) {
    if (!text.trim() || running || deleting || uploading || sending.current) return;
    sending.current = true;
    try {
      setError('');
      setStickToBottom(true);
      let s = active;
      if (!s) {
        s = await api('/sessions', 'POST', {});
        setSessions(v => [s!, ...v]);
      }
      const result = await api('/sessions/' + s!.id + '/messages', 'POST', {
        text,
        editMode,
        fullAccess,
        formatRequested,
      });
      setActive({...s!, messages: [...s!.messages, {role: 'user', content: text}]});
      if (text === draft) setDraft('');
      setMetrics(null);
      setTask(null);
      setEvents([]);
      setAnswer('');
      connect(result.runId, s!.id);
    } catch (e) {
      report(e);
    } finally {
      sending.current = false;
    }
  }

  async function inspect(view: InspectorView) {
    if (!active) return;
    if (context?.view === view && !contextBusy) {
      setContext(null);
      return;
    }
    setContextBusy(true);
    try {
      const result = await api('/sessions/' + active.id + '/document-context?view=' + view);
      setContext({...result, view});
      setError('');
    } catch (e) {
      report(e);
    } finally {
      setContextBusy(false);
    }
  }

  async function bind(documentId: string) {
    if (!active) return;
    try {
      const updated = await api('/sessions/' + active.id + '/document', 'PUT', {documentId: documentId || null});
      setActive(updated);
      setSessions(prev => prev.map(s => (s.id === updated.id ? updated : s)));
      setContext(null);
      if (documentId && updated.documentName) {
        pushToast('success', '已绑定 Word 文档', updated.documentName);
      }
    } catch (e) {
      report(e);
    }
  }

  async function decide(approved: boolean) {
    if (!approval) return;
    try {
      await api('/approvals/' + approval.id, 'POST', {approved});
      setApproval(null);
    } catch (e) {
      report(e);
    }
  }

  // Close custom Apple document popover on outside click or Escape
  useEffect(() => {
    if (!docMenuOpen) return;
    function onDown(e: MouseEvent) {
      if (docMenuRef.current && !docMenuRef.current.contains(e.target as Node)) {
        setDocMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setDocMenuOpen(false);
    }
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [docMenuOpen]);

  // Global Apple Keyboard Shortcuts (⌘K Spotlight, ⌘B Sidebar, ⌘, Settings, ⌘Enter Approve)
  useEffect(() => {
    function onGlobalKeyDown(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!settings) setPaletteOpen(v => !v);
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebar(v => !v);
      } else if (mod && e.key === ',') {
        e.preventDefault();
        if (!paletteOpen) setSettings(true);
      } else if (mod && e.key === 'Enter' && approval) {
        e.preventDefault();
        void decide(true);
      }
    }
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [settings, paletteOpen, approval]);

  const visibleDocuments = useMemo(() => documents.filter(d => d.visible !== false), [documents]);
  const doc = useMemo(
    () => visibleDocuments.find(d => d.document_id === active?.documentId),
    [visibleDocuments, active?.documentId]
  );

  // Pair tool.started with tool.completed / tool.failed into clean timeline steps
  const toolSteps = useMemo(() => {
    const map = new Map<string, {id: number; name: string; status: 'running' | 'done' | 'failed'; error?: string}>();
    for (const ev of events) {
      if (ev.type === 'tool.started') {
        const key = ev.data.toolCallId || String(ev.id);
        map.set(key, {id: ev.id, name: ev.data.name, status: 'running'});
      } else if (ev.type === 'tool.completed') {
        const key = ev.data.toolCallId || String(ev.id);
        const existing = map.get(key);
        if (existing) existing.status = ev.data.isError ? 'failed' : 'done';
        else map.set(key, {id: ev.id, name: ev.data.name, status: ev.data.isError ? 'failed' : 'done'});
      } else if (ev.type === 'tool.failed') {
        const key = ev.data.toolCallId || String(ev.id);
        const existing = map.get(key);
        if (existing) {
          existing.status = 'failed';
          existing.error = ev.data.error;
        } else {
          map.set(key, {id: ev.id, name: ev.data.name, status: 'failed', error: ev.data.error});
        }
      }
    }
    return [...map.values()];
  }, [events]);

  const activeStep = [...toolSteps].reverse().find(s => s.status === 'running') ?? toolSteps.at(-1);

  // Build Spotlight Command Palette Options
  const commandOptions = useMemo<CommandOption[]>(() => {
    const list: CommandOption[] = [
      {
        id: 'new-session',
        group: '工作台指令',
        label: '新建文档会话',
        shortcut: 'Ctrl+N',
        keywords: 'new create session 新建 会话',
        icon: <Plus size={15} />,
        disabled: running || uploading || !!deleting,
        onSelect: () => void create(),
      },
      {
        id: 'refresh-docs',
        group: '工作台指令',
        label: '刷新已打开的 Word 文档',
        keywords: 'refresh word document 刷新 文档',
        icon: <RefreshCw size={15} />,
        onSelect: () => void refreshDocs(true),
      },
      {
        id: 'toggle-edit-mode',
        group: '工作台指令',
        label: editMode === 'review' ? '切换为「副本交付模式」' : '切换为「Word 修订模式」',
        subtitle: editMode === 'review' ? '当前：保留原生修订' : '当前：独立副本编辑并生成 DOCX',
        keywords: 'mode review direct 修订 副本 模式',
        icon: <PenLine size={15} />,
        disabled: running,
        onSelect: () => {
          const next = editMode === 'review' ? 'direct' : 'review';
          setEditMode(next);
          pushToast('info', next === 'review' ? '已开启修订模式' : '已切换为副本模式');
        },
      },
      {
        id: 'toggle-full-access',
        group: '工作台指令',
        label: fullAccess ? '关闭「完全访问权限」（恢复逐次确认）' : '开启「完全访问权限」（自动允许工具写入）',
        keywords: 'approval permission access 权限 审批 确认',
        icon: <ShieldCheck size={15} />,
        disabled: running,
        onSelect: () => {
          setFullAccess(v => {
            pushToast('info', !v ? '已开启完全访问权限' : '已恢复逐次修改确认');
            return !v;
          });
        },
      },
      {
        id: 'open-settings',
        group: '工作台指令',
        label: '打开模型与连接设置',
        subtitle: status.model || '尚未配置模型',
        shortcut: 'Ctrl+,',
        keywords: 'model settings api key chatgpt 模型 设置 连接',
        icon: <Settings size={15} />,
        onSelect: () => setSettings(true),
      },
      {
        id: 'cycle-theme',
        group: '工作台指令',
        label: '切换界面外观（浅色 / 深色 / 跟随系统）',
        subtitle: theme === 'system' ? '当前：跟随系统' : theme === 'dark' ? '当前：深色' : '当前：浅色',
        keywords: 'theme dark light appearance 深色 浅色 外观 主题',
        icon: theme === 'dark' ? <Moon size={15} /> : theme === 'light' ? <Sun size={15} /> : <Monitor size={15} />,
        onSelect: cycleTheme,
      },
    ];

    if (doc && !running) {
      list.push(
        {
          id: 'inspect-selection',
          group: '当前文档检视',
          label: '读取当前 Word 选区',
          subtitle: doc.name,
          keywords: 'selection 选区 读取',
          icon: <FileSearch size={15} />,
          onSelect: () => void inspect('selection'),
        },
        {
          id: 'inspect-body',
          group: '当前文档检视',
          label: '预览文档正文',
          subtitle: doc.name,
          keywords: 'body preview 正文 预览',
          icon: <BookOpen size={15} />,
          onSelect: () => void inspect('body'),
        },
        {
          id: 'inspect-checks',
          group: '当前文档检视',
          label: '检查正文标题层级与修订计数',
          subtitle: doc.name,
          keywords: 'heading check 标题 层级 检查',
          icon: <ListChecks size={15} />,
          onSelect: () => void inspect('checks'),
        }
      );
      if (active?.requirements) {
        list.push({
          id: 'run-format-audit',
          group: '当前文档检视',
          label: '按已上传规范检查并修改排版',
          subtitle: active.requirements.name,
          keywords: 'format requirements 排版 规范 审查',
          icon: <Sparkles size={15} />,
          onSelect: () =>
            void send(
              '请按上传的排版规范审查当前文档，修改可处理的排版差异，并列出需要我决定或复核的项目。',
              true
            ),
        });
      }
    }

    if (active && !running) {
      for (const d of visibleDocuments) {
        list.push({
          id: 'doc-' + d.document_id,
          group: '绑定打开的 Word 文档',
          label: d.name,
          subtitle: !d.path ? '未落盘草稿' : d.saved ? '已保存' : '含未保存修改',
          keywords: `bind word document 绑定 ${d.name}`,
          icon: <FileText size={15} />,
          active: active.documentId === d.document_id,
          onSelect: () => void bind(d.document_id),
        });
      }
    }

    if (!running) {
      for (const s of sessions) {
        list.push({
          id: 'session-' + s.id,
          group: '切换会话',
          label: s.title || '新的文档会话',
          subtitle: s.documentName || undefined,
          keywords: `session 会话 ${s.title} ${s.documentName ?? ''}`,
          icon: <MessageSquare size={15} />,
          active: active?.id === s.id,
          onSelect: () => void select(s.id),
        });
      }
    }

    return list;
  }, [
    running,
    uploading,
    deleting,
    editMode,
    fullAccess,
    status.model,
    theme,
    doc,
    active,
    visibleDocuments,
    sessions,
    cycleTheme,
  ]);

  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;
  const themeLabel = theme === 'dark' ? '深色' : theme === 'light' ? '浅色' : '自动';

  const inspectorTabIndex = context?.view === 'body' ? 1 : context?.view === 'checks' ? 2 : 0;

  return (
    <div className={'shell ' + (!sidebar ? 'collapsed' : '')}>
      {sidebar && <div className="mobile-scrim" onClick={() => setSidebar(false)} aria-hidden="true" />}

      <aside className="sidebar" aria-hidden={!sidebar}>
        <div className="sidebar-top">
          <div className="brand">
            <span className="brandmark">Y</span>
            <div className="brand-copy">
              <span className="brand-title">YCore</span>
              <span className="brand-sub">文档工作台</span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="隐藏侧栏"
            title="隐藏侧栏 (Ctrl+B)"
            onClick={() => setSidebar(false)}
          >
            <PanelLeft size={17} />
          </button>
        </div>

        <div className="sidebar-actions">
          <button
            type="button"
            className="new-session-btn"
            disabled={running || uploading || !!deleting}
            onClick={() => void create()}
          >
            <Plus size={16} />
            <span>新建会话</span>
          </button>
          <button
            type="button"
            className="spotlight-trigger"
            onClick={() => setPaletteOpen(true)}
            aria-label="打开快捷指令面板"
          >
            <Search size={14} />
            <span>搜索或快捷指令…</span>
            <kbd className="kbd-pill">⌘K</kbd>
          </button>
        </div>

        <div className="section-label">
          <span>最近会话</span>
          {sessions.length > 0 && <span className="tabular-nums">{sessions.length}</span>}
        </div>

        <nav className="session-nav" aria-label="最近会话">
          {sessions.length === 0 ? (
            <div className="session-empty">暂无会话，点击上方新建开始协作</div>
          ) : (
            sessions.map(s => {
              const isSelected = active?.id === s.id;
              const confirming = confirmDeleteId === s.id;
              return (
                <div key={s.id} className={'session-row ' + (isSelected ? 'selected' : '')}>
                  <button
                    type="button"
                    disabled={running || uploading || !!deleting}
                    className="session-btn"
                    title={s.title || '新的文档会话'}
                    aria-current={isSelected ? 'page' : undefined}
                    onClick={() => void select(s.id)}
                  >
                    <MessageSquare size={15} className="session-icon" />
                    <span className="session-meta">
                      <span className="session-title">{s.title || '新的文档会话'}</span>
                      {s.documentName && <span className="session-doc-hint">{s.documentName}</span>}
                    </span>
                  </button>

                  {confirming ? (
                    <div className="session-confirm-actions">
                      <button
                        type="button"
                        className="session-confirm-btn"
                        disabled={running || !!deleting}
                        onClick={() => void removeSession(s)}
                      >
                        删除
                      </button>
                      <button
                        type="button"
                        className="session-cancel-btn"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="session-delete"
                      disabled={running || !!deleting}
                      aria-label={'删除会话：' + (s.title || '新的文档会话')}
                      title="删除会话"
                      onClick={() => setConfirmDeleteId(s.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="privacy-row">
            <span className="local-pill" title="原文读写直接连接本机正在运行的 Microsoft Word">
              <span className="status-dot" />
              <span>本机 Word 实时协同</span>
            </span>
            <button
              type="button"
              className="theme-cycle-btn"
              onClick={cycleTheme}
              title="切换浅色 / 深色 / 跟随系统外观"
              aria-label="切换界面外观"
            >
              <ThemeIcon size={13} />
              <span>{themeLabel}</span>
            </button>
          </div>
          <button type="button" className="settings-trigger-btn" onClick={() => setSettings(true)}>
            <Settings size={16} />
            <span>模型与连接设置</span>
          </button>
        </div>
      </aside>

      <main className="workspace-main">
        <header className="top-header">
          {!sidebar && (
            <button
              type="button"
              className="icon-btn"
              aria-label="显示侧栏"
              title="显示侧栏 (Ctrl+B)"
              onClick={() => setSidebar(true)}
            >
              <PanelLeft size={18} />
            </button>
          )}
          <div className="header-title-group">
            <h1>{active?.title || '文档协作空间'}</h1>
            {running && (
              <span className="running-chip" role="status">
                <span className="running-chip-dot" />
                <span>{stopping ? '正在停止' : activeStep ? toolLabel(activeStep.name) : '思考中'}</span>
              </span>
            )}
          </div>

          <div className="header-right">
            <button
              type="button"
              className="icon-btn"
              aria-label="快捷指令面板"
              title="快捷指令 (⌘K / Ctrl+K)"
              onClick={() => setPaletteOpen(true)}
            >
              <Search size={16} />
            </button>
            <button
              type="button"
              className="model-pill"
              onClick={() => setSettings(true)}
              title="点击配置或切换模型"
            >
              <span className={'status-dot ' + (status.model ? '' : 'warning')} />
              <span>{status.model || '尚未配置模型'}</span>
            </button>
          </div>
        </header>

        <div className="doc-toolbar-wrap">
          <div className="doc-toolbar">
            <div className="doc-selector-group">
              <span className="doc-icon-badge">
                <FileText size={15} />
              </span>
              <div className="doc-select-box" ref={docMenuRef}>
                <button
                  id="document"
                  type="button"
                  className="doc-picker-trigger"
                  aria-label="当前文档"
                  aria-haspopup="listbox"
                  aria-expanded={docMenuOpen}
                  disabled={!active || running || uploading || !!deleting}
                  onClick={() => setDocMenuOpen(v => !v)}
                >
                  <span className={'doc-picker-label ' + (doc ? '' : 'muted')}>
                    {doc
                      ? doc.name
                      : active?.documentName && !active.documentId
                        ? '请重新绑定：' + active.documentName
                        : active
                          ? visibleDocuments.length
                            ? '选择已打开的 Word 文档…'
                            : '在 Word 中打开文档后点击右侧刷新'
                          : '新建或选择会话后绑定 Word 文档'}
                  </span>
                  <ChevronDown size={14} className="doc-picker-chevron" />
                </button>

                {docMenuOpen && (
                  <div className="doc-popover" role="listbox" aria-label="已打开的 Word 文档">
                    {visibleDocuments.length === 0 ? (
                      <div className="doc-popover-empty">
                        当前未检测到打开的 Word 文档。请先在桌面 Microsoft Word 中打开目标文档，然后点击右侧刷新按钮。
                      </div>
                    ) : (
                      <>
                        {active?.documentId && (
                          <button
                            type="button"
                            role="option"
                            aria-selected={false}
                            className="doc-popover-item"
                            onClick={() => {
                              setDocMenuOpen(false);
                              void bind('');
                            }}
                          >
                            <X size={14} />
                            <span className="doc-popover-meta">
                              <span className="doc-popover-name">解除当前文档绑定</span>
                            </span>
                          </button>
                        )}
                        {visibleDocuments.map(d => {
                          const selected = active?.documentId === d.document_id;
                          return (
                            <button
                              key={d.document_id}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              className={'doc-popover-item ' + (selected ? 'selected' : '')}
                              onClick={() => {
                                setDocMenuOpen(false);
                                void bind(d.document_id);
                              }}
                            >
                              <FileText size={15} />
                              <span className="doc-popover-meta">
                                <span className="doc-popover-name">{d.name}</span>
                                <span className="doc-popover-sub">
                                  {!d.path ? '未保存到磁盘' : d.saved ? '已保存' : '含未保存修改'}
                                  {d.path ? ` · ${d.path}` : ''}
                                </span>
                              </span>
                              {selected && <Check size={14} />}
                            </button>
                          );
                        })}
                      </>
                    )}
                  </div>
                )}
              </div>
              {doc && (
                <span className="save-badge" title={doc.path ?? '尚未保存到磁盘'}>
                  <span className={'status-dot ' + (!doc.path || !doc.saved ? 'warning' : '')} />
                  <span>{!doc.path ? '未落盘草稿' : doc.saved ? '已保存' : '含未保存修改'}</span>
                </span>
              )}
              <button
                type="button"
                className="icon-btn"
                title="刷新打开的文档"
                aria-label="刷新打开的文档"
                onClick={() => void refreshDocs(true)}
              >
                <RefreshCw size={15} className={refreshingDocs ? 'spinning' : ''} />
              </button>
            </div>

            <div className="doc-inspector-pills">
              <button
                type="button"
                className={'inspector-pill ' + (context?.view === 'selection' ? 'active' : '')}
                disabled={!doc || contextBusy || running}
                onClick={() => void inspect('selection')}
              >
                读取选区
              </button>
              <button
                type="button"
                className={'inspector-pill ' + (context?.view === 'body' ? 'active' : '')}
                disabled={!doc || contextBusy || running}
                onClick={() => void inspect('body')}
              >
                预览正文
              </button>
              <button
                type="button"
                className={'inspector-pill ' + (context?.view === 'checks' ? 'active' : '')}
                disabled={!doc || contextBusy || running}
                onClick={() => void inspect('checks')}
              >
                检查标题层级
              </button>
              {contextBusy && <Loader2 size={14} className="spinning" style={{marginLeft: 4, color: 'var(--accent)'}} />}
            </div>
          </div>
        </div>

        {error && (
          <div className="inline-alert-wrap">
            <div role="alert" className="inline-alert">
              <AlertCircle size={16} />
              <span>{error}</span>
              <button type="button" className="icon-btn" aria-label="关闭提示" onClick={() => setError('')}>
                <X size={15} />
              </button>
            </div>
          </div>
        )}

        <div className={'workspace-stage ' + (context ? 'inspector-open' : '')}>
          <div className="conversation-column">
            <section className="conversation" ref={conversationRef} onScroll={handleConversationScroll}>
              {!active?.messages.length && !running ? (
                <div className="welcome">
                  <div className="welcome-glyph">
                    <FileSearch size={26} strokeWidth={1.75} />
                  </div>
                  <span className="eyebrow">与文档一起思考</span>
                  <h2>把精力留给内容。</h2>
                  <p>
                    在 Microsoft Word 中打开文稿，绑定至当前空间即可开始协作。
                    <br />
                    从理解局部选区，到完成一次有依据的审阅与排版。
                  </p>
                  <div className="suggestions-grid">
                    {WELCOME_SUGGESTIONS.map(item => (
                      <button
                        key={item.title}
                        type="button"
                        className="suggestion-card"
                        onClick={() => {
                          setDraft(item.prompt);
                          textareaRef.current?.focus();
                        }}
                      >
                        <strong>{item.title}</strong>
                        <small>{item.hint}</small>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="messages">
                  {active?.messages.map((m, i) =>
                    m.role === 'user' ? (
                      <article key={i} className="message user">
                        <div className="user-bubble">{m.content}</div>
                      </article>
                    ) : (
                      <article key={i} className="message assistant">
                        <div className="assistant-mark">Y</div>
                        <div className="assistant-body">
                          <div className="assistant-header">
                            <strong>YCore</strong>
                            <div className="msg-actions">
                              <button
                                type="button"
                                className="msg-action-btn"
                                aria-label="复制回答"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(m.content).then(() => {
                                    setCopiedMsgIdx(i);
                                    setTimeout(() => setCopiedMsgIdx(curr => (curr === i ? null : curr)), 1600);
                                  });
                                }}
                              >
                                {copiedMsgIdx === i ? <Check size={12} /> : <Copy size={12} />}
                                <span>{copiedMsgIdx === i ? '已复制' : '复制'}</span>
                              </button>
                            </div>
                          </div>
                          <div className="message-text">
                            <Markdown text={m.content} />
                            {m.download && (
                              <a
                                className="document-download-card"
                                href={'/api/sessions/' + active?.id + '/downloads/' + m.download.id}
                                download={m.download.name}
                              >
                                <span className="download-card-icon">
                                  <Download size={17} />
                                </span>
                                <span className="download-card-meta">
                                  <strong>下载 {m.download.name}</strong>
                                  <small>独立副本已完成编辑 · 原文档保持未改动状态</small>
                                </span>
                              </a>
                            )}
                          </div>
                        </div>
                      </article>
                    )
                  )}

                  {toolSteps.length > 0 && (
                    <div className={'activity-card ' + (activityOpen ? 'open' : '')}>
                      <button
                        type="button"
                        className="activity-summary"
                        aria-expanded={activityOpen}
                        onClick={() => setActivityOpen(v => !v)}
                      >
                        {running ? (
                          <Loader2 size={14} className="spinning" style={{color: 'var(--accent)'}} />
                        ) : (
                          <Check size={14} style={{color: 'var(--success)'}} />
                        )}
                        <span>
                          执行过程 · {toolSteps.length} 次工具调用
                          {activeStep ? ` · ${toolLabel(activeStep.name)}` : ''}
                        </span>
                        <ChevronRight size={14} className="activity-chevron" />
                      </button>
                      <div className="activity-collapse">
                        <div className="activity-collapse-inner">
                          <div className="activity-steps">
                            {toolSteps.map(step => (
                              <div key={step.id} className="activity-step">
                                <span className={`step-badge ${step.status}`}>
                                  {step.status === 'done' ? (
                                    <Check size={11} />
                                  ) : step.status === 'failed' ? (
                                    <X size={11} />
                                  ) : (
                                    <Loader2 size={11} className="spinning" />
                                  )}
                                </span>
                                <span>
                                  {toolLabel(step.name)}
                                  {step.status === 'done' ? ' · 已返回' : ''}
                                </span>
                                {step.error && <span className="step-error">{step.error}</span>}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {answer && (
                    <article className="message assistant">
                      <div className="assistant-mark">Y</div>
                      <div className="assistant-body">
                        <div className="assistant-header">
                          <strong>YCore</strong>
                        </div>
                        <div className="message-text">
                          <Markdown text={answer} />
                          {running && <span className="streaming-cursor" aria-hidden="true" />}
                        </div>
                      </div>
                    </article>
                  )}

                  <div ref={bottom} />
                </div>
              )}
            </section>

            {!stickToBottom && (active?.messages.length || answer) && (
              <button type="button" className="scroll-bottom-pill" onClick={scrollToBottom}>
                <ArrowDown size={13} />
                <span>回到底部</span>
              </button>
            )}

            <footer className="composer-area">
              <ContextStats metrics={metrics} task={task} />

              {approval && (
                <div className="approval-card" role="region" aria-label="修改确认">
                  <div className="approval-top">
                    <div className="approval-title-group">
                      <span className="approval-badge-icon">
                        <ShieldCheck size={16} />
                      </span>
                      <div>
                        <strong>允许修改文档？</strong>
                        <small>
                          {doc?.name || '当前绑定文档'} · {toolLabel(approval.name)}
                        </small>
                      </div>
                    </div>
                    <kbd className="kbd-pill">⌘Enter 允许</kbd>
                  </div>

                  {(typeof approval.arguments.expected_text === 'string' ||
                    typeof approval.arguments.text === 'string') && (
                    <div className="diff-grid">
                      {typeof approval.arguments.expected_text === 'string' && (
                        <div className="change-preview diff-old">
                          <span>原文</span>
                          <pre>{approval.arguments.expected_text || '（空插入点）'}</pre>
                        </div>
                      )}
                      {typeof approval.arguments.text === 'string' && (
                        <div className="change-preview diff-new">
                          <span>新内容</span>
                          <pre>{approval.arguments.text}</pre>
                        </div>
                      )}
                    </div>
                  )}

                  {approval.arguments.style && (
                    <p style={{fontSize: 13, margin: '4px 0 8px'}}>应用样式：{approval.arguments.style}</p>
                  )}

                  {approval.arguments.batch_preview && (
                    <div className="change-preview">
                      <span>批量修改 {approval.arguments.batch_preview.count} 段</span>
                      <pre>{JSON.stringify(approval.arguments.batch_preview.properties, null, 2)}</pre>
                      <ul>
                        {approval.arguments.batch_preview.targets.map((t: any) => (
                          <li key={t.index}>
                            第 {t.index} 段（{t.start}–{t.end}）：{t.preview}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {approval.arguments.format_preview && (
                    <div className="change-preview">
                      <span>将调整 {approval.arguments.format_preview.change_count} 个段落或分节</span>
                      <ul>
                        {approval.arguments.format_preview.groups.map((group: any, index: number) => (
                          <li key={index}>
                            {group.label} · 修改 {group.change_count} 处 · 人工复核 {group.manual_count} 处
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {approval.arguments.output_path && (
                    <p style={{fontSize: 13, margin: '4px 0 8px'}}>输出文件：{approval.arguments.output_path}</p>
                  )}
                  {approval.arguments.action && (
                    <p style={{fontSize: 13, margin: '4px 0 8px'}}>
                      修订处理：{approval.arguments.action === 'accept' ? '接受' : '拒绝'}
                    </p>
                  )}

                  <details className="approval-raw">
                    <summary>查看工具参数详情</summary>
                    <pre>{JSON.stringify(approval.arguments, null, 2)}</pre>
                  </details>

                  <div className="approval-actions">
                    <button type="button" className="btn-secondary" onClick={() => void decide(false)}>
                      拒绝
                    </button>
                    <button type="button" className="btn-primary" onClick={() => void decide(true)}>
                      允许本次操作
                    </button>
                  </div>
                </div>
              )}

              <div
                className={'composer ' + (dragOver ? 'drag-over' : '')}
                onDragOver={e => {
                  e.preventDefault();
                  if (!running && !uploading) setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={e => {
                  e.preventDefault();
                  setDragOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void changeRequirements(file);
                }}
              >
                {(active?.requirements || uploading) && (
                  <div className="composer-top-chips">
                    {uploading && (
                      <span className="req-chip" role="status">
                        <Loader2 size={13} className="spinning" />
                        <span>正在读取排版要求…</span>
                      </span>
                    )}
                    {active?.requirements && (
                      <>
                        <span className="req-chip" title={active.requirements.name}>
                          <Paperclip size={12} />
                          <span className="req-chip-name">{active.requirements.name}</span>
                          <button
                            type="button"
                            className="icon-btn"
                            style={{width: 18, height: 18}}
                            aria-label="移除排版要求"
                            disabled={running || uploading || !!deleting}
                            onClick={() => void changeRequirements()}
                          >
                            <X size={12} />
                          </button>
                        </span>
                        <button
                          type="button"
                          className="req-run-btn"
                          disabled={!doc || running || uploading || !!deleting}
                          onClick={() =>
                            void send(
                              '请按上传的排版规范审查当前文档，修改可处理的排版差异，并列出需要我决定或复核的项目。',
                              true
                            )
                          }
                        >
                          <Sparkles size={12} />
                          <span>按规范检查并修改</span>
                        </button>
                      </>
                    )}
                  </div>
                )}

                <div className="composer-input-row">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    aria-label="发送给 YCore 的消息"
                    placeholder={
                      dragOver
                        ? '松开以载入排版要求文件（.docx / .txt / .md）…'
                        : '描述你的要求，或先在 Word 中选择一段内容…'
                    }
                    value={draft}
                    onChange={e => setDraft(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                  />
                </div>

                <div className="composer-bottom">
                  <label className="requirements-picker" title="支持拖拽或选择 DOCX、UTF-8 TXT、Markdown 规范文件">
                    <Paperclip size={13} />
                    <span>{active?.requirements ? '更换排版要求' : '上传排版要求'}</span>
                    <input
                      aria-label="上传排版要求"
                      type="file"
                      accept=".docx,.txt,.md"
                      disabled={running || uploading || !!deleting}
                      onChange={e => {
                        const file = e.currentTarget.files?.[0];
                        e.currentTarget.value = '';
                        if (file) void changeRequirements(file);
                      }}
                    />
                  </label>

                  <label
                    className="apple-switch-label"
                    title={
                      editMode === 'review'
                        ? '在原文档留下 Word 原生修订，可逐条接受或拒绝'
                        : '在独立副本上执行修改，完成后生成 DOCX 下载链接'
                    }
                  >
                    <span className="apple-switch accent">
                      <input
                        type="checkbox"
                        aria-label="修订模式"
                        disabled={running || !!deleting}
                        checked={editMode === 'review'}
                        onChange={e => setEditMode(e.target.checked ? 'review' : 'direct')}
                      />
                      <span className="apple-switch-track" />
                      <span className="apple-switch-thumb" />
                    </span>
                    <span>修订模式</span>
                  </label>

                  <label className="apple-switch-label" title="自动允许本轮工具写入操作，无需逐次弹窗确认">
                    <span className="apple-switch">
                      <input
                        type="checkbox"
                        aria-label="完全访问权限"
                        disabled={running || !!deleting}
                        checked={fullAccess}
                        onChange={e => setFullAccess(e.target.checked)}
                      />
                      <span className="apple-switch-track" />
                      <span className="apple-switch-thumb" />
                    </span>
                    <span>完全访问权限</span>
                  </label>

                  <div className="composer-right">
                    {stopping && (
                      <span className="stopping-hint" role="status">
                        正在停止，等待已发出操作返回…
                      </span>
                    )}
                    {running ? (
                      <button
                        type="button"
                        disabled={stopping}
                        className="send-circle-btn stop"
                        aria-label="停止任务"
                        title="停止当前任务"
                        onClick={() => api('/runs/' + runId + '/stop', 'POST', {}).catch(report)}
                      >
                        <Square size={13} fill="currentColor" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="send-circle-btn"
                        aria-label="发送消息"
                        title="发送 (Enter)"
                        disabled={!draft.trim() || uploading || !!deleting}
                        onClick={() => void send()}
                      >
                        <ArrowUp size={17} strokeWidth={2.3} />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <p className="composer-hint">
                Enter 发送 · Shift + Enter 换行 · ⌘K 快捷指令 ·{' '}
                {editMode === 'review' ? '当前为修订模式（原文档保留修订）' : '当前为副本模式（原文档不变，完成后下载 DOCX）'}
              </p>
            </footer>
          </div>

          <aside className="inspector-drawer" aria-label="文档实时检视" aria-hidden={!context}>
            {context && (
              <>
                <div className="inspector-header">
                  <div className="inspector-title-row">
                    <strong>文档实时检视</strong>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="关闭文档预览"
                      onClick={() => setContext(null)}
                    >
                      <X size={16} />
                    </button>
                  </div>
                  <div
                    className="segmented-control"
                    style={{'--seg-count': 3, '--seg-index': inspectorTabIndex} as React.CSSProperties}
                  >
                    <span className="segmented-thumb" aria-hidden="true" />
                    <button
                      type="button"
                      className={'segmented-btn ' + (context.view === 'selection' ? 'active' : '')}
                      disabled={contextBusy || running}
                      onClick={() => {
                        if (context.view !== 'selection') void inspect('selection');
                      }}
                    >
                      当前选区
                    </button>
                    <button
                      type="button"
                      className={'segmented-btn ' + (context.view === 'body' ? 'active' : '')}
                      disabled={contextBusy || running}
                      onClick={() => {
                        if (context.view !== 'body') void inspect('body');
                      }}
                    >
                      正文预览
                    </button>
                    <button
                      type="button"
                      className={'segmented-btn ' + (context.view === 'checks' ? 'active' : '')}
                      disabled={contextBusy || running}
                      onClick={() => {
                        if (context.view !== 'checks') void inspect('checks');
                      }}
                    >
                      标题检查
                    </button>
                  </div>
                </div>

                <div className="inspector-body">
                  {context.view === 'checks' ? (
                    <>
                      <div className="inspector-stats-grid">
                        <div className="inspector-stat-box">
                          <span>批注总数</span>
                          <strong>{context.comment_count ?? 0}</strong>
                        </div>
                        <div className="inspector-stat-box">
                          <span>修订总数</span>
                          <strong>{context.revision_count ?? 0}</strong>
                        </div>
                      </div>
                      {context.findings?.length ? (
                        context.findings.map((f: any, i: number) => (
                          <div key={i} className="finding-item">
                            <strong>第 {f.paragraph} 段</strong>：{f.message}
                          </div>
                        ))
                      ) : (
                        <div className="finding-ok">未发现正文标题层级跳级。</div>
                      )}
                      <small className="inspector-note">
                        仅检查主文档正文标题大纲层级与批注/修订计数；不包含视觉版式或科研事实审查。
                      </small>
                    </>
                  ) : (
                    <>
                      <pre className="inspector-pre">{context.text || '（当前选区为空）'}</pre>
                      <small className="inspector-note">
                        {context.truncated ? '仅显示前 10,000 个 Word 字符。' : '当前读取范围已完整显示。'}{' '}
                        {context.view === 'body' ? '不包含页眉、页脚与脚注。' : ''}
                      </small>
                    </>
                  )}
                </div>

                {context.view !== 'checks' && !!context.text && (
                  <div className="inspector-footer">
                    <button
                      type="button"
                      className="inspector-action-btn"
                      onClick={() => {
                        void navigator.clipboard?.writeText(context.text);
                        pushToast('success', '已复制文档片段');
                      }}
                    >
                      <Copy size={13} />
                      <span>复制文字</span>
                    </button>
                    <button
                      type="button"
                      className="inspector-action-btn"
                      onClick={() => {
                        const snippet = String(context.text).slice(0, 600);
                        setDraft(prev => (prev ? `${prev}\n\n> ${snippet}` : `请针对以下内容处理：\n${snippet}`));
                        textareaRef.current?.focus();
                      }}
                    >
                      <PenLine size={13} />
                      <span>引用到提问</span>
                    </button>
                  </div>
                )}
              </>
            )}
          </aside>
        </div>
      </main>

      <CommandPalette open={paletteOpen} options={commandOptions} onClose={() => setPaletteOpen(false)} />

      {settings && (
        <ModelSettings
          current={status}
          onClose={() => setSettings(false)}
          onSaved={() => {
            void refresh();
            pushToast('success', '模型设置已保存');
          }}
        />
      )}

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
