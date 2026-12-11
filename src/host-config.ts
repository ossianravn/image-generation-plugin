import { dirname, resolve } from 'node:path';
import { ImageError } from './errors.ts';

export function hostConfig(host: string, entry: string, envFile?: string) {
  const command = [process.execPath, resolve(entry), 'serve', ...(envFile ? ['--env-file', resolve(envFile)] : [])];
  const skills = resolve(dirname(entry), '..', 'skills');
  if (host === 'opencode') return {
    mcp: { servers: { 'image-generation': { type: 'local', command, protocol: 'auto' } } },
    skills: [skills],
  };
  const server = { command: command[0], args: command.slice(1) };
  if (host === 'claude') return { mcpServers: { 'image-generation': server } };
  if (host === 'codex') return { mcp_servers: { 'image-generation': server } };
  // Gemini CLI settings.json and Antigravity's mcp_config.json share this shape; the skill folder is copied separately.
  if (host === 'gemini' || host === 'antigravity') return { mcpServers: { 'image-generation': server }, skills: [skills] };
  throw new ImageError('HOST', 'Choose codex, claude, opencode, gemini, or antigravity. Codex output is a configuration object to translate into TOML.');
}
