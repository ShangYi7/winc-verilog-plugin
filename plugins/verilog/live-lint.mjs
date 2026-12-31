import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { setLocale, t } from "./i18n.mjs";
import { runLinter } from "./linter.mjs";

const MAX_BYTES = 2 * 1024 * 1024;

if (!isMainThread && workerData?.liveLint) {
  setLocale(workerData.locale);
  const { path, text, revision, settings, workspaceRoot } = workerData;
  try {
    const { rawOutput, ...result } = runLinter(path, settings, { text, revision, workspaceRoot });
    parentPort.postMessage(result);
  } catch (error) {
    parentPort.postMessage({ ok: false, error: error.message });
  }
}

function runInWorker(job) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { ...job, liveLint: true } });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => resolve({ ok: false }));
  });
}

/** 整個工作區同時只跑一個檢查。舊程序可清理其暫存檔，結果則依修訂號與工作身分捨棄。 */
export function createLiveLint({ getDocument, notify, run = runInWorker }) {
  const pending = new Map();
  const shown = new Set();
  const reported = new Set();
  let running;
  let timer;
  let configuration = 0;

  function refresh() {
    clearTimeout(timer);
    if (running || !pending.size) return;
    const job = [...pending.values()].reduce((first, next) => next.due < first.due ? next : first);
    timer = setTimeout(() => {
      pending.delete(job.document);
      running = job;
      void Promise.resolve().then(() => run(job)).then((result) => {
        const current = getDocument(job.document);
        if (job.cancelled || job.configuration !== configuration || current?.revision !== job.revision ||
            current?.path !== job.path || current.text !== job.text) return;
        const warning = result.missing ? t("tool.live_lint_missing") : result.error;
        if (warning && !reported.has(result.missing ? "missing" : warning) && reported.size < 8) {
          reported.add(result.missing ? "missing" : warning);
          notify("winc/notify", { message: warning, kind: "warning" });
        }
        if (!result.ok || result.missing) return;
        for (const file of result.files) {
          if (job.editLine) {
            file.items = file.items.filter((item) => !(item.start.line === job.editLine &&
              /(?:unexpected (?:end of file|EOF)|end of file reached)/i.test(item.message)));
          }
        }
        if (result.files.some((file) => file.items.length)) shown.add(job.document);
        notify("winc/setDiagnostics", { files: result.files, replace: false });
      }).catch(() => {
        if (!job.cancelled && job.configuration === configuration && !reported.has("worker")) {
          reported.add("worker");
          notify("winc/notify", { message: t("tool.live_lint_worker"), kind: "warning" });
        }
      }).finally(() => {
        running = undefined;
        refresh();
      });
    }, Math.max(0, job.due - Date.now()));
  }

  function cancel(document) {
    pending.delete(document);
    if (running?.document === document) running.cancelled = true;
    refresh();
  }

  return {
    changed(doc, settings, workspaceRoot, locale, editLine) {
      cancel(doc.document);
      if (shown.delete(doc.document)) {
        notify("winc/setDiagnostics", { files: [{ path: doc.path, revision: doc.revision, items: [] }], replace: false });
      }
      if (settings.lintWhileTyping === false || settings.linter === "none" || Buffer.byteLength(doc.text) > MAX_BYTES) return;
      const delay = Number.isFinite(settings.liveLintDelay) ? Math.max(200, Math.min(5000, settings.liveLintDelay)) : 600;
      pending.set(doc.document, {
        document: doc.document, path: doc.path, revision: doc.revision, text: doc.text, editLine,
        settings, workspaceRoot, locale, configuration, due: Date.now() + delay,
      });
      refresh();
    },
    cancel,
    closed(document) {
      cancel(document);
      shown.delete(document);
    },
    reconfigure() {
      configuration++;
      pending.clear();
      reported.clear();
      for (const document of shown) {
        const doc = getDocument(document);
        if (doc?.path) notify("winc/setDiagnostics", { files: [{ path: doc.path, revision: doc.revision, items: [] }], replace: false });
      }
      shown.clear();
      refresh();
    },
  };
}
