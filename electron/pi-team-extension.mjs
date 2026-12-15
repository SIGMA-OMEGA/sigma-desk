/**
 * Pi Desk Built-in Multi-Model Agent Team Collaboration Extension
 *
 * Loaded via `--extension` when the user enables "启用智能体团队协作".
 * Supports:
 *   - Per-role model assignment via PI_TEAM_ROLE_MODELS (scout / planner / worker / reviewer)
 *   - Dynamic multi-model dispatch by the lead agent when PI_TEAM_ALLOW_DYNAMIC_MODELS=1
 *   - Single, parallel (up to 6 tasks, 4 concurrent), and chained ({previous}) workflows
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_PARALLEL_TASKS = 6;
const MAX_CONCURRENCY = 4;
const PER_TASK_CHAR_LIMIT = 24000;

const BUILTIN_ROLES = {
  scout: {
    label: 'Scout (侦察)',
    tools: 'read,grep,find,ls',
    prompt:
      'You are Scout, a fast read-only codebase researcher on an agent team. Quickly locate relevant files, symbols, configs, and architecture facts. Return a concise, structured summary with exact file paths and line numbers so teammates can act immediately.',
  },
  planner: {
    label: 'Planner (规划)',
    tools: 'read,grep,find,ls',
    prompt:
      'You are Planner, a software architect on an agent team. Inspect the relevant code and design a clear, step-by-step implementation plan covering files to modify, edge cases, and verification steps. Do not modify files.',
  },
  worker: {
    label: 'Worker (开发)',
    tools: '',
    prompt:
      'You are Worker, an implementation engineer on an agent team. Complete the assigned subtask thoroughly, edit only the files within your assigned scope, run relevant checks/tests when helpful, and report exact changes and verification results.',
  },
  reviewer: {
    label: 'Reviewer (审查)',
    tools: 'read,grep,find,ls,bash',
    prompt:
      'You are Reviewer, an independent code reviewer on an agent team. Critically inspect changes or target modules for bugs, regressions, edge cases, type errors, and missing validations. Provide actionable findings with file paths and line numbers.',
  },
};

function getLaunchSpec() {
  try {
    const raw = process.env.PI_DESK_LAUNCH_SPEC;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.command === 'string') {
        return {
          command: parsed.command,
          prefixArgs: Array.isArray(parsed.prefixArgs) ? parsed.prefixArgs : [],
          envExtra: parsed.envExtra && typeof parsed.envExtra === 'object' ? parsed.envExtra : {},
        };
      }
    }
  } catch {
    // fallback below
  }
  return {
    command: process.platform === 'win32' ? 'pi.cmd' : 'pi',
    prefixArgs: [],
    envExtra: {},
  };
}

function getConfiguredRoleModels() {
  try {
    const raw = process.env.PI_TEAM_ROLE_MODELS;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

function isDynamicModelAllowed() {
  return process.env.PI_TEAM_ALLOW_DYNAMIC_MODELS !== '0';
}

function listConnectedModels(ctx) {
  try {
    const fn = ctx?.modelRegistry?.getAvailable;
    if (typeof fn === 'function') {
      const list = fn.call(ctx.modelRegistry);
      if (Array.isArray(list)) {
        return list
          .filter((m) => m && m.provider && m.id)
          .map((m) => ({
            spec: `${m.provider}/${m.id}`,
            provider: String(m.provider),
            id: String(m.id),
            name: String(m.name || m.id),
          }));
      }
    }
  } catch {
    // ignore
  }
  return [];
}

function resolveTeammateModel({ requestedModel, roleKey, ctx }) {
  const roleModels = getConfiguredRoleModels();
  const allowDynamic = isDynamicModelAllowed();
  const sessionModel =
    ctx?.model?.provider && ctx?.model?.id
      ? `${ctx.model.provider}/${ctx.model.id}`
      : undefined;

  const connected = listConnectedModels(ctx);
  const matchConnected = (candidate) => {
    const trimmed = String(candidate || '').trim();
    if (!trimmed) return undefined;
    if (connected.length === 0) return trimmed;
    const exact = connected.find(
      (m) => m.spec.toLowerCase() === trimmed.toLowerCase()
    );
    if (exact) return exact.spec;
    const byId = connected.find(
      (m) =>
        m.id.toLowerCase() === trimmed.toLowerCase() ||
        m.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (byId) return byId.spec;
    return trimmed;
  };

  // Priority: 1. Dynamic model (when allowed) -> 2. Configured role model -> 3. Active session model
  if (allowDynamic && typeof requestedModel === 'string' && requestedModel.trim()) {
    const resolved = matchConnected(requestedModel);
    if (resolved) return resolved;
  }

  const configured = roleModels[roleKey];
  if (typeof configured === 'string' && configured.trim()) {
    const resolved = matchConnected(configured);
    if (resolved) return resolved;
  }

  return sessionModel;
}

function extractFinalAssistantText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.role === 'assistant' && Array.isArray(m.content)) {
      const text = m.content
        .filter((p) => p && p.type === 'text' && typeof p.text === 'string')
        .map((p) => p.text)
        .join('\n')
        .trim();
      if (text) return text;
    }
  }
  return '';
}

function trimOutput(text) {
  if (!text) return '(无输出)';
  if (text.length <= PER_TASK_CHAR_LIMIT) return text;
  return `${text.slice(0, PER_TASK_CHAR_LIMIT)}\n\n[输出过长，已截断 ${text.length - PER_TASK_CHAR_LIMIT} 字符]`;
}

function teamUsageDetails(results) {
  return { agentTeamUsage: results.flatMap((result) => result.usage ?? []) };
}

async function runTeammate({ role, name, task, cwd, modelSpec, thinkingLevel, signal, onProgress }) {
  const roleKey = String(role || 'worker').toLowerCase();
  const roleDef = BUILTIN_ROLES[roleKey] || BUILTIN_ROLES.worker;
  const baseLabel = name ? `${name} (${roleKey})` : roleDef.label;
  const displayName = modelSpec ? `${baseLabel} · ${modelSpec}` : baseLabel;

  const spec = getLaunchSpec();
  const args = [...spec.prefixArgs, '--mode', 'json', '-p', '--no-session', '--no-extensions'];
  if (modelSpec) args.push('--model', modelSpec);
  if (thinkingLevel) args.push('--thinking', thinkingLevel);
  if (roleDef.tools) args.push('--tools', roleDef.tools);

  let tmpDir = null;
  let tmpPrompt = null;
  const messages = [];
  let stderr = '';
  let lastTool = '';

  try {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-team-'));
    tmpPrompt = path.join(tmpDir, `${roleKey}.md`);
    fs.writeFileSync(tmpPrompt, roleDef.prompt, 'utf-8');
    args.push('--append-system-prompt', tmpPrompt);
    args.push(`Subtask:\n${task}`);

    if (signal?.aborted) {
      return {
        role: roleKey,
        displayName,
        status: 'aborted',
        output: '任务已取消',
      };
    }

    onProgress?.(`⏳ [${displayName}] 启动中...`);

    const exitCode = await new Promise((resolve) => {
      const isShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(spec.command);
      const proc = spawn(spec.command, args, {
        cwd: cwd || process.cwd(),
        shell: isShell,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...spec.envExtra },
      });

      let buf = '';
      let aborted = false;

      const handleLine = (line) => {
        if (!line.trim()) return;
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'tool_execution_start' && ev.toolName) {
            lastTool = ev.toolName;
            onProgress?.(`⏳ [${displayName}] 正在执行 ${ev.toolName}...`);
          } else if (ev.type === 'message_end' && ev.message) {
            messages.push(ev.message);
          }
        } catch {
          // ignore non-json line
        }
      };

      proc.stdout?.on('data', (chunk) => {
        buf += chunk.toString('utf-8');
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const l of lines) handleLine(l);
      });

      proc.stderr?.on('data', (chunk) => {
        stderr += chunk.toString('utf-8');
      });

      const onAbort = () => {
        aborted = true;
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore
        }
        setTimeout(() => {
          try {
            if (!proc.killed) proc.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, 3000);
      };

      if (signal) {
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }

      proc.on('error', (err) => {
        stderr += `\n${err.message}`;
        resolve(-1);
      });

      proc.on('close', (code) => {
        if (buf.trim()) handleLine(buf);
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve(aborted ? -2 : (code ?? 0));
      });
    });

    const finalText = extractFinalAssistantText(messages);
    // Keep the provider-reported usage even when a child did not finish its task.
    // The child uses --no-session, so only these fields are persisted in the parent.
    const usage = messages.flatMap((message) => {
      if (message.role !== 'assistant' || !message.usage || typeof message.provider !== 'string') return [];
      const model = message.responseModel?.trim() || message.model?.trim();
      if (!model) return [];
      return [{ provider: message.provider, model, timestamp: message.timestamp, usage: message.usage }];
    });
    if (exitCode === -2) {
      return { role: roleKey, displayName, status: 'aborted', output: '子智能体已中止', usage };
    }
    if (exitCode !== 0 && !finalText) {
      return {
        role: roleKey,
        displayName,
        status: 'failed',
        usage,
        output: trimOutput(stderr.trim() || `子智能体异常退出 (code=${exitCode}, lastTool=${lastTool})`),
      };
    }
    return {
      role: roleKey,
      displayName,
      status: 'completed',
      usage,
      output: trimOutput(finalText || stderr.trim() || '(已完成)'),
    };
  } finally {
    if (tmpPrompt) {
      try {
        fs.unlinkSync(tmpPrompt);
      } catch {
        // ignore
      }
    }
    if (tmpDir) {
      try {
        fs.rmdirSync(tmpDir);
      } catch {
        // ignore
      }
    }
  }
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

const AgentTeamSchema = {
  type: 'object',
  properties: {
    role: {
      type: 'string',
      enum: ['scout', 'planner', 'worker', 'reviewer'],
      description:
        'Single mode: specialist role (scout=read-only recon, planner=architecture plan, worker=implementation, reviewer=code review)',
    },
    task: {
      type: 'string',
      description: 'Single mode: clear, self-contained task description for the teammate',
    },
    model: {
      type: 'string',
      description:
        'Optional model override in "provider/model-id" format (used when dynamic multi-model dispatch is enabled; omit to use the configured role model or active session model)',
    },
    tasks: {
      type: 'array',
      description:
        'Parallel mode: list of independent subtasks to run concurrently (up to 6 tasks, 4 concurrent); each item may specify a different model',
      items: {
        type: 'object',
        properties: {
          role: { type: 'string', enum: ['scout', 'planner', 'worker', 'reviewer'] },
          name: { type: 'string', description: 'Optional short label for this teammate' },
          model: { type: 'string', description: 'Optional "provider/model-id" override for this subtask' },
          task: { type: 'string', description: 'Task description' },
        },
        required: ['role', 'task'],
      },
    },
    chain: {
      type: 'array',
      description:
        'Sequential pipeline mode: output of each step replaces {previous} in the next step task',
      items: {
        type: 'object',
        properties: {
          role: { type: 'string', enum: ['scout', 'planner', 'worker', 'reviewer'] },
          name: { type: 'string', description: 'Optional short label' },
          model: { type: 'string', description: 'Optional "provider/model-id" override for this step' },
          task: { type: 'string', description: 'Task description (may include {previous})' },
        },
        required: ['role', 'task'],
      },
    },
  },
};

export default function agentTeamExtension(pi) {
  const reportAvailability = (_event, ctx) => {
    ctx.ui.setStatus('sigma-agent-team', pi.getActiveTools().includes('agent_team') ? 'ready' : 'unavailable');
  };
  pi.on('session_start', reportAvailability);
  pi.on('before_agent_start', reportAvailability);

  // Dynamically inform the lead agent about all connected models so it can dispatch multi-model subtasks
  pi.on('before_agent_start', (event, ctx) => {
    if (event.systemPromptOptions?.selectedTools?.length === 0 ||
        !isDynamicModelAllowed() || !pi.getActiveTools().includes('agent_team')) return;
    const connected = listConnectedModels(ctx);
    if (connected.length === 0) return;

    const preview = connected
      .slice(0, 30)
      .map((m) => m.spec)
      .join(', ');
    const suffix = connected.length > 30 ? ` (and ${connected.length - 30} more)` : '';
    const addition = `\n\n[Agent Team Available Models]\nYou may pass any of these connected models in \`agent_team\` task \`model\` fields to run multiple models concurrently: ${preview}${suffix}.`;

    if (typeof event?.systemPrompt === 'string' && !event.systemPrompt.includes('[Agent Team Available Models]')) {
      return { systemPrompt: event.systemPrompt + addition };
    }
  });

  pi.registerTool({
    name: 'agent_team',
    label: '智能体团队协作',
    description:
      'Delegate work to isolated specialist subagents (scout, planner, worker, reviewer) with multi-model support. Supports single ({role, task, model?}), parallel ({tasks: [...]}), or sequential pipeline ({chain: [...]} with {previous}) modes.',
    parameters: AgentTeamSchema,

    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      const cwd = ctx?.cwd || process.cwd();
      const thinkingLevel =
        ctx?.thinkingLevel ??
        (typeof ctx?.getThinkingLevel === 'function' ? ctx.getThinkingLevel() : undefined);

      // 1. Chain mode
      if (Array.isArray(params?.chain) && params.chain.length > 0) {
        const outputs = [];
        let previous = '';
        for (let i = 0; i < params.chain.length; i++) {
          const step = params.chain[i];
          const roleKey = String(step.role || 'worker').toLowerCase();
          const modelSpec = resolveTeammateModel({
            requestedModel: step.model,
            roleKey,
            ctx,
          });
          const resolvedTask = String(step.task || '').replace(/\{previous\}/g, previous);
          onUpdate?.({
            content: [
              {
                type: 'text',
                text: `团队流水线 ${i + 1}/${params.chain.length}：正在运行 [${step.name || roleKey}${modelSpec ? ` · ${modelSpec}` : ''}]...`,
              },
            ],
          });
          const res = await runTeammate({
            role: roleKey,
            name: step.name,
            task: resolvedTask,
            cwd,
            modelSpec,
            thinkingLevel,
            signal,
            onProgress: (line) =>
              onUpdate?.({
                content: [{ type: 'text', text: `步骤 ${i + 1}/${params.chain.length} · ${line}` }],
              }),
          });
          outputs.push(res);
          if (res.status !== 'completed') {
            return {
              details: teamUsageDetails(outputs),
              content: [
                {
                  type: 'text',
                  text: `流水线在步骤 ${i + 1} [${res.displayName}] 终止 (${res.status})：\n\n${res.output}`,
                },
              ],
            };
          }
          previous = res.output;
        }
        const summary = outputs
          .map((r, i) => `### 步骤 ${i + 1} · ${r.displayName} (${r.status})\n\n${r.output}`)
          .join('\n\n---\n\n');
        return { content: [{ type: 'text', text: summary }], details: teamUsageDetails(outputs) };
      }

      // 2. Parallel mode
      if (Array.isArray(params?.tasks) && params.tasks.length > 0) {
        const list = params.tasks.slice(0, MAX_PARALLEL_TASKS);
        const prepared = list.map((item) => {
          const roleKey = String(item.role || 'worker').toLowerCase();
          const modelSpec = resolveTeammateModel({
            requestedModel: item.model,
            roleKey,
            ctx,
          });
          return { ...item, roleKey, modelSpec };
        });

        const statuses = prepared.map(
          (t) => `⏳ [${t.name || t.roleKey}${t.modelSpec ? ` · ${t.modelSpec}` : ''}] 排队中`
        );
        const emit = () => {
          onUpdate?.({
            content: [
              {
                type: 'text',
                text: `团队并行协作 (${prepared.length} 项)：\n${statuses.join('\n')}`,
              },
            ],
          });
        };
        emit();

        const results = await runWithConcurrency(prepared, MAX_CONCURRENCY, async (item, idx) => {
          const res = await runTeammate({
            role: item.roleKey,
            name: item.name,
            task: item.task,
            cwd,
            modelSpec: item.modelSpec,
            thinkingLevel,
            signal,
            onProgress: (line) => {
              statuses[idx] = line;
              emit();
            },
          });
          statuses[idx] = `${res.status === 'completed' ? '✓' : '✗'} [${res.displayName}] ${res.status === 'completed' ? '已完成' : res.status}`;
          emit();
          return res;
        });

        const okCount = results.filter((r) => r.status === 'completed').length;
        const body = results
          .map((r) => `### [${r.displayName}] (${r.status})\n\n${r.output}`)
          .join('\n\n---\n\n');
        return {
          details: teamUsageDetails(results),
          content: [
            {
              type: 'text',
              text: `智能体团队并行完成：${okCount}/${results.length} 成功\n\n${body}`,
            },
          ],
        };
      }

      // 3. Single mode
      if (params?.role && params?.task) {
        const roleKey = String(params.role).toLowerCase();
        const modelSpec = resolveTeammateModel({
          requestedModel: params.model,
          roleKey,
          ctx,
        });
        const res = await runTeammate({
          role: roleKey,
          task: params.task,
          cwd,
          modelSpec,
          thinkingLevel,
          signal,
          onProgress: (line) => onUpdate?.({ content: [{ type: 'text', text: line }] }),
        });
        return {
          content: [{ type: 'text', text: `### [${res.displayName}] (${res.status})\n\n${res.output}` }],
          details: teamUsageDetails([res]),
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: '参数无效：请提供 { role, task, model? }、{ tasks: [...] } 或 { chain: [...] }。',
          },
        ],
      };
    },
  });
}
