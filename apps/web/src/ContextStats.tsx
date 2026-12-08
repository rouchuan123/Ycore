import React from 'react';
import {ChevronDown, Layers} from 'lucide-react';

type Usage = {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  kind: string;
};

export function ContextStats({metrics, task}: {metrics: any; task: any}) {
  if (!metrics && !task) return null;
  const requests: Usage[] = metrics?.requests ?? [];
  const sum = (key: 'input' | 'output' | 'cacheRead' | 'cacheWrite') =>
    requests.length && requests.every(r => typeof r[key] === 'number')
      ? requests.reduce((s, r) => s + (r[key] ?? 0), 0).toLocaleString()
      : '未知';
  const blocks = task?.coverage?.blocks ?? [];
  const analyzedCount = blocks.filter((b: any) => b.status === 'analyzed').length;
  const pct = blocks.length ? Math.round((analyzedCount / blocks.length) * 100) : 0;

  return (
    <details className="context-stats-card tabular-nums">
      <summary className="context-stats-summary">
        <Layers size={13} />
        <span>
          上下文与执行指标
          {metrics?.phases?.totalMs !== undefined ? ` · ${(metrics.phases.totalMs / 1000).toFixed(1)}s` : ''}
          {requests.length ? ` · ${requests.length} 次请求` : ''}
        </span>
        {blocks.length > 0 && (
          <>
            <span>
              全文覆盖 {analyzedCount}/{blocks.length}
            </span>
            <span className="coverage-mini-bar" aria-hidden="true">
              <span className="coverage-mini-fill" style={{width: `${pct}%`}} />
            </span>
          </>
        )}
        <ChevronDown size={13} style={{marginLeft: 'auto'}} />
      </summary>
      <div className="context-stats-body">
        {metrics && (
          <>
            {metrics.phases?.totalMs !== undefined && (
              <p>
                总耗时 {(metrics.phases.totalMs / 1000).toFixed(1)} 秒
                {metrics.phases.copyMs !== undefined && ' · 创建副本 ' + (metrics.phases.copyMs / 1000).toFixed(1) + ' 秒'}
                {metrics.phases.deliveryMs !== undefined &&
                  ' · 关闭或交付副本 ' + (metrics.phases.deliveryMs / 1000).toFixed(1) + ' 秒'}
              </p>
            )}
            <p>
              模型请求 {requests.length} 次 · 输入 token {sum('input')} · 输出 {sum('output')} · 缓存读取{' '}
              {sum('cacheRead')} · 缓存写入 {sum('cacheWrite')}
            </p>
            <p>
              单次输入峰值{' '}
              {requests.some(r => r.input !== null)
                ? Math.max(...requests.map(r => r.input ?? 0)).toLocaleString()
                : '未知'}{' '}
              token · 请求前估算峰值 {metrics.estimatedPeak?.toLocaleString() ?? 0} token · 工具返回{' '}
              {(((metrics.tools ?? []).reduce((s: number, t: any) => s + t.bytes, 0)) / 1024).toFixed(1)} KB
            </p>
            <p>
              同状态重复读取 {(metrics.tools ?? []).filter((t: any) => t.repeated).length} 次 · 修改后复核{' '}
              {(metrics.tools ?? []).filter((t: any) => t.verification).length} 次 · 压缩{' '}
              {(metrics.compactions ?? []).filter((c: any) => c.status === 'completed').length} 次
            </p>
          </>
        )}
        {blocks.length > 0 && (
          <>
            <p>检查范围：主文档正文（不包含页眉、页脚与脚注）。</p>
            <ul className="coverage-chips">
              {blocks.map((b: any) => (
                <li key={b.id} className={`coverage-chip ${b.status}`}>
                  {b.start}–{b.end}：
                  {({
                    pending: '待处理',
                    read: '已读待分析',
                    analyzed: '已分析',
                    stale: '文档变化需重查',
                  } as Record<string, string>)[b.status] ?? b.status}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </details>
  );
}
