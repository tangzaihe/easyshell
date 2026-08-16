/**
 * 助手气泡内的 Markdown 渲染(GFM:表格/任务列表/删除线)
 * 代码围栏已由 parseMessageBlocks 拆成命令卡,此处主要处理正文排版
 */
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

function isSafeHref(href: string | undefined): href is string {
  return typeof href === 'string' && /^(https?:|mailto:)/i.test(href);
}

const components: Components = {
  a({ href, children }) {
    if (!isSafeHref(href)) {
      return <span>{children}</span>;
    }
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  },
  img({ alt }) {
    return alt ? <em className="md-img-alt">{alt}</em> : null;
  },
  table({ children }) {
    return (
      <div className="md-table-wrap">
        <table>{children}</table>
      </div>
    );
  },
};

export default function MarkdownBody({ text }: { text: string }) {
  return (
    <div className="md-body">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
