import React, {useEffect, useMemo, useRef, useState} from 'react';
import {CornerDownLeft, Search, X} from 'lucide-react';

export type CommandOption = {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  icon: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

export function CommandPalette({
  open,
  options,
  onClose,
}: {
  open: boolean;
  options: CommandOption[];
  onClose: () => void;
}) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      setQuery('');
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (rendered) {
      setClosing(true);
      const timer = setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const enabled = options.filter(o => !o.disabled);
    if (!q) return enabled;
    return enabled.filter(o => {
      const hay = `${o.label} ${o.subtitle ?? ''} ${o.group} ${o.keywords ?? ''}`.toLowerCase();
      return q.split(/\s+/).every(part => hay.includes(part));
    });
  }, [options, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(`[data-cmd-index="${activeIndex}"]`);
    node?.scrollIntoView({block: 'nearest'});
  }, [activeIndex]);

  if (!rendered) return null;

  const grouped = new Map<string, Array<{item: CommandOption; flatIndex: number}>>();
  filtered.forEach((item, flatIndex) => {
    const bucket = grouped.get(item.group) ?? [];
    bucket.push({item, flatIndex});
    grouped.set(item.group, bucket);
  });

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (!filtered.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(i => (i + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(i => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) {
        onClose();
        target.onSelect();
      }
    }
  }

  return (
    <div
      className={'spotlight-backdrop ' + (closing ? 'closing' : '')}
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="快捷指令面板"
        className={'spotlight-panel ' + (closing ? 'closing' : '')}
        onKeyDown={handleKeyDown}
      >
        <div className="spotlight-search">
          <Search size={18} className="spotlight-search-icon" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜索会话、绑定 Word 文档或执行快捷指令…"
            aria-label="搜索快捷指令"
            autoComplete="off"
            spellCheck={false}
          />
          {query ? (
            <button
              type="button"
              className="icon-btn"
              aria-label="清空搜索"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
            >
              <X size={15} />
            </button>
          ) : (
            <kbd className="kbd-pill">ESC</kbd>
          )}
        </div>

        <div className="spotlight-list" ref={listRef} role="listbox">
          {filtered.length === 0 ? (
            <div className="spotlight-empty">未找到匹配的指令、文档或会话</div>
          ) : (
            [...grouped.entries()].map(([group, entries]) => (
              <div key={group} className="spotlight-group">
                <div className="spotlight-group-label">{group}</div>
                {entries.map(({item, flatIndex}) => {
                  const selected = flatIndex === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-cmd-index={flatIndex}
                      className={'spotlight-item ' + (selected ? 'selected ' : '') + (item.active ? 'current' : '')}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => {
                        onClose();
                        item.onSelect();
                      }}
                    >
                      <span className="spotlight-item-icon">{item.icon}</span>
                      <span className="spotlight-item-text">
                        <span className="spotlight-item-label">{item.label}</span>
                        {item.subtitle && <small className="spotlight-item-sub">{item.subtitle}</small>}
                      </span>
                      {item.active && <span className="spotlight-current-tag">当前</span>}
                      {item.shortcut && <kbd className="kbd-pill">{item.shortcut}</kbd>}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <footer className="spotlight-footer">
          <span>↑↓ 选择</span>
          <span>
            <CornerDownLeft size={12} /> 执行
          </span>
          <span>ESC 关闭</span>
        </footer>
      </section>
    </div>
  );
}
