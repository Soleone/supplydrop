import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { applyFetch } from './fetch.js';
import { applyInteractives } from './game-interactives.js';
import { applyLibrary } from './library-assets.js';

export function fetchJobs(db, previewDir, fetching) {
  const recent = new Map();
  const pages = new Set();
  let current = null;
  let active = null;
  let controller;
  let shuttingDown = false;
  const list = () => ({ jobs: [...recent.values()].reverse() });
  const frame = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  function publish(job) {
    if (!pages.size) return;
    const message = frame('job', job);
    for (const page of pages) {
      if (page.destroyed || page.writableEnded) { pages.delete(page); continue; }
      try { page.write(message); } catch { pages.delete(page); }
    }
  }
  return {
    list,
    get: id => id ? recent.get(id) : current,
    enqueue(target, makePlan) {
      if (shuttingDown) throw new Error('The server is shutting down');
      const needsWorker = 'Start serve with --stage-worker, --scratch and --cache to apply fetches';
      if (!fetching && !target.interactives && !target.library) throw new Error(needsWorker);
      // A local Blueprint edit or scan only needs Unreal. A mesh from another pack can require staging.
      const prepare = () => {
        const plan = makePlan();
        if (!fetching && plan.fetch) throw new Error(needsWorker);
        return plan;
      };
      if ([...recent.values()].filter(job => !job.endedAt).length >= 16) return null;
      const plan = prepare();
      const { interactives, library } = plan;
      const picked = plan.download ? [] : library ? ['Items and pictures'] : interactives ? [interactives.save ? basename(interactives.save.to ?? interactives.save.path).split('.')[0] : 'Interactives'] : [...plan.packs.flatMap(pack => pack.picked.map(path => path.split('.').at(-1))),
        ...(plan.generated ?? []).map(item => item.path)];
      const job = { id: randomUUID(), project: target.project, ...(plan.download && { download: plan.download.pack }),
        ...(interactives && { interactives: interactives.save ? 'save' : 'read' }), ...(library && { library }), source: target.source === 'cli' ? 'cli' : 'page',
        assets: picked.length, picked, packs: plan.packs.map(p => p.title ?? p.pack), state: 'queued', progress: [],
        phases: [{ name: 'queued', startedAt: Date.now() }] };
      recent.set(job.id, job);
      if (recent.size > 32) recent.delete(recent.keys().next().value);
      publish(job);
      const previous = active;
      const task = (async () => {
        if (previous) await previous;
        current = job;
        const stop = controller = new AbortController();
        const phase = (name, details = {}) => {
          const last = job.phases.at(-1);
          if (last.name === name && last.pack === details.pack) Object.assign(last, details);
          else job.phases.push({ name, startedAt: Date.now(), ...details });
          publish(job);
        };
        try {
          if (shuttingDown) {
            stop.abort(new Error('Fetch interrupted by server shutdown'));
            stop.signal.throwIfAborted();
          }
          Object.assign(job, { state: 'running', startedAt: Date.now() });
          publish(job);
          // An earlier job may have copied some of the same packages while this one waited.
          const result = await (library ? applyLibrary : interactives ? applyInteractives : applyFetch)(previous ? prepare() : plan, { ...fetching, db, previewDir, signal: stop.signal,
            onPhase: phase, onProgress: line => { job.progress.push(line); publish(job); } });
          job.phases.push({ name: 'done', startedAt: Date.now() });
          Object.assign(job, { state: 'done', result });
        } catch (error) {
          Object.assign(job, { state: stop.signal.aborted ? 'stopped' : 'failed', error: error.message,
            ...(error.workspace && { workspace: error.workspace }) });
        } finally {
          job.endedAt = Date.now();
          publish(job);
        }
      })();
      active = task;
      void task.then(() => { if (active === task) active = null; });
      return job;
    },
    follow(res) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.on('error', () => {});
      pages.add(res);
      const heartbeat = setInterval(() => {
        if (res.destroyed || res.writableEnded) return;
        try { res.write(': heartbeat\n\n'); } catch { pages.delete(res); }
      }, 20_000).unref();
      res.on('close', () => { pages.delete(res); clearInterval(heartbeat); });
      res.write(frame('snapshot', list()));
    },
    stop(id) {
      if (!current || current.id !== id || current.state !== 'running') throw new Error('That fetch is no longer running');
      const phase = current.phases.at(-1).name;
      if (phase === 'retaining') throw new Error('Let the kept copy finish saving');
      if (['copying', 'rescanning', 'saving'].includes(phase)) throw new Error(phase === 'saving' ? 'Let Unreal finish saving' : 'Let the current copy and rescan finish');
      current.state = 'stopping';
      controller.abort(new Error('Fetch stopped from the page'));
      publish(current);
    },
    shutdown() {
      shuttingDown = true;
      controller?.abort(new Error('Fetch interrupted by server shutdown'));
      return active;
    },
  };
}
