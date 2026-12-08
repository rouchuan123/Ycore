import {useEffect, useRef, type ReactNode} from 'react';
import {Check, Monitor, Moon, Settings2, Sun, X} from 'lucide-react';

export type SettingsSection = 'model' | 'appearance';
export type ThemePref = 'system' | 'light' | 'dark';

const sections = [
  {id: 'model', label: '模型', icon: Settings2},
  {id: 'appearance', label: '外观', icon: Sun},
] as const;

const themes = [
  {id: 'system', label: '跟随系统', icon: Monitor},
  {id: 'light', label: '浅色', icon: Sun},
  {id: 'dark', label: '深色', icon: Moon},
] as const;

export function SettingsWindow({
  section,
  onSectionChange,
  theme,
  onThemeChange,
  busy,
  onDismiss,
  children,
}: {
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  theme: ThemePref;
  onThemeChange: (theme: ThemePref) => void;
  busy: boolean;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    return () => {
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="settings-window"
      aria-labelledby="settings-window-title"
      onCancel={event => {
        event.preventDefault();
        if (!busy) onDismiss();
      }}
      onClick={event => {
        if (event.target === event.currentTarget && !busy) onDismiss();
      }}
    >
      <div className="settings-window-layout">
        <header className="settings-window-header">
          <h2 id="settings-window-title">设置</h2>
          <button type="button" className="icon-btn" aria-label="关闭设置" disabled={busy} onClick={onDismiss}>
            <X size={18} />
          </button>
        </header>
        <nav className="settings-nav" aria-label="设置分类">
          {sections.map(({id, label, icon: Icon}) => (
            <button
              key={id}
              type="button"
              className="settings-nav-item"
              aria-current={section === id ? 'page' : undefined}
              onClick={() => onSectionChange(id)}
            >
              <Icon size={16} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
        <section className="settings-page" aria-labelledby="model-settings-title" hidden={section !== 'model'}>
          {children}
        </section>
        <section className="settings-page" aria-labelledby="appearance-settings-title" hidden={section !== 'appearance'}>
          <div className="settings-page-header">
            <h3 id="appearance-settings-title">外观</h3>
            <p>主题即时生效，并保存在当前浏览器。</p>
          </div>
          <fieldset className="theme-options">
            <legend>界面主题</legend>
            <div className="theme-option-grid">
              {themes.map(({id, label, icon: Icon}) => (
                <label key={id} className="theme-option">
                  <input
                    type="radio"
                    name="workbench-theme"
                    value={id}
                    checked={theme === id}
                    onChange={() => onThemeChange(id)}
                  />
                  <Icon size={20} aria-hidden="true" />
                  <span>{label}</span>
                  {theme === id && <Check size={15} className="theme-option-check" aria-hidden="true" />}
                </label>
              ))}
            </div>
          </fieldset>
        </section>
      </div>
    </dialog>
  );
}
