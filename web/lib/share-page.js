import { createContext, useContext } from 'react';

// Set by a Claude chat that can publish: { ready, share(title) }. Null where the chat has no such tool.
export const SharePageContext = createContext(null);
export const useSharePage = () => useContext(SharePageContext);

export const shareRequest = title => `Publish “${title}” as a private Claude artifact and give me the link.`;
