// A switch says everything it turns on, including what a plugin adds to a finished change and what it tells the agent.
export const actionEffects = action => [action.description, action.result && `Adds the button “${action.result}” to finished changes.`, action.brief && `Tells the agent: “${action.brief}”`];
