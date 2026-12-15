// Copyright 2026 reason211 and contributors · https://github.com/reason211/pi-live-tasks
// SPDX-License-Identifier: Apache-2.0
import {
  getAgentDir,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { nextRun as next, WakeupQueue } from "agent-wakeup";
import { isAlive as alive, isRunning, launch as runTask, readLog, stop as stopTask } from "agent-task-runtime";
import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import * as fs from "node:fs";

type Job = {
  paused?: boolean;
  owner?: number;
  keep?: boolean;
  id: string;
  start: number;
  text: string;
  schedule?: string;
  next?: number;
  pid?: number;
  socket?: string;
};
const project = "https://github.com/reason211/pi-live-tasks";
const about = `Pi Live Tasks by @reason211 · Apache-2.0\n${project}\nBuilt with agent-wakeup and agent-task-runtime.\n/tasks sponsor · Optional support`;
const help =
  "/tasks run <command> · /tasks every 10m <prompt> · /tasks cron */10 * * * * | <prompt>\n" +
  "/tasks log <id> · /tasks stop <id> (permanent)\n" +
  "Tasks pause on exit or session switch and restart on resume. Use /tasks run --keep <command> to keep a script running.";
const clean = (v: string) =>
  v.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ");
const time = (n: number) => new Date(n).toTimeString().slice(0, 8);
function title(j: Job) {
  if (!j.schedule) return (j.keep ? "[keep] " : "") + j.text;
  const m = /^(\d+)([smhd])$/.exec(j.schedule);
  const unit = m && { s: "second", m: "minute", h: "hour", d: "day" }[m[2]];
  return `cron (${m ? `every ${m[1]} ${unit}${m[1] === "1" ? "" : "s"}` : j.schedule})`;
}
export default function liveTasks(pi: ExtensionAPI) {
  let ctx: ExtensionContext,
    dir: string,
    file: string,
    lock: string,
    owned = false;
  let jobs: Job[] = [],
    timer: ReturnType<typeof setInterval> | undefined;
  const key = "live-tasks";
  // Queue ownership is transient. Never persist a pending flag across sessions.
  const queued = new WakeupQueue();
  const wake = (j: Job) => join(dir, j.id + ".wake");
  function claim() {
    if (owned) return;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.symlinkSync(String(process.pid), lock);
    } catch (e: any) {
      if (e.code !== "EEXIST") throw e;
      if (alive(Number(fs.readlinkSync(lock))))
        throw Error("Another window manages this session. Run /tasks there.");
      fs.unlinkSync(lock);
      fs.symlinkSync(String(process.pid), lock);
    }
    owned = true;
    jobs = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  }
  function save() {
    fs.writeFileSync(file + ".tmp", JSON.stringify(jobs), { mode: 0o600 });
    fs.renameSync(file + ".tmp", file);
  }
  function stop(j: Job) {
    if (j.socket && j.pid) stopTask({ socket: j.socket, pid: j.pid });
    fs.rmSync(wake(j), { force: true });
  }
  function launch(j: Job) {
    const { pid, socket } = runTask(j.text, { cwd: ctx.cwd, keep: j.keep, wakeFile: wake(j) });
    Object.assign(j, {
      pid,
      socket,
      owner: process.pid,
      start: Date.now(),
      paused: false,
    });
  }
  function suspend() {
    const saved = fs.existsSync(ctx.sessionManager.getSessionFile() || "");
    jobs = jobs.filter((j) => {
      if (j.keep || j.paused) return true;
      const active = j.schedule || alive(j.pid!);
      try {
        stop(j);
      } catch (e) {
        ctx.ui.notify(`Could not stop task ${j.id}: ${e}`, "error");
        return true;
      }
      if (!active || !saved) return false;
      j.paused = true;
      delete j.socket;
      delete j.pid;
      delete j.next;
      return true;
    });
    save();
  }
  function resume() {
    for (const j of jobs) {
      if (!j.paused && (!j.owner || j.owner === process.pid || j.keep))
        continue;
      try {
        if (j.schedule) {
          const start = Date.now();
          Object.assign(j, {
            start,
            next: next(j.schedule, start),
            owner: process.pid,
            paused: false,
          });
        } else {
          if (j.socket) stop(j);
          launch(j);
        }
        save();
      } catch (e) {
        j.paused = true;
        ctx.ui.notify(`Could not restore task ${j.id}. Use /reload to retry. Error: ${e}`, "error");
      }
    }
  }
  function draw() {
    if (!jobs.length) {
      clearInterval(timer);
      timer = undefined;
      ctx.ui.setWidget(key, undefined, { placement: "belowEditor" });
      ctx.ui.setStatus(key, undefined);
      return;
    }
    const pending = queued.size ? ` · ${queued.size} queued` : "";
    ctx.ui.setStatus(key, `${jobs.length} task(s)${pending} · /tasks`);
    ctx.ui.setWidget(
      key,
      (_tui, theme) => ({
        invalidate() {},
        render(width) {
          const rows = jobs.slice(0, 5).map((j) => {
            const left =
              theme.fg("warning", "● ") +
              theme.fg("dim", `[${time(j.start)}] `);
            const right = j.paused
              ? theme.fg("error", " paused")
              : queued.has(j.id)
                ? theme.fg("accent", " queued")
                : theme.fg("warning", " running");
            const label = truncateToWidth(
              clean(title(j)),
              Math.max(1, width - visibleWidth(left + right)),
              "…",
            );
            return truncateToWidth(
              left + theme.fg("accent", label) + right,
              width,
            );
          });
          if (jobs.length > 5)
            rows.push(
              truncateToWidth(
                `… ${jobs.length - 5} more. Run /tasks to see all.`,
                width,
              ),
            );
          return rows;
        },
      }),
      { placement: "belowEditor" },
    );
    if (!timer)
      timer = setInterval(() => {
        try {
          tick();
        } catch (e) {
          clearInterval(timer);
          timer = undefined;
          ctx.ui.notify(`Task monitoring paused: ${e}`, "error");
          ctx.ui.setStatus(key, "Task monitoring paused");
          ctx.ui.setWidget(key, undefined, { placement: "belowEditor" });
        }
      }, 1000);
  }
  function tick() {
    const now = Date.now(),
      messages: string[] = [];
    const ids: string[] = [];
    // Do not start a new turn ahead of input already waiting on an idle session.
    const canSend = !ctx.isIdle() || !ctx.hasPendingMessages();
    let changed = false;
    for (const j of [...jobs]) {
      if (j.paused) continue;
      if (j.schedule) {
        if (canSend && now >= j.next!) {
          j.next = next(j.schedule, now);
          changed = true;
          if (!queued.offer(j.id)) continue;
          ids.push(j.id);
          messages.push(`[${j.id} Reminder] ${j.text}`);
        }
      } else {
        if (fs.existsSync(wake(j))) {
          if (!canSend) continue;
          fs.unlinkSync(wake(j));
          if (!queued.offer(j.id)) continue;
          ids.push(j.id);
          messages.push(
            `[${j.id} Background notification] The script detected a change. Check the resource this task monitors.`,
          );
        }
        if (!alive(j.pid!) && !queued.has(j.id)) {
          jobs = jobs.filter((x) => x !== j);
          changed = true;
          ctx.ui.notify(`Background task ${j.id} finished.`, "info");
        }
      }
    }
    if (changed) save();
    if (changed || ids.length) draw();
    if (!ids.length) return;
    pi.sendMessage(
      {
        customType: "live-task-wakeup",
        content: messages.join("\n"),
        details: { ids },
        display: true,
      },
      { triggerTurn: true, deliverAs: "followUp" },
    );
  }
  pi.on("message_start", ({ message }) => {
    if (message.role !== "custom" || message.customType !== "live-task-wakeup") return;
    const ids = (message.details as { ids?: string[] } | undefined)?.ids;
    if (!ids || !queued.size) return;
    for (const id of ids) queued.ack(id);
    draw();
  });
  // An abort may discard queued messages without a message_start event.
  pi.on("agent_settled", () => {
    if (!queued.size) return;
    queued.clear();
    draw();
  });
  function handle(raw: string) {
    if (ctx.mode !== "tui") throw Error("Use /tasks in an interactive Pi terminal.");
    const args = raw.trim();
    if (args === "help") return `${help}\n\n${about}`;
    if (args === "about") return about;
    if (args === "sponsor") return `Buy @reason211 a coffee · Support is optional.\n${project}/blob/main/FUNDING.md`;
    if (!owned && (fs.existsSync(file) || args)) claim();
    if (!args || args === "list")
      return (
        (jobs
          .map(
            (j) =>
              `${j.id} [${time(j.start)}] ${queued.has(j.id) ? "[queued] " : ""}${clean(title(j))}${j.schedule ? ` → ${new Date(j.next!).toLocaleString()} ${clean(j.text)}` : ""}`,
          )
          .join("\n") || "No tasks in this session.") +
        "\n" +
        help
      );
    const [op, id] = args.split(/\s+/);
    if (op === "stop" || op === "log") {
      const j = jobs.find((x) => x.id === id);
      if (!j) throw Error("Unknown task ID. Run /tasks to list available IDs.");
      if (op === "log") {
        if (!j.socket) throw Error("Scheduled reminders do not have script logs.");
        return (
          readLog({ socket: j.socket, pid: j.pid! })
            .split("\n")
            .map(clean)
            .join("\n")
            .trim()
            .slice(-3000) || "No output yet."
        );
      }
      stop(j);
      const pending = queued.ack(id);
      jobs = jobs.filter((x) => x !== j);
      save();
      draw();
      return `Stopped ${id}` + (pending ? ". A notification already queued in Pi may still arrive." : "");
    }
    if (jobs.length >= 20) throw Error("This session has reached the limit of 20 tasks.");
    const run = /^run\s+(.+)$/.exec(args);
    const recurring =
      /^every\s+(\d+[smhd])\s+(.+)$/.exec(args) ||
      /^cron\s+([^|]+)\|\s*(.+)$/.exec(args);
    if (!run && !recurring) throw Error(help);
    const j: Job = {
      id: randomUUID().slice(0, 8),
      start: Date.now(),
      text: (run?.[1] ?? recurring![2]).trim(),
    };
    if (!j.text || /[\x00-\x1f]/.test(args)) throw Error(help);
    j.owner = process.pid;
    if (run && /^--keep(?:\s|$)/.test(j.text)) {
      j.keep = true;
      j.text = j.text.slice(6).trim();
      if (!j.text) throw Error(help);
      if (!fs.existsSync(ctx.sessionManager.getSessionFile() || ""))
        throw Error("The --keep option requires a saved session. Complete a conversation turn first.");
    }
    j.schedule = recurring?.[1].trim();
    if (jobs.some((x) => x.text === j.text && x.schedule === j.schedule))
      throw Error("This task is already running.");
    if (recurring && !j.schedule) throw Error(help);
    if (j.schedule) j.next = next(j.schedule, j.start);
    else {
      launch(j);
    }
    jobs.unshift(j);
    try {
      save();
    } catch (e) {
      jobs.shift();
      if (j.socket) stop(j);
      throw e;
    }
    draw();
    return `Started ${j.id} · ${title(j)} (${j.keep ? "keeps running after exit" : "pauses on exit or session switch, restarts on resume"})`;
  }
  pi.on("session_start", (_, c) => {
    ctx = c;
    if (c.mode !== "tui") return;
    const hash = createHash("sha256")
      .update(JSON.stringify([c.sessionManager.getSessionId(), c.cwd]))
      .digest("hex");
    dir = join(getAgentDir(), "live-tasks", hash);
    file = join(dir, "jobs.json");
    lock = join(dir, "owner");
    if (fs.existsSync(file)) {
      try {
        claim();
        resume();
        for (const j of jobs)
          if (j.socket && !isRunning({ socket: j.socket, pid: j.pid! })) j.pid = 0;
        draw();
      } catch (e) {
        c.ui.notify(String(e), "warning");
      }
    }
  });
  pi.on("session_shutdown", (event) => {
    queued.clear();
    clearInterval(timer);
    timer = undefined;
    if (owned) {
      try {
        if (event.reason !== "reload") suspend();
      } finally {
        fs.rmSync(lock, { force: true });
        owned = false;
      }
    }
    jobs = [];
  });
  pi.registerCommand("tasks", {
    description: "Background scripts and reminders: list / run / every / cron / stop / log / about / sponsor",
    handler: async (args, c) => {
      try {
        c.ui.notify(handle(args), "info");
      } catch (e) {
        c.ui.notify(String(e), "error");
      }
    },
  });
  pi.registerTool({
    name: "live_tasks",
    label: "Live Tasks",
    description:
      'Manage background scripts and reminders in this Pi session only when requested by the user. Commands: list, run <shell>, every 10m <prompt>, cron <expression> | <prompt>, log <id>, stop <id>. Tasks pause on exit or session switch. Scripts restart from the beginning with the same arguments on resume, not on reload. Stop cancels permanently. Use run --keep <shell> only if the user explicitly requests persistence across sessions. Scripts can signal a change with touch "$PI_TASK_WAKE"; output alone does not wake Pi. Never include secrets.',
    parameters: Type.Object({ command: Type.String() }),
    async execute(_id, { command }, _signal, _update, c) {
      if (c.mode !== "tui") throw Error("Live Tasks requires an interactive Pi terminal.");
      return {
        content: [{ type: "text", text: handle(command) }],
        details: {},
      };
    },
  });
}
