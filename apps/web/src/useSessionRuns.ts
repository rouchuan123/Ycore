import {useEffect, useRef, useState} from 'react';
import type {RunMetrics} from '../../agent-server/src/context-metrics';
import type {TaskState, Coverage} from '../../agent-server/src/long-context';

type RunEvent = {id: number; type: string; data: any};
export type RunStatus = 'running' | 'completed' | 'failed' | 'stopped' | 'interrupted';
type Approval = {id: string; name: string; arguments: any};
export type RunTask = TaskState & {coverage?: Coverage};
type SessionRun = {
  id: string;
  startedAt: number;
  status: RunStatus;
  events: RunEvent[];
  toolCalls: number;
  answer: string;
  metrics?: RunMetrics;
  task?: RunTask;
  approval?: Approval;
  stopping?: boolean;
  error?: string;
};
type RecoveredSession = {
  activeRun?: string;
  lastRun?: {status: RunStatus; error?: string};
};
type Connection = {
  id: string;
  source: EventSource;
  timer?: ReturnType<typeof setTimeout>;
};

export function useSessionRuns<Session extends RecoveredSession>(
  loadSession: (sessionId: string) => Promise<Session>,
  onSettled: (session: Session) => void,
) {
  const [runs, setRuns] = useState<Record<string, SessionRun>>({});
  const connections = useRef(new Map<string, Connection>());
  const settledHandler = useRef(onSettled);
  settledHandler.current = onSettled;

  useEffect(() => () => {
    for (const connection of connections.current.values()) {
      connection.source.close();
      clearTimeout(connection.timer);
    }
    connections.current.clear();
  }, []);

  function watch(sessionId: string, id: string, startedAt = Date.now()) {
    const previous = connections.current.get(sessionId);
    if (previous?.id === id) return;
    previous?.source.close();
    clearTimeout(previous?.timer);

    const source = new EventSource('/api/runs/' + id + '/events');
    const connection: Connection = {id, source};
    connections.current.set(sessionId, connection);
    const isCurrent = () => connections.current.get(sessionId) === connection;
    const update = (change: (run: SessionRun) => SessionRun) =>
      setRuns(current => {
        const run = current[sessionId];
        return run?.id === id ? {...current, [sessionId]: change(run)} : current;
      });
    setRuns(current => ({
      ...current,
      [sessionId]: {id, startedAt, status: 'running', events: [], toolCalls: 0, answer: ''},
    }));

    let cursor = 0;
    let terminal: RunStatus | undefined;
    async function recover() {
      if (!isCurrent()) return;
      try {
        const session = await loadSession(sessionId);
        if (!isCurrent()) return;
        if (!terminal && session.activeRun === id) {
          connection.timer = setTimeout(recover, 2000);
          return;
        }
        source.close();
        update(run => ({
          ...run,
          status: terminal ?? session.lastRun?.status ?? 'interrupted',
          answer: '',
          events: [],
          approval: undefined,
          stopping: false,
          error: session.lastRun?.error,
        }));
        settledHandler.current(session);
      } catch {
        if (isCurrent()) connection.timer = setTimeout(recover, 2000);
      }
    }

    source.onmessage = message => {
      if (!isCurrent()) return;
      const event: RunEvent = JSON.parse(message.data);
      if (event.id <= cursor) return;
      cursor = event.id;
      update(run => {
        const next = {...run};
        switch (event.type) {
          case 'tool.started':
            next.toolCalls++;
            next.events = [...run.events, event];
            break;
          case 'tool.completed':
          case 'tool.failed':
            next.events = [...run.events, event];
            break;
          case 'run.started':
            next.startedAt = event.data.startedAt ?? next.startedAt;
            break;
          case 'run.stopping':
            next.stopping = true;
            break;
          case 'context.metrics':
            next.metrics = event.data;
            break;
          case 'context.task':
            next.task = event.data;
            break;
          case 'assistant.delta':
            next.answer += event.data.text;
            break;
          case 'approval.requested':
            next.approval = event.data;
            break;
          case 'approval.resolved':
            if (next.approval?.id === event.data.id) next.approval = undefined;
            break;
        }
        return next;
      });
      if (event.type === 'run.completed' || event.type === 'run.failed' || event.type === 'run.stopped') {
        terminal = event.type.slice(4) as RunStatus;
        source.close();
        clearTimeout(connection.timer);
        const status = terminal;
        update(run => ({...run, status, approval: undefined, stopping: false, error: event.data.error}));
        void recover();
      }
    };
    source.onopen = () => {
      clearTimeout(connection.timer);
      if (isCurrent()) update(run => run.error ? {...run, error: undefined} : run);
    };
    source.onerror = () => {
      if (!isCurrent() || terminal) return;
      update(run => ({...run, error: '进度连接中断，正在检查后台任务状态。'}));
      clearTimeout(connection.timer);
      connection.timer = setTimeout(recover, 1000);
    };
  }

  return {runs, watch};
}
