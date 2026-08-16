/**
 * 将助手正文拆成 Markdown 气泡与命令卡
 */
import { parseMessageBlocks } from '@easyshell/core/chat/parse-message-blocks';
import CommandCard from './CommandCard';
import MarkdownBody from './MarkdownBody';

export default function AssistantContent({ content }: { content: string }) {
  if (!content) {
    return (
      <div className="chat-msg assistant">
        <div className="chat-bubble">(空)</div>
      </div>
    );
  }

  const blocks = parseMessageBlocks(content);
  return (
    <div className="assistant-blocks">
      {blocks.map((block, i) => {
        if (block.type === 'text') {
          const text = block.text.replace(/^\n+|\n+$/g, '');
          if (!text.trim()) return null;
          return (
            <div key={i} className="chat-msg assistant">
              <div className="chat-bubble chat-bubble-md">
                <MarkdownBody text={text} />
              </div>
            </div>
          );
        }
        return (
          <div key={i} className="chat-msg assistant cmd-card-wrap">
            <CommandCard code={block.code} lang={block.lang} closed={block.closed} />
          </div>
        );
      })}
    </div>
  );
}
