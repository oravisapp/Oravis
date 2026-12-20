// The single-file build never holds an API key, so the agent always uses its built-in engine.
export default class Anthropic {
  constructor() {
    throw new Error('AI narration needs the Node server with ANTHROPIC_API_KEY set');
  }
}
