import { createContext, useContext } from 'react';

// Set by the chat: opens a file over the conversation. Where there is no chat to cover, it is null and a card opens a tab.
export const OpenFileContext = createContext(null);
export const useOpenFile = () => useContext(OpenFileContext);
