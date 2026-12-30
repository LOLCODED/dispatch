import { shownPage, shownPageHeaders } from './shown-page.mjs';
import { panelHeaders } from './tool-panels.mjs';

// A page an agent made gets dispatch's look. A tool's own panel is left as it is and may reach what the tool declared.
export const framedPage = (artifact, text) => artifact.panel ? { headers: panelHeaders(artifact.panel), body: text } : { headers: shownPageHeaders, body: shownPage(text) };
