import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy, Download, ExternalLink, Smartphone } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
}

const CodeBlock: React.FC<{ className?: string; children?: React.ReactNode }> = ({ className, children }) => {
  const [copied, setCopied] = useState(false);
  const codeText = String(children ?? '').replace(/\n$/, '');
  const langMatch = /language-(\w+)/.exec(className || '');
  const language = langMatch ? langMatch[1] : 'code';

  const handleCopy = async () => {
    await navigator.clipboard.writeText(codeText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="my-3 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between px-3.5 py-2 bg-slate-900 border-b border-slate-800 text-xs text-slate-400">
        <span className="font-mono">{language}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors min-h-[28px] px-2 rounded-md hover:bg-slate-800"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-blue-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[13px] leading-relaxed font-mono">
        <code>{codeText}</code>
      </pre>
    </div>
  );
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  return (
    <div dir="auto" className="prose-qazi text-[15px] leading-7 text-slate-800 dark:text-slate-200 space-y-3 break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 className="text-xl font-bold text-slate-950 dark:text-white mt-4 mb-2">{children}</h1>,
          h2: ({ children }) => <h2 className="text-lg font-semibold text-slate-950 dark:text-white mt-3.5 mb-1.5">{children}</h2>,
          h3: ({ children }) => <h3 className="text-base font-semibold text-slate-950 dark:text-white mt-3 mb-1">{children}</h3>,
          p: ({ children }) => <p className="leading-7">{children}</p>,
          ul: ({ children }) => <ul className="list-disc ps-5 space-y-1.5">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal ps-5 space-y-1.5">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          a: ({ href, children }) => {
            const safeHref = href && (href.startsWith('http://') || href.startsWith('https://')) ? href : undefined;
            const labelText = React.Children.toArray(children)
              .map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : ''))
              .join('')
              .trim();
            const isPlayStore = Boolean(safeHref?.includes('play.google.com/store'));
            const isDownloadAction =
              isPlayStore ||
              /\bdownload\b/i.test(labelText) ||
              /\bofficial\s*(site|website|app|link)\b/i.test(labelText);

            if (safeHref && isDownloadAction) {
              const displayLabel = labelText.replace(/^download\s+/i, '').trim() || 'App';
              return (
                <a
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="my-1.5 me-2 inline-flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/15 dark:bg-emerald-950/35 dark:hover:bg-emerald-950/55 text-slate-950 dark:text-white transition-all shadow-sm no-underline group max-w-full"
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                      {isPlayStore ? <Smartphone className="w-4 h-4" /> : <ExternalLink className="w-4 h-4" />}
                    </span>
                    <span className="flex flex-col min-w-0 leading-tight">
                      <span className="text-xs font-semibold truncate">{displayLabel}</span>
                      <span className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate">
                        {isPlayStore ? 'Google Play Store' : 'Official Link'}
                      </span>
                    </span>
                  </span>
                  <span className="px-3 py-1.5 rounded-xl bg-emerald-600 group-hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 shadow-sm transition-colors">
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </span>
                </a>
              );
            }

            return (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 dark:text-blue-400 underline underline-offset-2 hover:text-blue-500"
              >
                {children}
              </a>
            );
          },
          blockquote: ({ children }) => (
            <blockquote className="rounded-xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 px-4 py-2.5 text-slate-700 dark:text-slate-300">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="overflow-x-auto my-3 rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-sm text-left border-collapse">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="bg-slate-100 dark:bg-slate-900 px-3 py-2 font-semibold border-b border-slate-200 dark:border-slate-800">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-3 py-2 border-b border-slate-100 dark:border-slate-800/60 tabular-nums">{children}</td>
          ),
          code: ({ className, children, ...props }) => {
            const isBlock = Boolean(className) || String(children).includes('\n');
            if (isBlock) {
              return <CodeBlock className={className}>{children}</CodeBlock>;
            }
            return (
              <code
                {...props}
                className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-blue-700 dark:text-blue-300 font-mono text-[13px]"
              >
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
