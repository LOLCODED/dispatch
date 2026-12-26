import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { rehypeWords } from '@/lib/rehype-words.mjs';
import { readableSoFar } from '@/lib/writing-text.mjs';
import './markdown.css';

const plugins = [remarkGfm], writing = [rehypeWords];
const components = {
  a: ({ node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer"/>,
  table: ({ node, ...props }) => <div className="table-card" tabIndex={0} role="group" aria-label="Table"><table {...props}/></div>,
};

export function Markdown({ children, className = '', streaming = false }) {
  return <div className={`markdown ${className}`}><ReactMarkdown remarkPlugins={plugins} rehypePlugins={streaming ? writing : undefined} components={components}>{streaming ? readableSoFar(children) : children}</ReactMarkdown></div>;
}
