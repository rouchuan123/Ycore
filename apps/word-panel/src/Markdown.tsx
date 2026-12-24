import React, {useMemo, useState} from 'react';
import {Check, Copy} from 'lucide-react';
import {lexer, type Token, type Tokens} from 'marked';

function safeHref(value: string) {
  try {
    const url = new URL(value);
    return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function CodeBlock({text, lang}: {text: string; lang?: string}) {
  const [copied, setCopied] = useState(false);
  function handleCopy() {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  }
  return (
    <div className="code-block-card">
      <div className="code-block-bar">
        <span>{lang || 'code'}</span>
        <button type="button" className="code-copy-btn" onClick={handleCopy} aria-label="复制代码">
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  );
}

function render(tokens: Token[]): React.ReactNode[] {
  return tokens.map((token, index) => {
    const children = () => render('tokens' in token ? token.tokens ?? [] : []);
    switch (token.type) {
      case 'space':
      case 'def':
        return null;
      case 'heading':
        return React.createElement(`h${Math.min(6, Math.max(1, token.depth))}`, {key: index}, children());
      case 'paragraph':
        return <p key={index}>{children()}</p>;
      case 'text':
        return <React.Fragment key={index}>{token.tokens ? children() : token.text}</React.Fragment>;
      case 'strong':
        return <strong key={index}>{children()}</strong>;
      case 'em':
        return <em key={index}>{children()}</em>;
      case 'del':
        return <del key={index}>{children()}</del>;
      case 'br':
        return <br key={index} />;
      case 'hr':
        return <hr key={index} />;
      case 'code':
        return <CodeBlock key={index} text={token.text} lang={token.lang} />;
      case 'codespan':
        return <code key={index}>{token.text}</code>;
      case 'blockquote':
        return <blockquote key={index}>{children()}</blockquote>;
      case 'link': {
        const href = safeHref(token.href);
        return href ? (
          <a key={index} href={href} target="_blank" rel="noopener noreferrer">
            {children()}
          </a>
        ) : (
          <span key={index}>{children()}</span>
        );
      }
      case 'image':
        return <span key={index}>{token.text || '图片'}</span>;
      case 'list': {
        const items = token.items.map((item: Tokens.ListItem, i: number) => (
          <li key={i}>
            {item.task && <input type="checkbox" disabled checked={item.checked} />} {render(item.tokens ?? [])}
          </li>
        ));
        return token.ordered ? (
          <ol key={index} start={token.start || 1}>
            {items}
          </ol>
        ) : (
          <ul key={index}>{items}</ul>
        );
      }
      case 'table':
        return (
          <div className="markdown-table" key={index}>
            <table>
              <thead>
                <tr>
                  {token.header.map((cell: {tokens: Token[]}, i: number) => (
                    <th key={i}>{render(cell.tokens)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {token.rows.map((row: Array<{tokens: Token[]}>, i: number) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td key={j}>{render(cell.tokens)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      // Raw HTML remains text. No HTML insertion, remote image loading, or script URLs.
      default:
        return <React.Fragment key={index}>{'text' in token ? token.text : token.raw}</React.Fragment>;
    }
  });
}

export function Markdown({text}: {text: string}) {
  const tokens = useMemo(() => lexer(text, {gfm: true}), [text]);
  return <div className="markdown">{render(tokens)}</div>;
}
