export async function withIsolatedOpenCodeConfiguration<T>(directory: string, run: () => Promise<T>) {
  const previous = { dir: process.env.OPENCODE_CONFIG_DIR, content: process.env.OPENCODE_CLI_CONFIG_CONTENT };
  process.env.OPENCODE_CONFIG_DIR = directory;
  delete process.env.OPENCODE_CLI_CONFIG_CONTENT;
  try {
    return await run();
  } finally {
    for (const [key, value] of [
      ['OPENCODE_CONFIG_DIR', previous.dir],
      ['OPENCODE_CLI_CONFIG_CONTENT', previous.content],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
